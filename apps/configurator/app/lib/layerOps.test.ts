import { describe, expect, it } from 'vitest'
import { parseKeycode } from './keycodes'
import { effectiveLayerName, layerOfKeycode, planAddLayer, planDeleteLayer, planKeyDrop, remapLayerKeycode, unreachedLayers } from './layerOps'
import type { LayerSnapshot } from './layerOps'

const codes = (...values: string[]) => values.map(parseKeycode)
function snapshot(keys: string[], cw = 'KC_TRNS', ccw = 'KC_TRNS'): LayerSnapshot {
  return { keys: Uint16Array.from(codes(...keys)), encoders: new Map([[0, { cw: parseKeycode(cw), ccw: parseKeycode(ccw) }]]) }
}

const defaults = ['Base', 'Lower', 'Raise', 'Pointer']

const layerFunctions = ['MO', 'TG', 'TO', 'TT', 'OSL', 'DF', 'PDF']

describe('layer management planning', () => {
  it('marks layers no key on another layer switches to', () => {
    const codes = (...keys: string[]) => keys.map(parseKeycode)
    expect(unreachedLayers([
      codes('KC_A', 'MO(1)', 'LT(2, KC_SPC)'),
      codes('KC_TRNS', 'TG(4)'),
      codes('KC_B'),
      codes('TG(3)'), // only leaves layer 3
      codes('KC_C'),
      codes('KC_D'),
    ])).toEqual(new Set([3, 5]))
    // The auto-mouse layer needs no key.
    expect(unreachedLayers([codes('KC_A'), codes('KC_B')], [1])).toEqual(new Set())
  })

  it.each(layerFunctions)('remaps %s without changing below-target references or unrelated keycodes', fn => {
    expect(layerOfKeycode(parseKeycode(`${fn}(7)`))).toBe(7)
    expect(remapLayerKeycode(parseKeycode(`${fn}(0)`), 1)).toBe(parseKeycode(`${fn}(0)`))
    expect(remapLayerKeycode(parseKeycode(`${fn}(1)`), 1)).toBe(0)
    expect(remapLayerKeycode(parseKeycode(`${fn}(2)`), 1)).toBe(parseKeycode(`${fn}(1)`))
    expect(remapLayerKeycode(parseKeycode(`${fn}(31)`), 16)).toBe(parseKeycode(`${fn}(30)`))
    expect(remapLayerKeycode(parseKeycode(`${fn}(31)`), 31)).toBe(0)
    expect(() => parseKeycode(`${fn}(32)`)).toThrow()
  })

  it('preserves raw tap and mod bits when moving LT and LM', () => {
    expect(remapLayerKeycode(parseKeycode('LT(7, KC_A)'), 1)).toBe(parseKeycode('LT(6, KC_A)'))
    expect(remapLayerKeycode(parseKeycode('LM(7, MOD_RCTL | MOD_RSFT)'), 1)).toBe(parseKeycode('LM(6, MOD_RCTL | MOD_RSFT)'))
    expect(remapLayerKeycode(parseKeycode('LT(1, KC_A)'), 1)).toBe(0)
    expect(remapLayerKeycode(parseKeycode('LM(1, MOD_LCTL)'), 1)).toBe(0)
    expect(remapLayerKeycode(parseKeycode('LT(15, KC_A)'), 16)).toBe(parseKeycode('LT(15, KC_A)'))
    expect(remapLayerKeycode(parseKeycode('LM(15, MOD_LCTL)'), 16)).toBe(parseKeycode('LM(15, MOD_LCTL)'))
    expect(() => parseKeycode('LT(16, KC_A)')).toThrow()
    expect(() => parseKeycode('LM(16, MOD_LCTL)')).toThrow()
    for (const code of codes('MT(MOD_LCTL, KC_A)', 'OSM(MOD_LCTL)', 'TD(4)', 'KC_TRNS', 'KC_A')) {
      expect(layerOfKeycode(code)).toBeUndefined()
      expect(remapLayerKeycode(code, 1)).toBe(code)
    }
  })

  it('clears the next physical layer to transparent or keeps the original snapshot', () => {
    const hidden = snapshot(['KC_A', 'KC_TRNS'], 'KC_NO')
    const plan = planAddLayer(4, hidden)
    expect(plan.index).toBe(4)
    expect(plan.before).toBe(hidden)
    expect(plan.clear).toEqual(snapshot(['KC_TRNS', 'KC_TRNS']))
    expect(plan.hasOldAssignments).toBe(true)
    expect(planAddLayer(4, plan.clear).hasOldAssignments).toBe(false)
  })

  it('shifts visible layers, clears the last and remaps references even in hidden layers', () => {
    const input = {
      visibleCount: 4, defaultNames: defaults, names: ['', 'Trash', '', 'Pointer edit', 'Keep hidden name'],
      layers: [snapshot(['MO(2)', 'LT(1, KC_A)'], 'TG(3)'), snapshot(['KC_X', 'KC_X']), snapshot(['KC_B', 'MO(3)'], 'MO(0)', 'MO(1)'),
        snapshot(['TD(0)', 'TD(1)']), snapshot(['PDF(4)', 'KC_Q'], 'TT(7)')],
      combos: [{ result: parseKeycode('TG(1)'), keys: codes('KC_Q', 'MO(3)') }, { result: parseKeycode('KC_A'), keys: codes('MO(1)', 'KC_A') }],
      tapDances: [{ onTap: parseKeycode('MO(1)'), onHold: 0, onDoubleTap: 0, onTapHold: 0, tappingTerm: 220 },
        { onTap: parseKeycode('KC_A'), onHold: parseKeycode('LT(3, KC_B)'), onDoubleTap: 0, onTapHold: 0, tappingTerm: 0 }],
      pointerModes: [{ activateOnLayer: 0 }, { activateOnLayer: 1 }, { activateOnLayer: 3, customKeys: { left: parseKeycode('OSL(2)'), right: 0, up: 0, down: 0 } }],
      autoMouseLayer: 2,
    }
    const plan = planDeleteLayer(input, 1)
    expect(plan.visibleCount).toBe(3)
    expect(plan.layers.map(change => change.after)).toEqual([
      snapshot(['MO(1)', 'KC_NO'], 'TG(2)'), snapshot(['KC_B', 'MO(2)'], 'MO(0)', 'KC_NO'),
      snapshot(['KC_NO', 'TD(1)']), snapshot(['KC_TRNS', 'KC_TRNS']), snapshot(['PDF(3)', 'KC_Q'], 'TT(6)'),
    ])
    expect(plan.names).toEqual([{ index: 1, before: 'Trash', after: 'Raise' }, { index: 2, before: '', after: 'Pointer edit' }, { index: 3, before: 'Pointer edit', after: '' }])
    expect(plan.combos.map(change => change.after)).toEqual([{ result: 0, keys: codes('KC_Q', 'MO(2)') }, { result: 0, keys: [] }])
    expect(plan.tapDances.map(change => change.after)).toEqual([
      { onTap: 0, onHold: 0, onDoubleTap: 0, onTapHold: 0, tappingTerm: 220 },
      { onTap: parseKeycode('KC_A'), onHold: parseKeycode('LT(2, KC_B)'), onDoubleTap: 0, onTapHold: 0, tappingTerm: 0 },
    ])
    expect(plan.pointerModes.map(change => [change.index, change.after])).toEqual([
      [1, { activateOnLayer: 0 }], [2, { activateOnLayer: 2, customKeys: { left: parseKeycode('OSL(1)'), right: 0, up: 0, down: 0 } }],
    ])
    expect(plan).toMatchObject({ keyReferences: 5, encoderReferences: 3, autoMouse: { index: 2, name: 'Pointer edit' } })
    expect(input.layers[0]).toEqual(snapshot(['MO(2)', 'LT(1, KC_A)'], 'TG(3)'))
  })

  it('does not give a shifted unnamed layer the previous occupant’s built-in name', () => {
    const layers = Array.from({ length: 5 }, () => snapshot(['KC_TRNS']))
    const input = { visibleCount: 5, layers, names: [], defaultNames: defaults, combos: [], tapDances: [], pointerModes: [], autoMouseLayer: 3 }
    const plan = planDeleteLayer(input, 1)
    expect(plan.names).toContainEqual({ index: 3, before: '', after: 'Layer 3' })
    expect(plan.autoMouse).toEqual({ index: 3, name: 'Layer 3' })
  })

  it('moves complete RGB records, clearing the vacated layer and initializing added layers', () => {
    const layers = Array.from({ length: 4 }, () => snapshot(['KC_TRNS']))
    const none = { r: 0, g: 0, b: 0, passthrough: false, on: false, custom: false }
    const red = { ...none, r: 64, custom: true, on: true }
    const passthrough = { ...none, custom: true, on: true, passthrough: true }
    const off = { ...none, custom: true }
    const input = { visibleCount: 4, layers, names: [], defaultNames: defaults, combos: [], tapDances: [], pointerModes: [] }
    const plan = planDeleteLayer({ ...input, leds: [[red, none], [passthrough, off], [none, off]] }, 1)
    expect(plan.leds).toEqual([
      { layer: 1, index: 0, before: red, after: passthrough },
      { layer: 1, index: 1, before: none, after: off },
      { layer: 2, index: 0, before: passthrough, after: none },
      { layer: 3, index: 1, before: off, after: none },
    ])
    expect(planAddLayer(3, layers[3]!, [none, red]).leds).toEqual([{ layer: 3, index: 1, before: red, after: none }])
    expect(planAddLayer(3, layers[3]!, null)).toMatchObject({ rgbUnavailable: true, leds: [] })
    expect(planDeleteLayer({ ...input, leds: null }, 1)).toMatchObject({ rgbUnavailable: true, leds: [] })
  })

  it('preserves layer 31 assignments, names and RGB while moving them into layer 30', () => {
    const none = { r: 0, g: 0, b: 0, passthrough: false, on: false, custom: false }
    const red = { ...none, r: 64, custom: true, on: true }
    const layers = Array.from({ length: 32 }, (_, index) => index === 31 ? snapshot(['MO(31)'], 'TG(31)') : snapshot(['KC_TRNS']))
    const names = Array.from({ length: 32 }, (_, index) => index === 31 ? 'Top' : '')
    const input = { visibleCount: 32, layers, names, defaultNames: [], combos: [], tapDances: [], pointerModes: [{ activateOnLayer: 31 }] }
    const plan = planDeleteLayer({ ...input, leds: [[none], [red]] }, 30)
    expect(plan.visibleCount).toBe(31)
    expect(plan.layers.map(change => [change.index, change.after])).toEqual([
      [30, snapshot(['MO(30)'], 'TG(30)')], [31, snapshot(['KC_TRNS'])],
    ])
    expect(plan.names.map(change => [change.index, change.after])).toEqual([[30, 'Top'], [31, '']])
    expect(plan.pointerModes[0]?.after.activateOnLayer).toBe(30)
    expect(plan.leds).toEqual([
      { layer: 30, index: 0, before: none, after: red },
      { layer: 31, index: 0, before: red, after: none },
    ])
    expect(planAddLayer(31, layers[31]!, [red]).leds).toEqual([{ layer: 31, index: 0, before: red, after: none }])
  })

  it('clears the last addressable RGB layer when a newer non-RGB layer moves into it', () => {
    const none = { r: 0, g: 0, b: 0, passthrough: false, on: false, custom: false }
    const red = { ...none, r: 64, custom: true, on: true }
    const layers = Array.from({ length: 12 }, () => snapshot(['KC_TRNS']))
    const input = { visibleCount: 12, layers, names: [], defaultNames: [], combos: [], tapDances: [], pointerModes: [] }
    expect(planDeleteLayer({ ...input, leds: [[none], [red]] }, 8)).toMatchObject({
      rgbUnavailable: false,
      leds: [
        { layer: 8, index: 0, before: none, after: red },
        { layer: 9, index: 0, before: red, after: none },
      ],
    })
  })

  it('never deletes base or a hidden layer, and warns when the firmware pointer index becomes hidden', () => {
    const input = { visibleCount: 2, layers: [snapshot(['KC_A']), snapshot(['KC_B'])], names: [], defaultNames: defaults, combos: [], tapDances: [], pointerModes: [], autoMouseLayer: 1 }
    expect(() => planDeleteLayer(input, 0)).toThrow(RangeError)
    expect(() => planDeleteLayer(input, 2)).toThrow(RangeError)
    expect(planDeleteLayer(input, 1).autoMouse).toEqual({ index: 1, name: null })
    expect(effectiveLayerName(1, undefined, defaults)).toBe('Lower')
    expect(effectiveLayerName(7, '', defaults)).toBe('Layer 7')
  })
})

describe('board drag and drop', () => {
  // 2x2 matrix: ids "row,col"; encoder 0 has cw=KC_VOLU, ccw=KC_VOLD.
  const base = snapshot(['KC_A', 'KC_B', 'KC_C', 'KC_D'], 'KC_VOLU', 'KC_VOLD')

  it('swaps two keys and leaves the source snapshot untouched', () => {
    const after = planKeyDrop(base, 2, '0,0', '1,1', false)!
    expect([...after.keys]).toEqual(codes('KC_D', 'KC_B', 'KC_C', 'KC_A'))
    expect([...base.keys]).toEqual(codes('KC_A', 'KC_B', 'KC_C', 'KC_D'))
    expect(after.encoders).toBe(base.encoders)
  })

  it('copies onto the target and keeps the source when copying', () => {
    expect([...planKeyDrop(base, 2, '0,1', '1,0', true)!.keys]).toEqual(codes('KC_A', 'KC_B', 'KC_B', 'KC_D'))
  })

  it('swaps between a key and an encoder direction', () => {
    const after = planKeyDrop(base, 2, 'enc:0:cw', '0,0', false)!
    expect(after.keys[0]).toBe(parseKeycode('KC_VOLU'))
    expect(after.encoders.get(0)).toEqual({ cw: parseKeycode('KC_A'), ccw: parseKeycode('KC_VOLD') })
  })

  it('ignores no-op and invalid drops', () => {
    expect(planKeyDrop(base, 2, '0,0', '0,0', false)).toBeUndefined()
    expect(planKeyDrop(snapshot(['KC_A', 'KC_A', 'KC_C', 'KC_D']), 2, '0,0', '0,1', false)).toBeUndefined()
    expect(planKeyDrop(base, 2, '0,0', '0,5', false)).toBeUndefined()
    expect(planKeyDrop(base, 2, 'enc:3:cw', '0,0', false)).toBeUndefined()
  })
})
