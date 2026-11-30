// Shared keymap cache for every page that shows the keyboard (keymap, combos,
// key actions, RGB, test). Layers are read from the device once per session and
// updated only after a write resolves.

import { definitionKey } from '~/lib/customDefinitions'
import { EditHistory } from '~/lib/history'
import { layoutEncoderIndices, type Layout } from '~/lib/keyboards'
import { planAddLayer, planDeleteLayer, planKeyDrop, type AddLayerPlan, type DeleteLayerPlan, type LayerSnapshot } from '~/lib/layerOps'
import type { ArgosComboDefinition, ArgosLed } from '~/lib/protocol/argos'
import { HidUnsupportedError } from '~/lib/protocol/bytes'
import { LAYER_NAME_MAX_BYTES } from '~/lib/protocol/layerMeta'
import type { KeyboardSession } from '~/lib/protocol/session'
import { textSlotsInHistory } from '~/lib/textSlotAllocation'

export interface EncoderCodes {
  ccw: number
  cw: number
}

export interface LayerData {
  /** Keycode per `row,col` for every key in the layout. */
  keys: ReadonlyMap<string, number>
  /** CCW/CW keycodes per encoder index (only when the firmware supports encoders). */
  encoders: ReadonlyMap<number, EncoderCodes>
}

interface LayerMetadata {
  maxLayers: number
  visibleCount: number
  nameMax: number
  names: readonly string[]
}
interface MetadataCache {
  data: ShallowRef<LayerMetadata | null>
  loading?: Promise<void>
}
type StructuralWrite = { apply: () => Promise<unknown>; restore: () => Promise<unknown> }
const metadataCaches = new WeakMap<KeyboardSession, MetadataCache>()
const textEncoder = new TextEncoder()
type KeyEdit = { id: string; before: number; after: number }
type KeymapEdit = { layer: number } & (
  | KeyEdit
  // Several keys of one layer written together (an encoder mode), undone as one step.
  | { id: readonly string[]; before: readonly number[]; after: readonly number[] }
  | { id: null; before: LayerSnapshot; after: LayerSnapshot }
)
const histories = new WeakMap<KeyboardSession, EditHistory<KeymapEdit>>()

/** Layer names of the flashed ec11 keymaps (enum charybdis_keymap_layers). */
const KEYMAP_LAYER_NAMES: Record<number, readonly string[]> = {
  0x1834: ['Base', 'Lower', 'Raise', 'Pointer'],
  0x1832: ['Base', 'Function', 'Navigation', 'Media', 'Pointer', 'Numeral', 'Symbols'],
}

// AUTO_MOUSE_DEFAULT_LAYER is compiled into the ec11 firmware, not configurable over HID.
const AUTO_MOUSE_LAYERS: Record<number, number> = { 0x1834: 3, 0x1832: 4 }
// "Auto mouse layer" per session, as last read or written by the pointer settings.
const autoMouseEnabled = shallowReactive(new WeakMap<KeyboardSession, boolean>())

function localNamesKey(s: KeyboardSession) {
  const { vendorId, productId } = s.info
  return `charybdis.layer-names:${definitionKey(vendorId, productId)}`
}

function layerMetadataCache(s: KeyboardSession) {
  let entry = metadataCaches.get(s)
  if (!entry) {
    const count = s.info.layerCount
    let stored: unknown
    if (!s.layerMeta && import.meta.client) {
      try { stored = JSON.parse(localStorage.getItem(localNamesKey(s)) ?? 'null') } catch { /* Use the built-in names. */ }
    }
    const names = Array.from({ length: count }, (_, index) => {
      const name: unknown = Array.isArray(stored) ? stored[index] : undefined
      return typeof name === 'string' && textEncoder.encode(name).length <= LAYER_NAME_MAX_BYTES ? name : ''
    })
    entry = { data: shallowRef(s.layerMeta ? null : { maxLayers: count, visibleCount: count, nameMax: LAYER_NAME_MAX_BYTES, names }) }
    metadataCaches.set(s, entry)
  }
  return entry
}
const layers = shallowRef(new Map<number, LayerData>())
let cachedFor: KeyboardSession | null = null
// One in-flight read per layer, so concurrent callers share it.
const pending = new Map<number, Promise<LayerData>>()

function slotId(row: number, col: number) {
  return `${row},${col}`
}

export function useKeymap() {
  const { session, layout, definition, status } = useKeyboard()
  const { notify } = useNotify()
  const { t } = useI18n()
  const metadata = computed(() => session.value ? layerMetadataCache(session.value).data.value : null)
  const defaultNames = computed(() => {
    const info = session.value?.info
    return info?.profile ? KEYMAP_LAYER_NAMES[info.productId] ?? [] : []
  })
  const layerNames = computed(() => {
    const data = metadata.value
    return data ? Array.from({ length: data.visibleCount }, (_, index) =>
      data.names[index] || defaultNames.value[index] || t('keymap.layerNumber', { index })) : []
  })
  const autoMouseLayer = computed(() => {
    const s = session.value
    return s?.pointer && s.info.profile && autoMouseEnabled.get(s) ? AUTO_MOUSE_LAYERS[s.info.productId] : undefined
  })
  function setAutoMouseEnabled(enabled: boolean) {
    if (session.value) autoMouseEnabled.set(session.value, enabled)
  }

  function loadLayerMeta(s: KeyboardSession) {
    const cache = layerMetadataCache(s)
    const client = s.layerMeta
    if (!client || cache.data.value || cache.loading) return cache.loading
    const request = client.info().then(async info => {
      if (info.maxLayers !== s.info.layerCount) throw new Error(t('keymap.layerCapacityMismatch'))
      const names: string[] = []
      for (let index = 0; index < info.maxLayers; index++) {
        if (session.value !== s || cache.loading !== request) return
        names.push(await client.getName(index))
      }
      if (session.value === s && cache.loading === request) cache.data.value = { ...info, names }
    }).catch(error => {
      if (session.value === s && cache.loading === request) {
        notify.error(t('keymap.errorDetail', {
          message: t('keymap.layerNamesReadError'), reason: error instanceof Error ? error.message : String(error),
        }))
      }
    }).finally(() => {
      if (cache.loading === request) cache.loading = undefined
    })
    cache.loading = request
    return request
  }
  watch(session, (s) => { if (s) void loadLayerMeta(s) }, { immediate: true })

  function invalidateLayerMeta() {
    const s = session.value
    if (!s) return
    histories.get(s)?.clear()
    if (s.layerMeta) {
      const cache = layerMetadataCache(s)
      cache.data.value = null
      cache.loading = undefined
      void loadLayerMeta(s)
    }
  }

  async function renameLayer(index: number, name: string) {
    const s = ensureSession()
    const cache = layerMetadataCache(s)
    const current = cache.data.value
    if (!current || index < 0 || index >= current.visibleCount) throw new Error(t('keymap.layerNotVisible'))
    if (textEncoder.encode(name).length > current.nameMax) throw new Error(t('keymap.layerNameLimit', { max: current.nameMax }))
    const names = [...current.names]
    names[index] = name
    if (s.layerMeta) await s.layerMeta.setName(index, name)
    else localStorage.setItem(localNamesKey(s), JSON.stringify(names))
    if (session.value === s && cache.data.value === current) cache.data.value = { ...current, names }
  }
  const history = computed(() => {
    const owner = session.value
    if (!owner) return
    let edits = histories.get(owner)
    if (!edits) {
      edits = shallowReactive(new EditHistory<KeymapEdit>())
      histories.set(owner, edits)
    }
    return edits
  })
  const canUndo = computed(() => history.value?.canUndo ?? false)
  const canRedo = computed(() => history.value?.canRedo ?? false)

  function pinnedTextSlots() {
    return textSlotsInHistory(history.value?.reachableSteps() ?? [])
  }

  function clearEditHistory() {
    history.value?.clear()
  }

  function ensureSession(): KeyboardSession {
    const s = session.value
    if (!s) throw new Error(t('keymap.noKeyboard'))
    if (cachedFor !== s) {
      cachedFor = s
      layers.value = new Map()
      pending.clear()
    }
    return s
  }

  function matrix() {
    const m = session.value?.info.matrix ?? definition.value?.matrix
    if (!m) throw new Error(t('keymap.unknownMatrix'))
    return m
  }

  function commit(layer: number, data: LayerData) {
    const next = new Map(layers.value)
    next.set(layer, data)
    layers.value = next
  }

  async function readLayer(s: KeyboardSession, layer: number): Promise<LayerSnapshot> {
    const { rows, cols } = matrix()
    const board = layout.value
    const keys = await s.via.getLayer(layer, rows, cols)
    const encoders = new Map<number, EncoderCodes>()
    if (s.info.encoders) {
      for (const encoder of layoutEncoderIndices(board)) {
        if (s.info.encoderCount !== undefined && encoder >= s.info.encoderCount) continue
        encoders.set(encoder, {
          ccw: await s.via.getEncoder(layer, encoder, false),
          cw: await s.via.getEncoder(layer, encoder, true),
        })
      }
    }
    return { keys, encoders }
  }

  function visibleLayer(snapshot: LayerSnapshot, cols: number, board: Layout | null): LayerData {
    const keys = new Map<string, number>()
    for (const { row, col } of board?.keys ?? []) keys.set(slotId(row, col), snapshot.keys[row * cols + col]!)
    return { keys, encoders: snapshot.encoders }
  }

  /** Reads a layer (cached) and returns it. */
  function loadLayer(layer: number): Promise<LayerData> {
    const s = ensureSession()
    const cached = layers.value.get(layer)
    if (cached) return Promise.resolve(cached)
    const inflight = pending.get(layer)
    if (inflight) return inflight
    const { cols } = matrix()
    const board = layout.value
    const read = readLayer(s, layer).then(snapshot => {
      const data = visibleLayer(snapshot, cols, board)
      if (session.value === s && pending.get(layer) === read) commit(layer, data)
      return data
    }).finally(() => {
      if (pending.get(layer) === read) pending.delete(layer)
    })
    pending.set(layer, read)
    return read
  }

  async function setKey(layer: number, row: number, col: number, code: number) {
    const s = ensureSession()
    await s.via.setKeycode(layer, row, col, code)
    if (session.value !== s) return
    const data = layers.value.get(layer)
    if (!data) return
    const keys = new Map(data.keys)
    keys.set(slotId(row, col), code)
    commit(layer, { ...data, keys })
  }

  async function setEncoder(layer: number, index: number, clockwise: boolean, code: number) {
    const s = ensureSession()
    if (!s.info.encoders) throw new Error(t('keymap.noEncoderMapping'))
    if (s.info.encoderCount !== undefined && index >= s.info.encoderCount) throw new Error(t('keymap.encoderOutOfRange'))
    await s.via.setEncoder(layer, index, clockwise, code)
    if (session.value !== s) return
    const data = layers.value.get(layer)
    if (!data) return
    const encoders = new Map(data.encoders)
    const prev = encoders.get(index) ?? { ccw: 0, cw: 0 }
    encoders.set(index, clockwise ? { ...prev, cw: code } : { ...prev, ccw: code })
    commit(layer, { ...data, encoders })
  }

  function assign(layer: number, id: string, code: number) {
    const encoder = /^enc:(\d+):(ccw|cw)$/.exec(id)
    if (encoder) return setEncoder(layer, Number(encoder[1]), encoder[2] === 'cw', code)
    const [row, col] = id.split(',').map(Number) as [number, number]
    return setKey(layer, row, col, code)
  }

  function assignWithHistory(layer: number, id: string, before: number, after: number) {
    return assignKeysWithHistory(layer, [{ id, before, after }])
  }

  /**
   * Writes keys of one layer in order as a single undo step. `proceed` is checked before each write;
   * whatever was written is recorded even when a later write throws, so undo can restore it.
   */
  async function assignKeysWithHistory(layer: number, edits: readonly KeyEdit[], proceed: () => boolean = () => true) {
    const s = ensureSession()
    const log = history.value
    const done: KeyEdit[] = []
    try {
      for (const edit of edits) {
        if (session.value !== s || !proceed()) break
        await assign(layer, edit.id, edit.after)
        done.push(edit)
      }
    } finally {
      if (session.value === s && done.length) {
        log?.record(done.length === 1 ? { layer, ...done[0]! }
          : { layer, id: done.map(edit => edit.id), before: done.map(edit => edit.before), after: done.map(edit => edit.after) })
      }
    }
    return done.length === edits.length
  }

  async function replaceLayer(s: KeyboardSession, layer: number, before: LayerSnapshot, after: LayerSnapshot) {
    if (session.value !== s) throw new Error(t('keymap.keyboardDisconnected'))
    const { rows, cols } = matrix()
    const board = layout.value
    const matrixChanged = before.keys.some((code, index) => code !== after.keys[index])
    const encoderWrites: { index: number; clockwise: boolean; before: number; after: number }[] = []
    for (const [index, codes] of after.encoders) {
      const prev = before.encoders.get(index)
      if (!prev) throw new Error(t('keymap.encoderLayoutChanged'))
      if (prev.ccw !== codes.ccw) encoderWrites.push({ index, clockwise: false, before: prev.ccw, after: codes.ccw })
      if (prev.cw !== codes.cw) encoderWrites.push({ index, clockwise: true, before: prev.cw, after: codes.cw })
    }
    let attemptedEncoders = 0
    try {
      if (matrixChanged) await s.via.setLayer(layer, rows, cols, after.keys)
      for (const { index, clockwise, after: code } of encoderWrites) {
        attemptedEncoders++
        await s.via.setEncoder(layer, index, clockwise, code)
      }
    } catch (error) {
      if (session.value !== s) throw error
      try {
        // VIA can fail after writing part of a layer; restore what was present before.
        if (status.value !== 'connected') throw error
        if (matrixChanged) await s.via.setLayer(layer, rows, cols, before.keys)
        for (let i = 0; i < attemptedEncoders; i++) {
          const { index, clockwise, before: code } = encoderWrites[i]!
          await s.via.setEncoder(layer, index, clockwise, code)
        }
      } catch {
        if (session.value === s) {
          const next = new Map(layers.value)
          next.delete(layer)
          layers.value = next
          pending.delete(layer)
          if (status.value === 'connected') await loadLayer(layer).catch(() => {})
        }
        const reason = error instanceof Error ? error.message : String(error)
        throw new Error(t('keymap.partialCopy', { reason }))
      }
      if (session.value === s) {
        pending.delete(layer)
        commit(layer, visibleLayer(before, cols, board))
      }
      throw error
    }
    if (session.value !== s) throw new Error(t('keymap.keyboardDisconnected'))
    pending.delete(layer)
    commit(layer, visibleLayer(after, cols, board))
    return matrixChanged || encoderWrites.length > 0
  }

  async function copyWithHistory(source: number, target: number) {
    const s = ensureSession()
    const edits = history.value
    const after = await readLayer(s, source)
    if (session.value !== s) throw new Error(t('keymap.keyboardDisconnected'))
    const before = await readLayer(s, target)
    if (await replaceLayer(s, target, before, after)) edits?.record({ layer: target, id: null, before, after })
  }

  async function swapKeys(layer: number, from: string, to: string, copy = false) {
    const s = ensureSession()
    const edits = history.value
    const { cols } = matrix()
    const before = await readLayer(s, layer)
    const after = planKeyDrop(before, cols, from, to, copy)
    if (!after) return false
    if (!await replaceLayer(s, layer, before, after)) return false
    edits?.record({ layer, id: null, before, after })
    return true
  }

  async function replayEdit(direction: 'undo' | 'redo') {
    const s = ensureSession()
    const step = await history.value?.replay(direction, async edit => {
      const side = direction === 'undo' ? 'before' : 'after'
      if (typeof edit.id === 'string') {
        await loadLayer(edit.layer)
        if (session.value !== s) throw new Error(t('keymap.keyboardDisconnected'))
        await assign(edit.layer, edit.id, edit[side] as number)
      } else if (edit.id === null) {
        const current = await readLayer(s, edit.layer)
        await replaceLayer(s, edit.layer, current, edit[side] as LayerSnapshot)
      } else {
        await loadLayer(edit.layer)
        const codes = edit[side] as readonly number[]
        for (const [index, id] of edit.id.entries()) {
          if (session.value !== s) throw new Error(t('keymap.keyboardDisconnected'))
          await assign(edit.layer, id, codes[index]!)
        }
      }
    })
    if (step && session.value === s) return { layer: step.layer, id: step.id === null || typeof step.id === 'string' ? step.id : step.id[0]! }
  }

  function requireLayerMeta() {
    const s = ensureSession()
    const client = s.layerMeta
    const data = metadata.value
    if (!client || !data || status.value !== 'connected') throw new Error(t('keymap.layerMetadataUnavailable'))
    return { s, client, data }
  }

  async function readLayerLeds(s: KeyboardSession, first: number, end: number): Promise<ArgosLed[][] | null | undefined> {
    const { argos, info } = s
    const limit = Math.min(end, info.argos?.rgbLayerCount ?? 0)
    if (!argos || first >= limit) return undefined
    const ledCount = info.profile?.ledCount
    if (ledCount === undefined) return null
    const layers: ArgosLed[][] = []
    try {
      for (let layer = first; layer < limit; layer++) {
        const leds: ArgosLed[] = []
        for (let index = 0; index < ledCount; index++) {
          if (session.value !== s) throw new Error(t('keymap.keyboardDisconnected'))
          leds.push(await argos.getLed(layer, index))
        }
        layers.push(leds)
      }
      return layers
    } catch (error) {
      if (error instanceof HidUnsupportedError) return null
      throw error
    }
  }

  async function prepareAddLayer() {
    const { s, data } = requireLayerMeta()
    if (data.visibleCount >= data.maxLayers) throw new Error(t('keymap.allLayersVisible'))
    const before = await readLayer(s, data.visibleCount)
    const leds = await readLayerLeds(s, data.visibleCount, data.visibleCount + 1)
    return planAddLayer(data.visibleCount, before, leds === null ? null : leds?.[0])
  }

  async function prepareDeleteLayer(index: number) {
    const { s, data } = requireLayerMeta()
    if (index < 1 || index >= data.visibleCount) throw new Error(t('keymap.selectDeletableLayer'))
    async function readAll<T>(count: number, read: (index: number) => Promise<T>) {
      const values: T[] = []
      for (let i = 0; i < count; i++) {
        if (session.value !== s) throw new Error(t('keymap.keyboardDisconnected'))
        values.push(await read(i))
      }
      return values
    }
    const { argos, pointer, info } = s
    const snapshots = await readAll(data.maxLayers, layer => readLayer(s, layer))
    const combos = argos && info.argos ? await readAll(info.argos.comboCount, slot => argos.getCombo(slot)) : []
    const tapDances = argos && info.argos ? await readAll(info.argos.tapDanceCount, slot => argos.getTapDance(slot)) : []
    const pointerModes = pointer ? await readAll(14, mode => pointer.getModeInfo(mode)) : []
    const leds = await readLayerLeds(s, index, data.visibleCount)
    return planDeleteLayer({
      visibleCount: data.visibleCount, layers: snapshots, names: data.names, defaultNames: defaultNames.value,
      combos, tapDances, pointerModes, leds, autoMouseLayer: pointer && info.profile ? AUTO_MOUSE_LAYERS[info.productId] : undefined,
    }, index)
  }

  async function writeCombo(s: KeyboardSession, index: number, value: ArgosComboDefinition, replaceTriggers: boolean) {
    const argos = s.argos!
    // Argos compacts each zeroed field; clear old triggers before writing changed ones.
    if (replaceTriggers) {
      let remaining = (await argos.getCombo(index)).keys.filter(Boolean).length
      while (remaining) {
        await argos.setCombo(index, { result: 0, keys: [] })
        const count = (await argos.getCombo(index)).keys.filter(Boolean).length
        if (count >= remaining) throw new Error(t('keymap.comboClearError', { index }))
        remaining = count
      }
    }
    await argos.setCombo(index, value)
    const stored = await argos.getCombo(index)
    if (stored.result !== value.result || stored.keys.some((key, i) => key !== (value.keys[i] ?? 0))) {
      throw new Error(t('keymap.comboReadbackError', { index }))
    }
  }

  async function writeStructure(s: KeyboardSession, writes: readonly StructuralWrite[], next: LayerMetadata) {
    let attempted = 0
    try {
      for (const { apply } of writes) {
        if (session.value !== s || status.value !== 'connected') throw new Error(t('keymap.keyboardDisconnected'))
        attempted++
        await apply()
      }
      if (session.value !== s) throw new Error(t('keymap.keyboardDisconnected'))
      layerMetadataCache(s).data.value = next
      histories.get(s)?.clear()
    } catch (error) {
      let restored = true
      while (attempted > 0) {
        if (session.value !== s || status.value !== 'connected') { restored = false; break }
        try { await writes[--attempted]!.restore() } catch { restored = false }
      }
      if (restored) throw error
      if (session.value === s) {
        invalidate()
        invalidateLayerMeta()
      }
      const reason = error instanceof Error ? error.message : String(error)
      throw new Error(t('keymap.partialRollback', { reason }))
    }
  }

  function appendLedWrites(writes: StructuralWrite[], s: KeyboardSession, leds: AddLayerPlan['leds']) {
    const argos = s.argos
    if (!argos) return
    for (const { layer, index, before, after } of leds) writes.push({
      apply: () => argos.setLed(layer, index, after),
      restore: () => argos.setLed(layer, index, before),
    })
  }

  async function addLayer(plan: AddLayerPlan, keep: boolean) {
    const { s, client, data } = requireLayerMeta()
    if (plan.index !== data.visibleCount || plan.index >= data.maxLayers) throw new Error(t('keymap.visibleLayersChanged'))
    const writes: StructuralWrite[] = []
    if (!keep && plan.hasOldAssignments) writes.push({
      apply: () => replaceLayer(s, plan.index, plan.before, plan.clear),
      restore: () => replaceLayer(s, plan.index, plan.clear, plan.before),
    })
    appendLedWrites(writes, s, plan.leds)
    writes.push({ apply: () => client.setVisibleCount(plan.index + 1), restore: () => client.setVisibleCount(plan.index) })
    await writeStructure(s, writes, { ...data, visibleCount: plan.index + 1 })
  }

  async function deleteLayer(plan: DeleteLayerPlan) {
    const { s, client, data } = requireLayerMeta()
    if (plan.visibleCount + 1 !== data.visibleCount) throw new Error(t('keymap.visibleLayersChanged'))
    const names = [...data.names]
    const writes: StructuralWrite[] = plan.layers.map(({ index, before, after }) => ({
      apply: () => replaceLayer(s, index, before, after),
      restore: () => replaceLayer(s, index, after, before),
    }))
    const { argos, pointer } = s
    if (argos) {
      for (const { index, before, after } of plan.combos) {
        const changed = before.keys.some((key, i) => key !== (after.keys[i] ?? 0))
        writes.push({ apply: () => writeCombo(s, index, after, changed), restore: () => writeCombo(s, index, before, changed) })
      }
      for (const { index, before, after } of plan.tapDances) writes.push({
        apply: () => argos.setTapDance(index, after), restore: () => argos.setTapDance(index, before),
      })
    }
    if (pointer) {
      for (const { index, before, after } of plan.pointerModes) {
        if (before.activateOnLayer !== after.activateOnLayer) writes.push({
          apply: () => pointer.setActivateOnLayer(index, after.activateOnLayer),
          restore: () => pointer.setActivateOnLayer(index, before.activateOnLayer),
        })
        const oldKeys = before.customKeys
        const newKeys = after.customKeys
        if (oldKeys && newKeys && oldKeys !== newKeys) writes.push({
          apply: () => pointer.setCustomMode(index, newKeys), restore: () => pointer.setCustomMode(index, oldKeys),
        })
      }
    }
    for (const { index, before, after } of plan.names) {
      names[index] = after
      writes.push({ apply: () => client.setName(index, after), restore: () => client.setName(index, before) })
    }
    appendLedWrites(writes, s, plan.leds)
    writes.push({ apply: () => client.setVisibleCount(plan.visibleCount), restore: () => client.setVisibleCount(data.visibleCount) })
    await writeStructure(s, writes, { ...data, names, visibleCount: plan.visibleCount })
  }

  /** Drops cached layers, e.g. after a bulk import rewrote the keymap. */
  function invalidate() {
    layers.value = new Map()
    pending.clear()
  }

  return {
    layerNames,
    layerMetadata: metadata,
    /** Layer the firmware turns on while the pointer moves; undefined while the auto mouse layer is off or unread. */
    autoMouseLayer,
    setAutoMouseEnabled,
    renameLayer,
    prepareAddLayer,
    prepareDeleteLayer,
    addLayer,
    deleteLayer,
    invalidateLayerMeta,
    /** Reactive map of loaded layers; read with `.get(layer)`. */
    layers: readonly(layers),
    loadLayer,
    setKey,
    setEncoder,
    invalidate,
    canUndo,
    canRedo,
    pinnedTextSlots,
    clearEditHistory,
    assignWithHistory,
    assignKeysWithHistory,
    copyWithHistory,
    swapKeys,
    replayEdit,
  }
}
