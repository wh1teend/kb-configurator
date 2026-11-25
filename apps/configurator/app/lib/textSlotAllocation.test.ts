import { describe, expect, it, vi } from 'vitest'
import { EditHistory } from './history'
import type { LayerSnapshot } from './layerOps'
import { openSession } from './protocol/session'
import { TextSlotOutOfSpaceError, TEXT_SLOT_KEYCODE_BASE as TS } from './protocol/textSlots'
import { createSimulatedDevice } from './sim/device'
import { allocateTextSlot, readTextSlotUsage, textSlotsInHistory, TextSlotsFull, writeTextSlotWithReclaim, type TextSlotLocation, type TextSlotUsage } from './textSlotAllocation'

const texts = new Map([[0, ''], [1, 'Shared'], [2, 'Unused old text'], [3, '']])
const usage = new Map<number, TextSlotLocation[]>([
  [0, [{ kind: 'key', layer: 1, row: 0, col: 0 }]],
  [1, [{ kind: 'encoder', layer: 0, encoder: 0, direction: 'cw' }, { kind: 'comboResult', index: 0 }]],
])

describe('allocateTextSlot', () => {
  it('reuses exact text even when its slot is shared', () => {
    expect(allocateTextSlot('Shared', 4, texts, usage)).toBe(1)
  })

  it('protects referenced empty slots and reclaims an unreferenced slot with leftover text', () => {
    expect(allocateTextSlot('New', 4, texts, usage)).toBe(2)
    expect(allocateTextSlot('New', 4, texts, new Map())).toBe(0)
  })

  it('reports all occupied locations when the device has no free slots', () => {
    const allUsed: TextSlotUsage = new Map(Array.from({ length: 32 }, (_, slot) => [slot, [{ kind: 'key', layer: 0, row: 0, col: slot }]]))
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

    const live: TextSlotUsage = new Map([[0, [{ kind: 'key', layer: 0, row: 0, col: 0 }]]])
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

describe('pooled Text Slots v2 storage', () => {
  it('allocates the reported final slot and reclaims only unbound, history-free text when the heap is full', async () => {
    const session = await openSession(createSimulatedDevice({
      variant: 'charybdis-3x6-ec11', expanded: true, textSlotHeapSize: 1024,
    }))
    try {
      const client = session.textSlots!
      const saved = new Map([[0, 'a'.repeat(256)], [1, 'h'.repeat(256)], [255, 'old '.repeat(128)]])
      for (const [slot, text] of saved) await client.write(slot, text)
      const info = await client.info()
      expect(info).toMatchObject({ slotCount: 256, maxLen: 1024, heapFree: 0 })

      const live: TextSlotUsage = new Map(Array.from({ length: 254 }, (_, index) => [
        index === 0 ? 0 : index + 1, [{ kind: 'key', layer: 0, row: 0, col: index }],
      ]))
      const pinned = new Set([1])
      const text = 'é'.repeat(200)
      const slot = allocateTextSlot(text, info.slotCount, saved, live, undefined, pinned)
      expect(slot).toBe(255)
      const write = vi.fn((index: number, value: string) => client.write(index, value))
      await writeTextSlotWithReclaim(slot, text, { texts: saved, pinned, readUsage: async () => live, write })

      expect(write.mock.calls).toEqual([[255, text], [255, ''], [255, text]])
      expect(await client.read(0)).toBe(saved.get(0))
      expect(await client.read(1)).toBe(saved.get(1))
      expect(await client.read(255)).toBe(text)
      expect((await client.info()).heapFree).toBe(112)
    } finally {
      await session.close()
    }
  })

  it('propagates heap exhaustion after one retry without clearing the live or pinned text', async () => {
    const saved = new Map([[0, 'assigned'], [1, 'historical'], [2, 'unused'], [3, '']])
    const readUsage = vi.fn(async (): Promise<TextSlotUsage> => new Map([[0, [{ kind: 'key', layer: 0, row: 0, col: 0 }]]]))
    const write = vi.fn(async (_: number, text: string) => {
      if (text) throw new TextSlotOutOfSpaceError()
    })
    await expect(writeTextSlotWithReclaim(0, 'new', { texts: saved, pinned: new Set([1]), readUsage, write }))
      .rejects.toBeInstanceOf(TextSlotOutOfSpaceError)
    expect(readUsage).toHaveBeenCalledOnce()
    expect(write.mock.calls).toEqual([[0, 'new'], [2, ''], [0, 'new']])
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
      [0, [{ kind: 'key', layer: 4, layerName: undefined, row: 0, col: 0 }]],
      [1, [
        { kind: 'encoder', layer: 4, layerName: undefined, encoder: 0, direction: 'ccw' },
        { kind: 'encoder', layer: 4, layerName: undefined, encoder: 0, direction: 'cw' },
        { kind: 'comboResult', index: 0 },
      ]],
      [2, [{ kind: 'comboTrigger', index: 0, trigger: 1 }]],
      [3, [{ kind: 'tapDance', index: 0, action: 'tap' }]],
      [4, [{ kind: 'tapDance', index: 0, action: 'hold' }]],
      [5, [{ kind: 'tapDance', index: 0, action: 'doubleTap' }]],
      [6, [{ kind: 'tapDance', index: 0, action: 'tapHold' }]],
      [7, [{ kind: 'pointer', mode: 9, direction: 'left' }]],
    ]))
  } finally {
    await session.close()
  }
})
