import { expect, it } from 'vitest'
import { FLASH_BASE, FLASH_END, parseUf2 } from './uf2'

function fixture(addresses: number[]) {
  const bytes = new Uint8Array(512 * addresses.length)
  const view = new DataView(bytes.buffer)
  addresses.forEach((address, block) => {
    const offset = block * 512
    for (const [idx, word] of [0x0a324655, 0x9e5d5157, 0x2000, address, 256, block, addresses.length, 0xe48bff56].entries()) {
      view.setUint32(offset + idx * 4, word, true)
    }
    bytes.fill(block + 1, offset + 32, offset + 288)
    view.setUint32(offset + 508, 0x0ab16f30, true)
  })
  return view
}

it('sorts pages and joins neighboring addresses without filling gaps', () => {
  const { spans, pageCount } = parseUf2(fixture([FLASH_BASE + 256, FLASH_BASE, FLASH_END - 256]).buffer as ArrayBuffer)
  expect(pageCount).toBe(3)
  expect(spans).toEqual([
    { address: FLASH_BASE, data: new Uint8Array(512).fill(2).fill(1, 256) },
    { address: FLASH_END - 256, data: new Uint8Array(256).fill(3) },
  ])
})

it('rejects empty or partial files', () => {
  for (const size of [0, 513]) expect(() => parseUf2(new ArrayBuffer(size))).toThrow(/size/i)
})

it.each([
  [0, 0, 'magic'], [4, 0, 'magic'], [508, 0, 'magic'],
  [8, 0, 'family'], [28, 0xe48bff59, 'family'], [8, 0x2001, 'flags'],
  [16, 512, 'payload'], [20, 1, 'blocks'], [24, 3, 'blocks'],
  [12, 0x20000000, 'address'], [12, FLASH_END, 'address'],
  [12, FLASH_BASE + 1, 'address'], [12, FLASH_BASE + 256, 'address'],
])('rejects invalid UF2 word at byte %d (%s)', (position, value, reason) => {
  const data = fixture([FLASH_BASE, FLASH_BASE + 256])
  data.setUint32(position, value, true)
  expect(() => parseUf2(data.buffer as ArrayBuffer)).toThrow(expect.objectContaining({ reason }))
})
