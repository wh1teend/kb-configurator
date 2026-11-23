// Shared keymap cache for every page that shows the keyboard (keymap, combos,
// key actions, RGB, test). Layers are read from the device once per session and
// updated only after a write resolves.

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
  const { session, layout, definition } = useKeyboard()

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

  /** Reads a layer (cached) and returns it. */
  function loadLayer(layer: number): Promise<LayerData> {
    const s = ensureSession()
    const cached = layers.value.get(layer)
    if (cached) return Promise.resolve(cached)
    const inflight = pending.get(layer)
    if (inflight) return inflight
    const read = (async () => {
      const { rows, cols } = matrix()
      const codes = await s.via.getLayer(layer, rows, cols)
      const keys = new Map<string, number>()
      const encoders = new Map<number, EncoderCodes>()
      for (const key of layout.value?.keys ?? []) {
        keys.set(slotId(key.row, key.col), codes[key.row * cols + key.col]!)
        if (key.encoder !== undefined && s.info.encoders) {
          encoders.set(key.encoder, {
            ccw: await s.via.getEncoder(layer, key.encoder, false),
            cw: await s.via.getEncoder(layer, key.encoder, true),
          })
        }
      }
      const data = { keys, encoders }
      if (cachedFor === s) commit(layer, data)
      return data
    })()
    pending.set(layer, read)
    return read.finally(() => pending.delete(layer))
  }

  async function setKey(layer: number, row: number, col: number, code: number) {
    const s = ensureSession()
    await s.via.setKeycode(layer, row, col, code)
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
    const data = layers.value.get(layer)
    if (!data) return
    const encoders = new Map(data.encoders)
    const prev = encoders.get(index) ?? { ccw: 0, cw: 0 }
    encoders.set(index, clockwise ? { ...prev, cw: code } : { ...prev, ccw: code })
    commit(layer, { ...data, encoders })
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
  }
}
