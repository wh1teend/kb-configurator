import { describe, expect, it, vi } from 'vitest'
import type { HidReply, HidTransport } from '../hid/transport'
import { ViaClient } from './via'

function client(reply: (bytes: number[]) => HidReply) {
  const request = vi.fn(async (bytes: ArrayLike<number>) => reply(Array.from(bytes)))
  return { via: new ViaClient({ request } as unknown as HidTransport), request }
}

const ok = (bytes: number[]): HidReply => ({ kind: 'ok', data: new DataView(Uint8Array.from({ length: 32 }, (_, i) => bytes[i] ?? 0).buffer) })

describe('ROM bootloader entry', () => {
  it('accepts only the ROM BOOTSEL capability', async () => {
    expect(await client(bytes => ok([...bytes, 0x52, 0x4f, 0x4d, 1])).via.supportsBootsel()).toBe(true)
    // A bkboot build answers the same value with its own capability; it must not be treated as ROM BOOTSEL.
    expect(await client(bytes => ok([...bytes, 0x42, 0x4b, 0x42, 1])).via.supportsBootsel()).toBe(false)
    // Stock firmware replies unhandled.
    expect(await client(bytes => ({ ...ok(bytes), kind: 'unsupported' })).via.supportsBootsel()).toBe(false)
  })

  it('sends the confirmed reboot request', async () => {
    const { via, request } = client(ok)
    await via.rebootToBootloader()
    expect(Array.from(request.mock.calls[0]![0])).toEqual([0x07, 0x00, 0x80, 0x01])
  })
})
