import { describe, expect, it } from 'vitest'
import {
  allowedPointers, buildDefinition, definitionFor, definitionForVariant, encoderSharesPointerSpot, halfOptions, hardwareKey,
  KEYBOARD_VARIANTS, layoutKeyCenter, layoutReadingOrder, MODELS, nextLayoutKey, parseHardwareKey, parseLayout, variantsFor, type Layout,
} from './keyboards'

const thumbKeys = (layout: Layout) => layout.keys.filter(k => k.row === 3 || k.row === 7)

describe('keyboards', () => {
  it('steps through a staggered split board in reading order', () => {
    const layout = parseLayout(definitionFor(0x1834)!)
    const walk = (from: string, steps: number) => {
      const ids = [from]
      for (let i = 0; i < steps; i++) ids.push(nextLayoutKey(layout, ids.at(-1)!)!)
      return ids
    }
    // Across the left half, over the gap to the right half, then the start of the next row.
    expect(walk('0,0', 12)).toEqual(['0,0', '0,1', '0,2', '0,3', '0,4', '0,5', '4,5', '4,4', '4,3', '4,2', '4,1', '4,0', '1,0'])
    expect(nextLayoutKey(layout, '6,0')).toBe('3,3')
    expect(nextLayoutKey(layout, '7,3')).toBeUndefined()
    expect(nextLayoutKey(layout, '9,9')).toBeUndefined()
  })

  it('keeps steeply staggered neighbours in their row', () => {
    // Dilemma 3x5_2: 0,2 sits 0.67u above 0,1.
    const layout = parseLayout(definitionForVariant('dilemma-3x5-2'))
    expect(nextLayoutKey(layout, '0,1')).toBe('0,2')
    expect(nextLayoutKey(layout, '0,4')).toBe('4,4')
  })

  it.each(KEYBOARD_VARIANTS.map(({ id }) => id))('orders every key of %s exactly once', id => {
    const layout = parseLayout(definitionForVariant(id))
    const order = layoutReadingOrder(layout)
    expect(new Set(order).size).toBe(layout.keys.length)
    expect(order).toHaveLength(layout.keys.length)
  })

  it.each([
    {
      model: 'Mini', pid: 0x1834, cols: 6,
      rightThumbs: ['3,3', '3,4', '3,1', '7,1', '7,3'],
      leftThumbs: ['3,3', '3,1', '7,1', '7,4', '7,3'],
    },
    {
      model: 'Nano', pid: 0x1832, cols: 5,
      rightThumbs: ['3,2', '3,3', '3,0', '7,0', '7,2'],
      leftThumbs: ['3,2', '3,0', '7,0', '7,3', '7,2'],
    },
  ])('maps all $model switches for both handednesses and the optional EC11', ({ pid, cols, rightThumbs, leftThumbs }) => {
    const fingers = [0, 1, 2].flatMap(row => [
      ...Array.from({ length: cols }, (_, col) => `${row},${col}`),
      ...Array.from({ length: cols }, (_, col) => `${row + 4},${cols - 1 - col}`),
    ])
    expect(definitionFor(pid)).toEqual(definitionFor(pid, 'right'))
    for (const handedness of ['right', 'left'] as const) {
      const def = definitionFor(pid, handedness)!
      const layout = parseLayout(def)
      const thumbs = handedness === 'left' ? leftThumbs : rightThumbs
      const positions = layout.keys.map(k => `${k.row},${k.col}`)
      expect(def.matrix).toEqual({ rows: 8, cols })
      expect([...positions].sort()).toEqual([...fingers, ...thumbs].sort())
      expect(thumbKeys(layout).map(k => `${k.row},${k.col}`)).toEqual(thumbs)
      expect(layout.keys.some(k => k.encoder !== undefined)).toBe(false)
    }
    const retrofit = variantsFor(pid).find(variant => variant.ec11)!
    const ec11 = parseLayout(definitionForVariant(retrofit.id))
    expect(ec11.keys.filter(k => k.encoder !== undefined).map(k => `${k.row},${k.col}:${k.encoder}`))
      .toEqual([`${rightThumbs[1]}:0`])
  })

  it.each([
    { id: 'charybdis-3x6-ec11', outward: ['3,4', '3,1', '3,3'] },
    { id: 'charybdis-3x5-ec11', outward: ['3,3', '3,0', '3,2'] },
  ])('orders the $id left thumbs as knob, then the switches it was checked to report', ({ id, outward }) => {
    // Left half: smaller x is farther from the split. Order checked on a Mini EC11 by pressing each control.
    const layout = parseLayout(definitionForVariant(id))
    const x = (position: string) => layoutKeyCenter(layout.keys.find(k => `${k.row},${k.col}` === position)!).x
    expect([...outward].sort((a, b) => x(a) - x(b))).toEqual(outward)
  })

  it.each([
    { id: 'charybdis-4x6', cols: 6, thumbs: ['4,3', '4,4', '4,1', '9,1', '9,3', '4,5', '4,2', '9,5'], encoders: [] },
    { id: 'charybdis-4x6-left', cols: 6, thumbs: ['4,3', '4,1', '9,1', '9,4', '9,3', '4,5', '9,2', '9,5'], encoders: [] },
    { id: 'dilemma-3x5-2', cols: 5, thumbs: ['3,0', '3,2', '7,2', '7,0'], encoders: [] },
    ...['dilemma-3x5-3', 'dilemma-3x5-3-procyon', 'dilemma-3x5-3-trackball'].map(id => ({
      id, cols: 5, thumbs: ['3,2', '3,0', '3,1', '7,1', '7,0', '7,2'], encoders: ['3,2:0', '7,2:1'],
    })),
    ...['dilemma-4x6-4', 'dilemma-4x6-4-procyon'].map(id => ({
      id, cols: 6, thumbs: ['4,3', '4,1', '4,2', '4,4', '9,4', '9,2', '9,1', '9,3'], encoders: ['4,3:0', '9,3:1'],
    })),
  ])('maps every QMK switch and encoder for $id', ({ id, cols, thumbs, encoders }) => {
    const def = definitionForVariant(id)
    const layout = parseLayout(def)
    const halfRows = cols === 5 ? 4 : 5
    const fingers = Array.from({ length: halfRows - 1 }, (_, row) => [
      ...Array.from({ length: cols }, (_, col) => `${row},${col}`),
      ...Array.from({ length: cols }, (_, col) => `${row + halfRows},${cols - 1 - col}`),
    ]).flat()
    expect(def.matrix).toEqual({ rows: 2 * halfRows, cols })
    expect(layout.keys.map(k => `${k.row},${k.col}`).sort()).toEqual([...fingers, ...thumbs].sort())
    // Dilemma push switches use GP26 + GP7, as routed by the EC11 footprint.
    expect(layout.keys.filter(k => k.encoder !== undefined).map(k => `${k.row},${k.col}:${k.encoder}`)).toEqual(encoders)
  })

  it.each(KEYBOARD_VARIANTS)('exposes the $id definition and pointing geometry', (variant) => {
    const def = definitionForVariant(variant.id)
    const group = variantsFor(variant.productId)
    const layout = parseLayout(def)
    const pointer = layout.pointers[0]!
    expect(group).toContain(variant)
    expect(group.find(v => v.handedness === variant.handedness)).toBeDefined()
    expect(definitionFor(variant.productId, variant.handedness)).toEqual(
      definitionForVariant(group.find(v => v.handedness === variant.handedness)!.id),
    )
    expect(pointer.kind).toBe(variant.pointing)
    expect(pointer.x).toBeGreaterThan(pointer.w / 2)
    expect(pointer.x + pointer.w / 2).toBeLessThan(layout.width)
    expect(pointer.y).toBeGreaterThan(pointer.h / 2)
    expect(pointer.y + pointer.h / 2).toBeLessThan(layout.height)
    expect(pointer.x > layout.width / 2).toBe(variant.handedness === 'right')
    const { model, hardware } = parseHardwareKey(variant.id)!
    expect(MODELS.find(entry => entry.id === model)?.productId).toBe(variant.productId)
    expect(hardware[variant.handedness].pointer).toBe(variant.pointing)
    expect(hardware[variant.handedness === 'left' ? 'right' : 'left'].pointer).toBe('none')
    expect(hardware.left.encoder).toBe(variant.ec11 || variant.productId === 0x1836 || variant.productId === 0x1837)
    expect(hardware.right.encoder).toBe(variant.productId === 0x1836 || variant.productId === 0x1837)
  })

  it('preserves distinct choices that share a USB product ID', () => {
    expect(variantsFor(0x1836).map(v => v.pointing)).toEqual(['cirque', 'procyon', 'trackball'])
    expect(variantsFor(0x1837).map(v => v.pointing)).toEqual(['cirque', 'procyon'])
    expect(variantsFor(0)).toEqual([])
    expect(() => definitionForVariant('constructor')).toThrow('Unknown keyboard variant')
  })

  it('places the left and right halves apart', () => {
    const layout = parseLayout(definitionFor(0x1834)!)
    const left = layout.keys.filter(k => k.row < 4)
    const right = layout.keys.filter(k => k.row >= 4)
    expect(Math.max(...left.map(k => k.x))).toBeLessThan(Math.min(...right.filter(k => k.row < 7).map(k => k.x)))
  })

  it('projects the same thumb arc on Nano, shifted one column in', () => {
    const mini = parseLayout(definitionFor(0x1834)!)
    const nano = parseLayout(definitionFor(0x1832)!)
    const thumbs = thumbKeys(mini)
    expect(thumbs.map(k => k.r)).toEqual([10, 20.5, 30, -30, -20.5])
    expect(thumbs.map(k => layoutKeyCenter(k)).map(({ x, y }) => [x.toFixed(2), y.toFixed(2)])).toEqual([
      ['4.93', '4.02'], ['6.08', '4.30'], ['7.15', '4.82'], ['8.78', '4.80'], ['9.89', '4.33'],
    ])
    expect(mini.height).toBeCloseTo(5.503, 3)
    for (const [index, key] of thumbKeys(nano).entries()) {
      const miniKey = thumbs[index]!
      const center = layoutKeyCenter(key)
      const miniCenter = layoutKeyCenter(miniKey)
      expect(key.r).toBe(miniKey.r)
      expect(center.x).toBeCloseTo(miniCenter.x - 1, 6)
      expect(center.y).toBeCloseTo(miniCenter.y, 6)
    }
  })

  it.each([0x1834, 0x1832])('mirrors the thumb arc and trackball for left-handed %i', (pid) => {
    const right = parseLayout(definitionFor(pid)!)
    const left = parseLayout(definitionFor(pid, 'left')!)
    expect(left.width).toBe(right.width)
    expect(left.height).toBeCloseTo(right.height, 6)
    expect(right.pointers[0]!.x).toBeGreaterThan(right.width / 2)
    expect(left.pointers[0]!.x).toBeCloseTo(right.width - right.pointers[0]!.x, 6)
    expect(left.pointers[0]!.y).toBe(right.pointers[0]!.y)
    const rightThumbs = thumbKeys(right).reverse()
    for (const [index, key] of thumbKeys(left).entries()) {
      const rightKey = rightThumbs[index]!
      const center = layoutKeyCenter(key)
      const rightCenter = layoutKeyCenter(rightKey)
      expect(key.r).toBe(-rightKey.r)
      expect(center.x).toBeCloseTo(right.width - rightCenter.x, 6)
      expect(center.y).toBeCloseTo(rightCenter.y, 6)
    }
  })

  it.each(MODELS)('composes every half combination for $id', (model) => {
    const left = 'left' as const
    const right = 'right' as const
    const choices = allowedPointers(model).flatMap(pointer => [false, true].map(encoder => ({ pointer, encoder })))
    for (const l of choices) {
      for (const r of choices) {
        const requested = { left: l, right: r }
        const exclusive = model.family === 'Charybdis'
        const hardware = {
          left: { ...l, encoder: l.encoder && (!exclusive || l.pointer === 'none') },
          right: { ...r, encoder: r.encoder && (!exclusive || r.pointer === 'none') },
        }
        const name = hardwareKey(model, requested)
        expect(parseHardwareKey(name)).toEqual({ model: model.id, hardware })
        const def = buildDefinition(model.id, requested)
        const layout = parseLayout(def)
        const { rows, cols } = def.matrix
        const halfRows = rows / 2
        const positions = layout.keys.map(key => `${key.row},${key.col}`)
        expect(new Set(positions).size, name).toBe(positions.length)
        expect(layout.keys.every(key => key.row >= 0 && key.row < rows && key.col >= 0 && key.col < cols), name).toBe(true)
        expect(layout.pointers.map(pointer => [pointer.side, pointer.kind]), name)
          .toEqual(([left, right]).filter(side => hardware[side].pointer !== 'none').map(side => [side, hardware[side].pointer]))

        const encoders = [
          ...layout.keys.flatMap(key => key.encoder === undefined ? [] : [{ index: key.encoder, x: layoutKeyCenter(key).x }]),
          ...layout.rotary,
        ].sort((a, b) => a.index - b.index)
        const expectedSides = ([left, right]).filter(side => hardware[side].encoder)
        expect(encoders.map(knob => [knob.index, knob.x < layout.width / 2 ? left : right]), name)
          .toEqual(expectedSides.map((side, index) => [index, side]))

        for (const side of [left, right]) {
          const keys = layout.keys.filter(key => (key.row < halfRows) === (side === left))
          const pointer = hardware[side].pointer !== 'none'
          const thumbs = model.family === 'Charybdis'
            ? halfRows === 4 ? (pointer ? 2 : 3) : (pointer ? 3 : 5)
            : model.id === 'dilemma-3x5-2' ? 2 : halfRows - 1
          expect(keys.length, name).toBe((halfRows - 1) * cols + thumbs)
          const hasPush = model.family === 'Charybdis' ? !pointer : model.id !== 'dilemma-3x5-2'
          expect(keys.filter(key => key.encoder !== undefined).length, name).toBe(Number(hardware[side].encoder && hasPush))
        }
      }
    }
  })

  it.each(MODELS)('offers a shared pointer/encoder control only on Charybdis: $id', (model) => {
    expect(encoderSharesPointerSpot(model.id)).toBe(model.family === 'Charybdis')
    expect(halfOptions(model)).toEqual(model.family === 'Charybdis'
      ? ['none', 'trackball', 'cirque', 'procyon', 'encoder']
      : ['none', 'trackball', 'cirque', 'procyon'])
  })

  it('normalizes older hardware keys while retaining legitimate Dilemma combinations', () => {
    const suffix = ':L-cirque+enc/R-procyon+enc'
    const charybdis = parseHardwareKey(`charybdis-3x6${suffix}`)!
    expect(hardwareKey(charybdis.model, charybdis.hardware)).toBe('charybdis-3x6:L-cirque/R-procyon')
    expect(charybdis.hardware).toEqual({
      left: { pointer: 'cirque', encoder: false }, right: { pointer: 'procyon', encoder: false },
    })
    const dilemma = parseHardwareKey(`dilemma-3x5-3${suffix}`)!
    expect(hardwareKey(dilemma.model, dilemma.hardware)).toBe(`dilemma-3x5-3${suffix}`)
    expect(dilemma.hardware).toEqual({
      left: { pointer: 'cirque', encoder: true }, right: { pointer: 'procyon', encoder: true },
    })
  })

  it('rejects incomplete and unknown hardware keys', () => {
    expect(parseHardwareKey('dilemma-3x5-3-cirque')).toBeUndefined()
    expect(parseHardwareKey('charybdis-3x6:L-foo/R-trackball')).toBeUndefined()
    expect(parseHardwareKey('charybdis-3x6:L-none+enc')).toBeUndefined()
    expect(parseHardwareKey('charybdis-3x6:L-none/R-trackball\n')).toBeUndefined()
  })
})
