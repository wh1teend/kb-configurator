import { decodeKeycode } from './keycodes'
import type { ArgosComboDefinition, ArgosLed, ArgosTapDance } from './protocol/argos'
import type { PointerModeInfo } from './protocol/pointer'

const TRANSPARENT = 1
const tapDanceBase = 0x5700

export interface LayerSnapshot {
  keys: Uint16Array
  encoders: ReadonlyMap<number, { ccw: number; cw: number }>
}

type KeyPosition =
  | { matrixIndex: number }
  | { encoder: number; direction: 'cw' | 'ccw' }

function keyPosition(id: string, cols: number): KeyPosition | undefined {
  const encoder = /^enc:(\d+):(cw|ccw)$/.exec(id)
  if (encoder) return { encoder: Number(encoder[1]), direction: encoder[2] === 'cw' ? 'cw' : 'ccw' }
  const key = /^(\d+),(\d+)$/.exec(id)
  if (!key) return
  const col = Number(key[2])
  if (col < cols) return { matrixIndex: Number(key[1]) * cols + col }
}

/** Plan a board-to-board drop without modifying the original layer or unrelated slots. */
export function planKeyDrop(before: LayerSnapshot, cols: number, from: string, to: string, copy: boolean): LayerSnapshot | undefined {
  if (from === to) return
  const source = keyPosition(from, cols)
  const target = keyPosition(to, cols)
  if (!source || !target) return

  function read(position: KeyPosition) {
    return 'matrixIndex' in position
      ? before.keys[position.matrixIndex]
      : before.encoders.get(position.encoder)?.[position.direction]
  }
  const sourceCode = read(source)
  const targetCode = read(target)
  if (sourceCode === undefined || targetCode === undefined || sourceCode === targetCode) return

  let keys: Uint16Array | undefined
  let encoders: Map<number, { ccw: number; cw: number }> | undefined
  function write(position: KeyPosition, code: number) {
    if ('matrixIndex' in position) {
      keys ??= before.keys.slice()
      keys[position.matrixIndex] = code
    } else {
      encoders ??= new Map(before.encoders)
      const codes = encoders.get(position.encoder)!
      encoders.set(position.encoder, { ...codes, [position.direction]: code })
    }
  }
  write(target, sourceCode)
  if (!copy) write(source, targetCode)
  return { keys: keys ?? before.keys, encoders: encoders ?? before.encoders }
}

type PointerLayerSettings = Pick<PointerModeInfo, 'activateOnLayer' | 'customKeys'>
type Change<T> = { index: number; before: T; after: T }
type LedChange = Change<ArgosLed> & { layer: number }
const NO_LED_OVERRIDE: Readonly<ArgosLed> = Object.freeze({ r: 0, g: 0, b: 0, passthrough: false, on: false, custom: false })

interface DeleteInput {
  visibleCount: number
  layers: readonly LayerSnapshot[]
  names: readonly string[]
  defaultNames: readonly string[]
  combos: readonly ArgosComboDefinition[]
  tapDances: readonly ArgosTapDance[]
  pointerModes: readonly PointerLayerSettings[]
  /** Consecutive RGB layers starting at the deleted layer, or null when Argos cannot address the LEDs. */
  leds?: readonly (readonly ArgosLed[])[] | null
  autoMouseLayer?: number
}

export function layerOfKeycode(code: number): number | undefined {
  if (code < 0x4000 || code >= 0x5300) return undefined
  switch (decodeKeycode(code).kind) {
    case 'layer': return code & 0x1f
    case 'layer-tap': return (code >> 8) & 0xf
    case 'layer-mod': return (code >> 5) & 0xf
  }
}

/**
 * Layers that no key or encoder on another layer refers to (MO, LT, TG, TO, OSL, TT, DF, LM), given
 * each visible layer's codes. This is a direct-reference check, not reachability from layer 0.
 * Layer 0 is the default layer and never listed.
 */
export function unreferencedLayers(codesByLayer: readonly (readonly number[])[]): Set<number> {
  const referenced = new Set([0])
  codesByLayer.forEach((codes, index) => {
    for (const code of codes) {
      const target = layerOfKeycode(code)
      // A key that only leaves a layer (TG(3) on layer 3) is no way into it.
      if (target !== undefined && target !== index) referenced.add(target)
    }
  })
  return new Set([...codesByLayer.keys()].filter(index => !referenced.has(index)))
}

export function remapLayerKeycode(code: number, deleted: number): number {
  const layer = layerOfKeycode(code)
  if (layer === undefined || layer < deleted) return code
  if (layer === deleted) return 0
  // Keep the rest of the encoding byte-for-byte, including the tap key or modifiers.
  return code - (code < 0x5000 ? 0x100 : code < 0x5200 ? 0x20 : 1)
}

export function effectiveLayerName(index: number, name: string | undefined, defaults: readonly string[]): string {
  return name || defaults[index] || `Layer ${index}`
}

function transparent(snapshot: LayerSnapshot): LayerSnapshot {
  return {
    keys: new Uint16Array(snapshot.keys.length).fill(TRANSPARENT),
    encoders: new Map(Array.from(snapshot.encoders.keys(), index => [index, { ccw: TRANSPARENT, cw: TRANSPARENT }])),
  }
}

function sameLayer(a: LayerSnapshot, b: LayerSnapshot) {
  return a.keys.length === b.keys.length && a.encoders.size === b.encoders.size
    && a.keys.every((code, index) => b.keys[index] === code)
    && Array.from(a.encoders).every(([index, codes]) => {
      const next = b.encoders.get(index)
      return next?.cw === codes.cw && next.ccw === codes.ccw
    })
}

function planLedChanges(layer: number, current: readonly ArgosLed[], next?: readonly ArgosLed[]): LedChange[] {
  return current.flatMap((before, index) => {
    const after = next?.[index] ?? NO_LED_OVERRIDE
    return before.r === after.r && before.g === after.g && before.b === after.b
      && before.custom === after.custom && before.on === after.on && before.passthrough === after.passthrough
      ? [] : [{ layer, index, before, after }]
  })
}

export interface AddLayerPlan {
  index: number
  before: LayerSnapshot
  clear: LayerSnapshot
  hasOldAssignments: boolean
  leds: LedChange[]
  rgbUnavailable: boolean
}

export function planAddLayer(index: number, hidden: LayerSnapshot, leds?: readonly ArgosLed[] | null): AddLayerPlan {
  const clear = transparent(hidden)
  return {
    index, before: hidden, clear, hasOldAssignments: !sameLayer(hidden, clear),
    leds: leds ? planLedChanges(index, leds) : [], rgbUnavailable: leds === null,
  }
}

export interface DeleteLayerPlan {
  index: number
  visibleCount: number
  layers: Change<LayerSnapshot>[]
  names: Change<string>[]
  combos: Change<ArgosComboDefinition>[]
  tapDances: Change<ArgosTapDance>[]
  pointerModes: Change<PointerLayerSettings>[]
  leds: LedChange[]
  rgbUnavailable: boolean
  keyReferences: number
  encoderReferences: number
  autoMouse: { index: number; name: string | null } | undefined
}

export function planDeleteLayer(input: DeleteInput, deleted: number): DeleteLayerPlan {
  const { visibleCount, layers, names, defaultNames, autoMouseLayer } = input
  if (!Number.isInteger(deleted) || deleted < 1 || deleted >= visibleCount) throw new RangeError('Select a visible layer other than layer 0 to delete')
  const last = visibleCount - 1
  const plan: DeleteLayerPlan = {
    index: deleted, visibleCount: last, layers: [], names: [], combos: [], tapDances: [], pointerModes: [],
    leds: [], rgbUnavailable: input.leds === null,
    keyReferences: 0, encoderReferences: 0, autoMouse: undefined,
  }
  const remap = (code: number) => remapLayerKeycode(code, deleted)
  const releasedDances = new Set<number>()
  const actions = ['onTap', 'onHold', 'onDoubleTap', 'onTapHold'] as const
  input.tapDances.forEach((before, index) => {
    const after = { ...before }
    for (const action of actions) after[action] = remap(before[action])
    if (actions.every(action => after[action] === before[action])) return
    plan.tapDances.push({ index, before, after })
    if (actions.every(action => !after[action])) releasedDances.add(tapDanceBase + index)
  })

  const mapCode = (code: number) => releasedDances.has(code) ? 0 : remap(code)
  input.combos.forEach((before, index) => {
    const result = mapCode(before.result)
    const keys = before.keys.map(mapCode)
    const inputsChanged = keys.some((code, i) => code !== before.keys[i])
    if (!inputsChanged && result === before.result) return
    const lostTrigger = inputsChanged && keys.some((code, i) => code === 0 && before.keys[i] !== 0)
    const after = lostTrigger ? { result: 0, keys: [] } : { result, keys }
    plan.combos.push({ index, before, after })
  })
  input.pointerModes.forEach((before, index) => {
    const old = before.activateOnLayer
    const activateOnLayer = old < deleted ? old : old === deleted ? 0 : old - 1
    const keys = before.customKeys
    const nextKeys = keys && { left: mapCode(keys.left), right: mapCode(keys.right), up: mapCode(keys.up), down: mapCode(keys.down) }
    const changed = keys && nextKeys && (keys.left !== nextKeys.left || keys.right !== nextKeys.right || keys.up !== nextKeys.up || keys.down !== nextKeys.down)
    if (activateOnLayer !== old || changed) {
      const after = { activateOnLayer, customKeys: changed ? nextKeys : keys }
      plan.pointerModes.push({ index, before, after })
    }
  })

  layers.forEach((before, index) => {
    let after: LayerSnapshot
    if (index === last) after = transparent(before)
    else {
      const source = index >= deleted && index < last ? layers[index + 1]! : before
      const keys = source.keys.map(code => {
        const next = mapCode(code)
        if (next !== code) plan.keyReferences++
        return next
      })
      const encoders = new Map<number, { ccw: number; cw: number }>()
      for (const [encoder, { ccw, cw }] of source.encoders) {
        const next = { ccw: mapCode(ccw), cw: mapCode(cw) }
        plan.encoderReferences += Number(next.ccw !== ccw) + Number(next.cw !== cw)
        encoders.set(encoder, next)
      }
      after = { keys, encoders }
    }
    if (!sameLayer(before, after)) plan.layers.push({ index, before, after })
  })

  input.leds?.forEach((current, offset) => {
    plan.leds.push(...planLedChanges(deleted + offset, current, input.leds?.[offset + 1]))
  })

  for (let index = deleted; index <= last; index++) {
    const before = names[index] ?? ''
    // An unnamed layer moved onto a built-in slot must not inherit that slot's old name.
    const after = index === last ? '' : names[index + 1] || defaultNames[index + 1] || (defaultNames[index] ? `Layer ${index}` : '')
    if (before !== after) plan.names.push({ index, before, after })
  }
  if (autoMouseLayer !== undefined && deleted <= autoMouseLayer) {
    const changedName = plan.names.find(change => change.index === autoMouseLayer)?.after
    plan.autoMouse = {
      index: autoMouseLayer,
      name: autoMouseLayer >= last ? null : effectiveLayerName(autoMouseLayer, changedName ?? names[autoMouseLayer], defaultNames),
    }
  }
  return plan
}
