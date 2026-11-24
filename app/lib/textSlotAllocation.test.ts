import { describe, expect, it } from 'vitest'
import { openSession } from './protocol/session'
import { TEXT_SLOT_KEYCODE_BASE as TS } from './protocol/textSlots'
import { createSimulatedDevice } from './sim/device'
import { allocateTextSlot, readTextSlotUsage, TextSlotsFull, type TextSlotUsage } from './textSlotAllocation'

const texts = new Map([[0, ''], [1, 'Shared'], [2, 'Unused old text'], [3, '']])
const usage: TextSlotUsage = new Map([[0, ['Inactive layer key']], [1, ['Encoder CW', 'Combo result']]])

describe('allocateTextSlot', () => {
  it('reuses exact text even when its slot is shared', () => {
    expect(allocateTextSlot('Shared', 4, texts, usage)).toBe(1)
  })

  it('protects referenced empty slots and reclaims an unreferenced slot with leftover text', () => {
    expect(allocateTextSlot('New', 4, texts, usage)).toBe(2)
    expect(allocateTextSlot('New', 4, texts, new Map())).toBe(0)
  })

  it('reports all occupied locations when the device has no free slots', () => {
    const allUsed = new Map(Array.from({ length: 32 }, (_, slot) => [slot, [`Layer 0, key 0,${slot}`]]))
    expect(() => allocateTextSlot('New', 32, texts, allUsed)).toThrow('All 32 text slots are in use')
    try {
      allocateTextSlot('New', 32, texts, allUsed)
    } catch (error) {
      expect(error).toBeInstanceOf(TextSlotsFull)
      expect(error).toHaveProperty('usage', allUsed)
    }
    expect(allocateTextSlot('Shared', 32, texts, allUsed)).toBe(1)
  })

  it('splits to an exclusive slot instead of modifying or joining a shared slot', () => {
    expect(allocateTextSlot('Shared', 4, texts, usage, 1)).toBe(2)
    expect(allocateTextSlot('', 4, texts, usage, 1)).toBe(3)
    expect(() => allocateTextSlot('Shared', 2, texts, usage, 1)).toThrow(TextSlotsFull)
  })
})

it('finds TS references from hidden matrix positions, encoder slots, combos, key actions and pointer modes', async () => {
  const session = await openSession(createSimulatedDevice({ variant: 'charybdis-3x6-ec11' }))
  try {
    const { via, info } = session
    await via.setKeycode(4, 0, 0, TS)
    await via.setEncoder(4, 0, false, TS + 1)
    await via.setEncoder(4, 0, true, TS + 1)
    await session.argos!.setCombo(0, { result: TS + 1, keys: [TS + 2, 0x04] })
    await session.argos!.setTapDance(0, { onTap: TS + 3, onHold: TS + 4, onDoubleTap: TS + 5, onTapHold: TS + 6, tappingTerm: 100 })
    await session.pointer!.setCustomMode(9, { left: TS + 7, right: 0, up: 0, down: 0 })
    const references = await readTextSlotUsage(session, info.matrix!, null, ['Base'], () => true)
    expect(references).toEqual(new Map([
      [0, ['Layer 4 (hidden), key 0,0']],
      [1, ['Layer 4 (hidden), encoder 0 CCW', 'Layer 4 (hidden), encoder 0 CW', 'Combo 0, result']],
      [2, ['Combo 0, trigger 1']],
      [3, ['Tap Dance 0, tap']],
      [4, ['Tap Dance 0, hold']],
      [5, ['Tap Dance 0, double tap']],
      [6, ['Tap Dance 0, tap and hold']],
      [7, ['Pointer mode 9, left']],
    ]))
  } finally {
    await session.close()
  }
})
