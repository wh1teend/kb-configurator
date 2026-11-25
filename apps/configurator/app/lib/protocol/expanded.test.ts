import { expect, it, vi } from 'vitest'
import { createSimulatedDevice } from '../sim/device'
import { openSession } from './session'
import { parseTextSlotEvent, TextSlotEventAssembler, TextSlotOutOfSpaceError, type TextSlotEventChunk } from './textSlots'

function packet(source: BufferSource): Uint8Array {
  return ArrayBuffer.isView(source) ? new Uint8Array(source.buffer, source.byteOffset, source.byteLength) : new Uint8Array(source)
}

it('probes expanded capacities and reads and writes the highest valid entries', async () => {
  const session = await openSession(createSimulatedDevice({ productId: 0x1834, expanded: true }))
  const { argos, via, layerMeta } = session
  try {
    expect(session.info.layerCount).toBe(32)
    expect(session.info.argos).toMatchObject({ rgbLayerCount: 32, tapDanceCount: 255 })
    expect(await via.getMacroCount()).toBe(128)
    expect(await via.getMacroBufferSize()).toBe(16384)
    await via.setKeycode(31, 0, 0, 0x7f3f)
    expect((await via.getLayer(31, 8, 6))[0]).toBe(0x7f3f)
    expect(await layerMeta!.info()).toEqual({ version: 3, maxLayers: 32, visibleCount: 32, nameMax: 24 })
    await layerMeta!.setName(31, 'é'.repeat(12))
    expect(await layerMeta!.getName(31)).toBe('é'.repeat(12))
    await expect(layerMeta!.setName(31, 'é'.repeat(13))).rejects.toThrow('UTF-8 byte length')
    const led = { r: 1, g: 2, b: 3, on: true, passthrough: false, custom: true }
    await argos!.setLed(31, 40, led)
    expect(await argos!.getLed(31, 40)).toEqual(led)
    await expect(argos!.getLed(32, 40)).rejects.toThrow('RGB layer')
    const tap = { onTap: 4, onHold: 5, onDoubleTap: 0, onTapHold: 0, tappingTerm: 250 }
    await argos!.setTapDance(254, tap)
    expect(await argos!.getTapDance(254)).toEqual(tap)
    await expect(argos!.getTapDance(255)).rejects.toThrow('Tap dance index')
  } finally {
    await session.close()
  }
})

it('round-trips slot 255, UTF-8 and offsets beyond a byte, and reassembles all 43 event packets', async () => {
  const device = createSimulatedDevice({ productId: 0x1834, expanded: true })
  const { textSlots, transport, close } = await openSession(device)
  const chunks: TextSlotEventChunk[] = []
  transport.onUnsolicited(data => {
    const parsed = parseTextSlotEvent(data)
    if (parsed) chunks.push(parsed)
  })
  try {
    const slots = textSlots!
    const info = await slots.info()
    expect(info).toMatchObject({ version: 2, slotCount: 256, maxLen: 1024 })
    const text = 'x'.repeat(23) + '🙂' + 'z'.repeat(997)
    const sent = vi.spyOn(device, 'sendReport')
    await slots.write(255, text)
    expect(sent.mock.calls).toHaveLength(43)
    const bytes = packet(sent.mock.calls[11]![1])
    expect(Array.from(bytes.slice(0, 8))).toEqual([0x07, 0, 0x72, 255, 8, 1, 0, 4])
    expect(await slots.read(255)).toBe(text)
    expect((await slots.info()).heapFree).toBe(info.heapFree! - 1024)
    device.pressTextSlot(255)
    expect(chunks).toHaveLength(43)
    const assembler = new TextSlotEventAssembler()
    const events = chunks.reverse().map(chunk => assembler.push(chunk, 0)).filter(Boolean)
    expect(events).toEqual([{ eventId: 0, slot: 255, text }])
    await slots.write(255, '')
    expect((await slots.info()).heapFree).toBe(info.heapSize)
  } finally {
    await close()
  }
})

it('compacts fragmented text and refuses atomic replacements without losing the current slot', async () => {
  const device = createSimulatedDevice({ productId: 0x1834, expanded: true, textSlotHeapSize: 1024 })
  const { textSlots: client, transport, close } = await openSession(device)
  const slots = client!
  try {
    await slots.write(0, 'A'.repeat(300))
    await slots.write(1, 'B'.repeat(300))
    await slots.write(2, 'C'.repeat(300))
    await slots.write(1, '')
    await slots.write(3, 'D'.repeat(400)) // 424 bytes free, but largest contiguous hole was 300.
    expect(await slots.read(0)).toBe('A'.repeat(300))
    expect(await slots.read(2)).toBe('C'.repeat(300))
    expect(await slots.read(3)).toBe('D'.repeat(400))
    expect((await slots.info()).heapFree).toBe(24)
    await expect(slots.write(3, 'E'.repeat(25))).rejects.toBeInstanceOf(TextSlotOutOfSpaceError)
    await expect(slots.write(254, 'F'.repeat(25))).rejects.toBeInstanceOf(TextSlotOutOfSpaceError)
    expect(transport.state).toBe('ready')
    expect(await slots.read(3)).toBe('D'.repeat(400))
  } finally {
    await close()
  }
})
