import { describe, expect, it } from 'vitest'
import { definitionFor, layoutKeyCenter, parseLayout } from './keyboards'

describe('keyboards', () => {
  it.each([
    [0x1834, 41, '3,4'],
    [0x1832, 35, '3,3'],
  ])('parses %i with every matrix key once and the encoder on the centre thumb', (pid, count, encoderKey) => {
    const def = definitionFor(pid)!
    const layout = parseLayout(def)
    expect(layout.keys).toHaveLength(count)
    const positions = layout.keys.map(k => `${k.row},${k.col}`)
    expect(new Set(positions).size).toBe(count)
    for (const k of layout.keys) {
      expect(k.row).toBeLessThan(def.matrix.rows)
      expect(k.col).toBeLessThan(def.matrix.cols)
    }
    const enc = layout.keys.filter(k => k.encoder !== undefined)
    expect(enc.map(k => `${k.row},${k.col}:${k.encoder}`)).toEqual([`${encoderKey}:0`])
  })

  it('places the left and right halves apart', () => {
    const layout = parseLayout(definitionFor(0x1834)!)
    const left = layout.keys.filter(k => k.row < 4)
    const right = layout.keys.filter(k => k.row >= 4)
    expect(Math.max(...left.map(k => k.x))).toBeLessThan(Math.min(...right.filter(k => k.row < 7).map(k => k.x)))
  })

  it('projects the five Mini thumbs around their KLE origin and keeps Nano thumbs straight', () => {
    const mini = parseLayout(definitionFor(0x1834)!)
    const thumbs = mini.keys.filter(k => k.row === 3 || k.row === 7)
    expect(thumbs.map(k => k.r)).toEqual([10, 20.5, 30, -30, -20.5])
    expect(thumbs.map(k => layoutKeyCenter(k)).map(({ x, y }) => [x.toFixed(2), y.toFixed(2)])).toEqual([
      ['4.93', '4.02'], ['6.08', '4.30'], ['7.15', '4.82'], ['8.78', '4.80'], ['9.89', '4.33'],
    ])
    expect(mini.height).toBeCloseTo(5.503, 3)
    expect(parseLayout(definitionFor(0x1832)!).keys.every(k => k.r === 0)).toBe(true)
  })
})
