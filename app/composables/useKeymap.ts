// Shared keymap cache for every page that shows the keyboard (keymap, combos,
// key actions, RGB, test). Layers are read from the device once per session and
// updated only after a write resolves.

import { EditHistory } from '~/lib/history'
import type { Layout } from '~/lib/keyboards'
import type { KeyboardSession } from '~/lib/protocol/session'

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

type LayerSnapshot = {
  keys: Uint16Array
  encoders: ReadonlyMap<number, EncoderCodes>
}
type KeymapEdit = { layer: number } & (
  | { id: string; before: number; after: number }
  | { id: null; before: LayerSnapshot; after: LayerSnapshot }
)
const histories = new WeakMap<KeyboardSession, EditHistory<KeymapEdit>>()

/** Layer names of the flashed ec11 keymaps (enum charybdis_keymap_layers). */
const KEYMAP_LAYER_NAMES: Record<number, readonly string[]> = {
  0x1834: ['Base', 'Lower', 'Raise', 'Pointer'],
  0x1832: ['Base', 'Function', 'Navigation', 'Media', 'Pointer', 'Numeral', 'Symbols'],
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

  function ensureSession(): KeyboardSession {
    const s = session.value
    if (!s) throw new Error('No keyboard connected')
    if (cachedFor !== s) {
      cachedFor = s
      layers.value = new Map()
      pending.clear()
    }
    return s
  }

  const layerNames = computed<string[]>(() => {
    const info = session.value?.info
    if (!info) return []
    const names = KEYMAP_LAYER_NAMES[info.productId] ?? []
    return Array.from({ length: info.layerCount }, (_, i) => names[i] ?? `Layer ${i}`)
  })

  function matrix() {
    const m = session.value?.info.matrix ?? definition.value?.matrix
    if (!m) throw new Error('Unknown matrix size')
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
      for (const { encoder } of board?.keys ?? []) {
        if (encoder === undefined || encoders.has(encoder)) continue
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
    if (!s.info.encoders) throw new Error('Keyboard does not support encoder mapping')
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

  async function assignWithHistory(layer: number, id: string, before: number, after: number) {
    const s = ensureSession()
    const edits = history.value
    await assign(layer, id, after)
    if (session.value === s) edits?.record({ layer, id, before, after })
  }

  async function replaceLayer(s: KeyboardSession, layer: number, before: LayerSnapshot, after: LayerSnapshot) {
    if (session.value !== s) throw new Error('Keyboard disconnected')
    const { rows, cols } = matrix()
    const board = layout.value
    const matrixChanged = before.keys.some((code, index) => code !== after.keys[index])
    const encoderWrites: { index: number; clockwise: boolean; before: number; after: number }[] = []
    for (const [index, codes] of after.encoders) {
      const prev = before.encoders.get(index)
      if (!prev) throw new Error('Encoder layout changed')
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
        throw new Error(`${reason}. The destination layer may be partially overwritten.`)
      }
      if (session.value === s) {
        pending.delete(layer)
        commit(layer, visibleLayer(before, cols, board))
      }
      throw error
    }
    if (session.value !== s) throw new Error('Keyboard disconnected')
    pending.delete(layer)
    commit(layer, visibleLayer(after, cols, board))
    return matrixChanged || encoderWrites.length > 0
  }

  async function copyWithHistory(source: number, target: number) {
    const s = ensureSession()
    const edits = history.value
    const after = await readLayer(s, source)
    if (session.value !== s) throw new Error('Keyboard disconnected')
    const before = await readLayer(s, target)
    if (await replaceLayer(s, target, before, after)) edits?.record({ layer: target, id: null, before, after })
  }

  async function replayEdit(direction: 'undo' | 'redo') {
    const s = ensureSession()
    const step = await history.value?.replay(direction, async edit => {
      const side = direction === 'undo' ? 'before' : 'after'
      if (edit.id !== null) {
        await loadLayer(edit.layer)
        if (session.value !== s) throw new Error('Keyboard disconnected')
        await assign(edit.layer, edit.id, edit[side])
      } else {
        const current = await readLayer(s, edit.layer)
        await replaceLayer(s, edit.layer, current, edit[side])
      }
    })
    if (step && session.value === s) return { layer: step.layer, id: step.id }
  }

  /** Drops cached layers, e.g. after a bulk import rewrote the keymap. */
  function invalidate() {
    layers.value = new Map()
    pending.clear()
  }

  return {
    layerNames,
    /** Reactive map of loaded layers; read with `.get(layer)`. */
    layers: readonly(layers),
    loadLayer,
    setKey,
    setEncoder,
    invalidate,
    canUndo,
    canRedo,
    assignWithHistory,
    copyWithHistory,
    replayEdit,
  }
}
