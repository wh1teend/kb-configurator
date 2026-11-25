import type { HidTransport } from '../hid/transport'

/** Require an unsigned integer representable in the indicated field. */
export function uint(value: number, max: number, name: string): number {
  if (!Number.isInteger(value) || value < 0 || value > max) throw new RangeError(`${name} must be an integer from 0 to ${max}`)
  return value
}

/** Encode an unsigned 16-bit field for a HID packet. */
export function word(value: number, littleEndian = false): [number, number] {
  uint(value, 0xffff, '16-bit value')
  const hi = value >>> 8
  const lo = value & 0xff
  return littleEndian ? [lo, hi] : [hi, lo]
}

/** The firmware returned VIA's unhandled marker for a particular request. */
export class HidUnsupportedError extends Error {
  constructor(readonly command: readonly number[]) {
    super(`Keyboard does not support command ${command.map(byte => byte.toString(16).padStart(2, '0')).join(' ')}`)
    this.name = 'HidUnsupportedError'
  }
}

/** Decode successful replies; surface an unhandled reply as a distinct client error. */
export async function exchange(transport: HidTransport, headerLength: number, bytes: number[]): Promise<DataView> {
  const reply = await transport.request(bytes, { headerLength })
  if (reply.kind === 'unsupported') throw new HidUnsupportedError(bytes.slice(0, headerLength))
  return reply.data
}
