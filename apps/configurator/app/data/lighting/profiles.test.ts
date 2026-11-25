import { describe, expect, it } from 'vitest'
import { KEYBOARD_VARIANTS, definitionForVariant, parseLayout } from '~/lib/keyboards'
import { openSession } from '~/lib/protocol/session'
import { createSimulatedDevice } from '~/lib/sim/device'
import { ledIndexAt, rgbEffects } from './profiles'

const keyLedCounts: Record<string, number> = {
  'charybdis-3x5': 35,
  'charybdis-3x5-ec11': 35,
  'charybdis-3x5-left': 34,
  'charybdis-3x6': 40,
  'charybdis-3x6-ec11': 40,
  'charybdis-3x6-left': 40,
  'charybdis-4x6': 55,
  'charybdis-4x6-left': 54,
  'dilemma-3x5-2': 0,
  'dilemma-3x5-3': 36,
  'dilemma-3x5-3-procyon': 36,
  'dilemma-3x5-3-trackball': 36,
  'dilemma-4x6-4': 54,
  'dilemma-4x6-4-procyon': 56,
}

describe('keyboard lighting profiles', () => {
  it('uses the compiled-in RGB effect IDs', () => {
    expect(rgbEffects).toHaveLength(45)
    expect(rgbEffects[0]).toBe('Off')
    expect(rgbEffects.slice(28, 33)).toEqual(['Pixel Rain', 'Pixel Flow', 'Pixel Fractal', 'Typing Heatmap', 'Digital Rain'])
    expect(rgbEffects[44]).toBe('Solid Multisplash')
  })

  it.each(KEYBOARD_VARIANTS)('maps $id keys to unique addresses within the connected stride', async (variant) => {
    const session = await openSession(createSimulatedDevice({ variant: variant.id }))
    try {
      const stride = session.info.profile?.ledCount
      if (stride === undefined) throw new Error(`No simulated LED stride for ${variant.id}`)
      const indexes = parseLayout(definitionForVariant(variant.id)).keys
        .map(key => ledIndexAt(session.info.productId, stride, key.row, key.col))
        .filter(index => index !== undefined)
      const count = keyLedCounts[variant.id]
      expect(indexes).toHaveLength(count!)
      expect(new Set(indexes).size).toBe(count)
      expect(indexes.every(index => index >= 0 && index < stride)).toBe(true)
    } finally {
      await session.close()
    }
  })

  it('keeps split-thumb indexes and rejects next-layer aliases', () => {
    expect(ledIndexAt(0x1834, 41, 0, 0)).toBe(0)
    expect(ledIndexAt(0x1834, 41, 3, 4)).toBe(19)
    expect(ledIndexAt(0x1834, 41, 7, 1)).toBeUndefined()
    expect(ledIndexAt(0x1832, 36, 7, 0)).toBe(33)
    expect(ledIndexAt(0x1832, 36, 7, 1)).toBeUndefined()
    expect(ledIndexAt(0x1833, 56, 9, 2)).toBe(55)
    expect(ledIndexAt(0x1836, 72, 7, 1)).toBe(71)
    expect(ledIndexAt(0x1837, 102, 9, 2)).toBeUndefined()
    expect(ledIndexAt(0x1837, 102, 9, 4)).toBeUndefined()
    expect(ledIndexAt(0x1837, 104, 9, 2)).toBe(102)
    expect(ledIndexAt(0x1837, 104, 9, 4)).toBe(103)
  })
})
