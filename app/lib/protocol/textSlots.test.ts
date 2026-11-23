import { describe, expect, it, vi } from 'vitest'
import { createSimulatedDevice } from '../sim/device'
import { decodeKeycode, parseKeycode } from '../keycodes'
import { openSession } from './session'
import { parseTextSlotEvent, TextSlotEventAssembler, type TextSlotEvent } from './textSlots'

function reportBytes(source: BufferSource): Uint8Array {
  return ArrayBuffer.isView(source)
    ? new Uint8Array(source.buffer, source.byteOffset, source.byteLength)
    : new Uint8Array(source)
}

const longText = `${'x'.repeat(25)}🙂${'z'.repeat(97)}` // 126 bytes; emoji crosses the first packet boundary.

describe('VIA Text Slots', () => {
  it('reads, writes and clears UTF-8 across report boundaries and rejects oversized text before sending', async () => {
    const device = createSimulatedDevice({ productId: 0x1834 })
    const session = await openSession(device)
    const slots = session.textSlots!
    try {
      expect(await slots.info()).toEqual({ version: 1, slotCount: 32, maxLen: 126 })
      const send = vi.spyOn(device, 'sendReport')
      await expect(slots.write(0, longText + 'é')).rejects.toThrow('128')
      expect(send).not.toHaveBeenCalled()
      await slots.write(31, longText)
      const packets = send.mock.calls.map(([, bytes]) => reportBytes(bytes))
      expect(packets.map(data => Array.from(data.slice(0, 6)))).toEqual(
        [0, 26, 52, 78, 104].map(offset => [0x07, 0, 0x72, 31, offset, 126]),
      )
      expect(packets[0]?.[31]).toBe(0xf0)
      expect(Array.from(packets[1]!.slice(6, 9))).toEqual([0x9f, 0x99, 0x82])
      send.mockClear()
      expect(await slots.read(31)).toBe(longText)
      expect(send.mock.calls.map(([, bytes]) => Array.from(reportBytes(bytes).slice(0, 5)))).toEqual(
        [0, 26, 52, 78, 104].map(offset => [0x08, 0, 0x71, 31, offset]),
      )
      await slots.write(31, '')
      expect(Array.from(reportBytes(send.mock.calls.at(-1)![1]).slice(0, 6))).toEqual([0x07, 0, 0x72, 31, 0, 0])
      expect(await slots.read(31)).toBe('')
    } finally {
      await session.close()
    }
  })

  it('commits only complete, in-order writes without exposing a partial result', async () => {
    const session = await openSession(createSimulatedDevice({ productId: 0x1834 }))
    const slots = session.textSlots!
    const request = (bytes: number[]) => session.transport.request(bytes, { headerLength: 5 })
    try {
      await slots.write(1, 'old')
      const first = Array(26).fill(0x41)
      expect((await request([0x07, 0, 0x72, 1, 0, 27, ...first])).kind).toBe('ok')
      expect(await slots.read(1)).toBe('old')
      for (const packet of [
        [0x07, 0, 0x72, 1, 27, 27], // out of order
        [0x07, 0, 0x72, 2, 26, 27], // wrong staged slot
        [0x07, 0, 0x72, 1, 26, 28], // wrong staged length
        [0x07, 0, 0x72, 32, 0, 1], // invalid slot
        [0x07, 0, 0x72, 1, 0, 127], // invalid length
        [0x08, 0, 0x71, 1, 4], // past readable length
        [0x08, 0, 0x72, 1, 0], // wrong VIA operation
      ]) {
        const reply = await request(packet)
        expect(reply.kind).toBe('unsupported')
        expect(Array.from(new Uint8Array(reply.data.buffer)).slice(0, packet.length)).toEqual([0xff, ...packet.slice(1)])
      }
      expect((await request([0x07, 0, 0x72, 1, 26, 27, 0x42])).kind).toBe('ok')
      expect(await slots.read(1)).toBe('A'.repeat(26) + 'B')
      const atEnd = await request([0x08, 0, 0x71, 1, 27, 0, 0xff])
      expect(atEnd.kind).toBe('ok')
      expect(atEnd.data.getUint8(6)).toBe(0)
      await Promise.all([slots.write(1, longText), slots.write(2, longText)])
      expect(await slots.read(1)).toBe(longText)
      expect(await slots.read(2)).toBe(longText)
    } finally {
      await session.close()
    }
  })

  it('leaves the session ready when INFO is unhandled', async () => {
    const session = await openSession(createSimulatedDevice({ productId: 0x1834, textSlots: false }))
    try {
      expect(session.textSlots).toBeNull()
      expect(await session.via.getProtocolVersion()).toBe(13)
    } finally {
      await session.close()
    }
  })

  it('adds stable names for the reserved user keycodes', () => {
    expect(parseKeycode('TS_0')).toBe(0x7e40)
    expect(parseKeycode('TS_31')).toBe(0x7e5f)
    expect(decodeKeycode(0x7e55)).toMatchObject({ text: 'TS_21' })
  })
})

describe('Text Slots events', () => {
  it('routes events away from active VIA replies and emits only once on key-down', async () => {
    const device = createSimulatedDevice({ productId: 0x1834 })
    const { textSlots, via, transport, close } = await openSession(device)
    const assembler = new TextSlotEventAssembler()
    const events: TextSlotEvent[] = []
    transport.onUnsolicited(report => {
      const chunk = parseTextSlotEvent(report)
      const event = chunk && assembler.push(chunk)
      if (event) events.push(event)
    })
    try {
      await textSlots!.write(3, longText)
      await via.setKeycode(0, 0, 0, 0x7e43)
      device.delayNextReply(10)
      const request = via.getLayerCount()
      await Promise.resolve()
      device.pressTextSlot(4) // empty, emits nothing
      device.pressKey(0, 0, true)
      device.pressKey(0, 0, true)
      device.pressKey(0, 0, false)
      device.pressTextSlot(3)
      expect(await request).toBe(8)
      expect(events).toEqual([0, 1].map(eventId => ({ eventId, slot: 3, text: longText })))
    } finally {
      await close()
    }
  })

  it('reassembles interleaved and out-of-order events and expires an incomplete one', () => {
    const assembler = new TextSlotEventAssembler()
    const text = 'x'.repeat(25) + '🙂'
    const data = new TextEncoder().encode(text)
    function packet(id: number, offset: number) {
      const buffer = new Uint8Array(36)
      const report = buffer.subarray(2, 34)
      report.set([0xa7, 0x54, id, 3, data.length, offset])
      report.set(data.subarray(offset, offset + 26), 6)
      return report
    }
    const push = (id: number, offset: number, time: number) =>
      assembler.push(parseTextSlotEvent(packet(id, offset))!, time)
    expect(push(1, 26, 100)).toBeNull()
    expect(push(2, 0, 200)).toBeNull()
    expect(push(1, 0, 250)).toEqual({ eventId: 1, slot: 3, text })
    expect(push(2, 26, 350)).toEqual({ eventId: 2, slot: 3, text })
    expect(push(3, 0, 400)).toBeNull()
    expect(push(3, 26, 900)).toBeNull()
    expect(parseTextSlotEvent(packet(4, 1))).toBeNull()
    expect(parseTextSlotEvent(new Uint8Array(32))).toBeNull()
  })
})
