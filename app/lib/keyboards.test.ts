import { describe, expect, it } from 'vitest'
import { definitionFor, definitionForVariant, KEYBOARD_VARIANTS, layoutKeyCenter, parseLayout, variantsFor, type Layout } from './keyboards'

const thumbKeys = (layout: Layout) => layout.keys.filter(k => k.row === 3 || k.row === 7)

describe('keyboards', () => {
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
    expect(definitionFor(pid)).toBe(definitionFor(pid, 'right'))
    for (const handedness of ['right', 'left'] as const) {
      const def = definitionFor(pid, handedness)!
      const layout = parseLayout(def)
      const thumbs = handedness === 'left' ? leftThumbs : rightThumbs
      const positions = layout.keys.map(k => `${k.row},${k.col}`)
      expect(def.matrix).toEqual({ rows: 8, cols })
      expect([...positions].sort()).toEqual([...fingers, ...thumbs].sort())
      expect(thumbKeys(layout).map(k => `${k.row},${k.col}`)).toEqual(thumbs)
      // The left variants preserve the firmware's LAYOUT argument order.
      if (handedness === 'left') expect(positions).toEqual([...fingers, ...thumbs])
      expect(layout.keys.some(k => k.encoder !== undefined)).toBe(false)
    }
    const retrofit = variantsFor(pid).find(variant => variant.ec11)!
    const ec11 = parseLayout(definitionForVariant(retrofit.id))
    expect(ec11.keys.filter(k => k.encoder !== undefined).map(k => `${k.row},${k.col}:${k.encoder}`))
      .toEqual([`${rightThumbs[1]}:0`])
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
    expect(layout.keys.map(k => `${k.row},${k.col}`)).toEqual([...fingers, ...thumbs])
    // Dilemma push switches use GP26 + GP7, as routed by the EC11 footprint.
    expect(layout.keys.filter(k => k.encoder !== undefined).map(k => `${k.row},${k.col}:${k.encoder}`)).toEqual(encoders)
  })

  it.each(KEYBOARD_VARIANTS)('exposes the $id definition and pointing geometry', (variant) => {
    const def = definitionForVariant(variant.id)
    const group = variantsFor(variant.productId)
    const layout = parseLayout(def)
    const pointer = layout.pointing!
    expect(group).toContain(variant)
    expect(group.find(v => v.handedness === variant.handedness)).toBeDefined()
    expect(definitionFor(variant.productId, variant.handedness)).toBe(
      definitionForVariant(group.find(v => v.handedness === variant.handedness)!.id),
    )
    expect(pointer.kind).toBe(variant.pointing)
    expect(pointer.x).toBeGreaterThan(pointer.w / 2)
    expect(pointer.x + pointer.w / 2).toBeLessThan(layout.width)
    expect(pointer.y).toBeGreaterThan(pointer.h / 2)
    expect(pointer.y + pointer.h / 2).toBeLessThan(layout.height)
    expect(pointer.x > layout.width / 2).toBe(variant.handedness === 'right')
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
    expect(right.pointing!.x).toBeGreaterThan(right.width / 2)
    expect(left.pointing!.x).toBeCloseTo(right.width - right.pointing!.x, 6)
    expect(left.pointing!.y).toBe(right.pointing!.y)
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
})
