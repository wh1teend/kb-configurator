import { describe, expect, it } from 'vitest'
import { EditHistory } from './history'
import type { LayerSnapshot } from './layerOps'
import { openSession } from './protocol/session'
import { TEXT_SLOT_KEYCODE_BASE as TS } from './protocol/textSlots'
import { createSimulatedDevice } from './sim/device'
import { allocateTextSlot, readTextSlotUsage, textSlotsInHistory, TextSlotsFull, type TextSlotUsage } from './textSlotAllocation'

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

describe('text slots reserved by keymap history', () => {
  it('preserves an undone assignment while another key is being assigned', async () => {
    const history = new EditHistory<{ before: number; after: number }>()
    const saved = new Map([[0, 'Text A']])
    let x = TS
    history.record({ before: 4, after: x })
    await history.replay('undo', async entry => { x = entry.before })
    expect(x).toBe(4)

    // Text is stored before the new keycode succeeds and discards the redo branch.
    const slot = allocateTextSlot('Text B', 2, saved, new Map(), undefined, textSlotsInHistory(history.reachableSteps()))
    saved.set(slot, 'Text B')
    expect(slot).toBe(1)
    await history.replay('redo', async entry => { x = entry.after })
    expect(saved.get(x - TS)).toBe('Text A')
  })

  it('undoing a deletion restores the original text after another assignment and its undo', async () => {
    const history = new EditHistory<{ key: 'X' | 'Y'; before: number; after: number }>()
    const saved = new Map([[0, 'Text A']])
    const keys = { X: 0, Y: 5 }
    history.record({ key: 'X', before: TS, after: keys.X })

    const slot = allocateTextSlot('Text B', 2, saved, new Map(), undefined, textSlotsInHistory(history.reachableSteps()))
    saved.set(slot, 'Text B')
    history.record({ key: 'Y', before: keys.Y, after: TS + slot })
    keys.Y = TS + slot

    await history.replay('undo', async entry => { keys[entry.key] = entry.before })
    expect(keys.Y).toBe(5)
    await history.replay('undo', async entry => { keys[entry.key] = entry.before })
    expect(saved.get(keys.X - TS)).toBe('Text A')
  })

  it('counts both matrix and encoder sides of a batch and releases only history-only pins on clear', async () => {
    const history = new EditHistory<{ before: LayerSnapshot; after: LayerSnapshot }>()
    history.record({
      before: { keys: Uint16Array.of(TS), encoders: new Map([[0, { ccw: TS + 1, cw: TS + 2 }]]) },
      after: { keys: Uint16Array.of(TS + 3), encoders: new Map([[0, { ccw: TS + 4, cw: TS + 5 }]]) },
    })
    await history.replay('undo', async () => {})
    const reserved = textSlotsInHistory(history.reachableSteps())
    expect(reserved).toEqual(new Set([0, 1, 2, 3, 4, 5]))

    const live = new Map([[0, ['Live key']]])
    const saved = new Map([[0, 'Text A'], [1, 'Text B']])
    expect(allocateTextSlot('Text B', 2, saved, live, undefined, reserved)).toBe(1)
    expect(() => allocateTextSlot('Text C', 2, saved, live, undefined, reserved))
      .toThrow(expect.objectContaining({ heldByHistory: true, usage: live }))
    expect(() => allocateTextSlot('Text C', 1, saved, live, undefined, reserved))
      .toThrow(expect.objectContaining({ heldByHistory: false }))

    history.clear()
    expect(allocateTextSlot('Text C', 2, saved, live, undefined, textSlotsInHistory(history.reachableSteps()))).toBe(1)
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
