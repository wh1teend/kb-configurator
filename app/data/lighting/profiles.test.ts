import { describe, expect, it } from 'vitest'
import { definitionFor, parseLayout } from '~/lib/keyboards'
import { ledIndexAt, lightingProfiles } from './profiles'

const mini = 0x1834
const nano = 0x1832

describe('EC11 lighting profiles', () => {
  it.each([mini, nano])('uses compiled-in effect IDs for %i', (pid) => {
    const effects = lightingProfiles[pid]?.effects
    expect(effects).toHaveLength(45)
    expect(effects?.[0]).toBe('Off')
    expect(effects?.slice(28, 33)).toEqual(['Pixel Rain', 'Pixel Flow', 'Pixel Fractal', 'Typing Heatmap', 'Digital Rain'])
    expect(effects?.[44]).toBe('Solid Multisplash')
  })

  it.each([[mini, 40], [nano, 35]])('maps %i layout keys to unique LED indexes', (pid, count) => {
    const indexes = parseLayout(definitionFor(pid)!).keys
      .map(key => ledIndexAt(pid, key.row, key.col))
      .filter(index => index !== undefined)
    expect(indexes).toHaveLength(count)
    expect(new Set(indexes).size).toBe(count)
  })

  it('preserves the split thumb mapping and rejects NO_LED and the Mini alias', () => {
    expect(ledIndexAt(mini, 0, 0)).toBe(0)
    expect(ledIndexAt(mini, 3, 4)).toBe(19)
    expect(ledIndexAt(mini, 7, 3)).toBe(39)
    expect(ledIndexAt(mini, 7, 4)).toBe(40)
    expect(ledIndexAt(mini, 7, 1)).toBeUndefined()
    expect(ledIndexAt(nano, 3, 3)).toBe(16)
    expect(ledIndexAt(nano, 7, 0)).toBe(33)
    expect(ledIndexAt(nano, 7, 2)).toBe(34)
    expect(ledIndexAt(nano, 7, 1)).toBeUndefined()
  })
})
