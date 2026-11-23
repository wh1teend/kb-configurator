import { describe, expect, it } from 'vitest'
import { definitionFor, layoutKeyCenter, parseLayout, type Layout } from './keyboards'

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
  ])('maps all $model matrix keys and the encoder on both handednesses', ({ pid, cols, rightThumbs, leftThumbs }) => {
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
      const enc = layout.keys.filter(k => k.encoder !== undefined)
      expect(enc.map(k => `${k.row},${k.col}:${k.encoder}`))
        .toEqual(handedness === 'left' ? [] : [`${rightThumbs[1]}:0`])
    }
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
    expect(right.trackball!.x).toBeGreaterThan(right.width / 2)
    expect(left.trackball!.x).toBeCloseTo(right.width - right.trackball!.x, 6)
    expect(left.trackball!.y).toBe(right.trackball!.y)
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
