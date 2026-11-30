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

describe('split clone status', () => {
  it('reads the sender report fields at their firmware offsets', async () => {
    // Report page 0 from modules/wh1teend/split_clone/split_clone.h: phase send, running, own v10, peer v9, 2048 of 95392 bytes.
    const report = [4, 0, 0, 0, 4, 1, 10, 0, 0, 0, 9, 0, 0, 0, 0, 8, 0, 0, 0xa0, 0x74, 0x01, 0]
    const { via, request } = client(bytes => ok([...bytes.slice(0, 3), ...report]))
    expect(await via.getSplitCloneStatus()).toEqual({ phase: 'send', result: 'running', ownVersion: 10, peerVersion: 9, sent: 2048, total: 95392 })
    expect(Array.from(request.mock.calls[0]![0])).toEqual([0x08, 0x00, 0x81, 0x00])
  })

  it('treats firmware without split clone as no status', async () => {
    expect(await client(bytes => ({ ...ok(bytes), kind: 'unsupported' })).via.getSplitCloneStatus()).toBeNull()
  })
})
