import { expect, it, vi } from 'vitest'
import { keycodeDragType, readDraggedKeycode } from './keycodeDrag'

it.each([
  ['', undefined], ['-1', undefined], ['0x4', undefined], ['1.5', undefined], ['65536', undefined],
  ['0', 0], ['65535', 0xffff],
] as const)('reads keycode drag data %j as %j', (raw, expected) => {
  const getData = vi.fn(() => raw)
  expect(readDraggedKeycode({ getData })).toBe(expected)
  expect(getData).toHaveBeenCalledWith(keycodeDragType)
})
