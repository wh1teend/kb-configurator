const BLOCK_BYTES = 512
const MAGIC_START0 = 0x0a324655
const MAGIC_START1 = 0x9e5d5157
const MAGIC_END = 0x0ab16f30
const FAMILY_ID_PRESENT = 0x2000
const RP2040_FAMILY = 0xe48bff56

/** RP2040 XIP flash address window and erase/program units. */
export const FLASH_BASE = 0x10000000
export const FLASH_END = 0x11000000
export const FLASH_PAGE_BYTES = 256
export const FLASH_SECTOR_BYTES = 4096
export const MAX_UF2_BYTES = (FLASH_END - FLASH_BASE) / FLASH_PAGE_BYTES * BLOCK_BYTES

/** Consecutive flash pages, in address order. Gaps are not filled in. */
export interface FirmwareSpan {
  readonly address: number
  readonly data: Uint8Array<ArrayBuffer>
}

/** An RP2040 UF2 validated before any USB operation. */
export interface Uf2Firmware {
  readonly spans: readonly FirmwareSpan[]
  readonly pageCount: number
}

/** Unsupported or corrupt UF2 input; exposed as a localized message key. */
export class Uf2Error extends Error {
  constructor(readonly reason: 'size' | 'magic' | 'family' | 'flags' | 'payload' | 'address' | 'blocks') {
    super({
      size: 'UF2 size must be a nonzero multiple of 512 bytes within the RP2040 flash window.',
      magic: 'Invalid UF2 block signature.',
      family: 'Only RP2040 UF2 files with the RP2040 family ID (0xe48bff56) are accepted.',
      flags: 'This UF2 has unsupported flags or contains non-flash data.',
      payload: 'Expected a 256-byte flash page in each UF2 block.',
      address: 'UF2 contains an unaligned, repeated or out-of-range flash address.',
      blocks: 'UF2 block count or numbering is inconsistent.',
    }[reason])
  }
}

/** Parse complete, raw RP2040 flash blocks; reject files for other families and ambiguous writes. */
export function parseUf2(buffer: ArrayBuffer): Uf2Firmware {
  if (!buffer.byteLength || buffer.byteLength > MAX_UF2_BYTES || buffer.byteLength % BLOCK_BYTES) throw new Uf2Error('size')
  const view = new DataView(buffer)
  const count = buffer.byteLength / BLOCK_BYTES
  const indices = new Uint8Array(count)
  const blocks = new Map<number, number>()
  for (let offset = 0; offset < buffer.byteLength; offset += BLOCK_BYTES) {
    if (view.getUint32(offset, true) !== MAGIC_START0 || view.getUint32(offset + 4, true) !== MAGIC_START1 ||
      view.getUint32(offset + 508, true) !== MAGIC_END) throw new Uf2Error('magic')
    const flags = view.getUint32(offset + 8, true)
    if (!(flags & FAMILY_ID_PRESENT) || view.getUint32(offset + 28, true) !== RP2040_FAMILY) throw new Uf2Error('family')
    if (flags !== FAMILY_ID_PRESENT) throw new Uf2Error('flags')
    if (view.getUint32(offset + 16, true) !== FLASH_PAGE_BYTES) throw new Uf2Error('payload')
    const index = view.getUint32(offset + 20, true)
    if (view.getUint32(offset + 24, true) !== count || index >= count || indices[index]) throw new Uf2Error('blocks')
    indices[index] = 1
    const address = view.getUint32(offset + 12, true)
    if (address < FLASH_BASE || address + FLASH_PAGE_BYTES > FLASH_END || address % FLASH_PAGE_BYTES || blocks.has(address)) {
      throw new Uf2Error('address')
    }
    blocks.set(address, offset + 32)
  }

  const addresses = [...blocks.keys()].sort((a, b) => a - b)
  const spans: FirmwareSpan[] = []
  for (let start = 0; start < count;) {
    const address = addresses[start]!
    let end = start + 1
    while (end < count && addresses[end] === address + (end - start) * FLASH_PAGE_BYTES) end++
    const data = new Uint8Array((end - start) * FLASH_PAGE_BYTES)
    for (let i = start; i < end; i++) data.set(new Uint8Array(buffer, blocks.get(addresses[i]!)!, FLASH_PAGE_BYTES), (i - start) * FLASH_PAGE_BYTES)
    spans.push({ address, data })
    start = end
  }
  return { spans, pageCount: count }
}
