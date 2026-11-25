import { describe, expect, it, vi } from 'vitest'
import { REPORT_SIZE } from '../hid/types'
import { HidTransport } from '../hid/transport'
import { createSimulatedDevice } from '../sim/device'
import { ViaClient } from './via'

function matrixWith(rows: number, cols: number, positions: Array<[number, number]> = []): boolean[][] {
  const matrix = Array.from({ length: rows }, () => Array<boolean>(cols).fill(false))
  for (const [row, col] of positions) matrix[row]![col] = true
  return matrix
}

describe('VIA switch matrix', () => {
  it.each([[0x1834, 6], [0x1832, 5]] as const)('reports pressed bits and honors row offsets on PID %i', async (productId, cols) => {
    const device = createSimulatedDevice({ productId })
    await device.open()
    const transport = new HidTransport(device)
    const via = new ViaClient(transport)
    try {
      device.pressKey(0, 0, true)
      device.pressKey(4, 0, true)
      device.pressKey(4, cols - 1, true)
      device.pressKey(7, 2, true)
      expect(device.secureUnlocked).toBe(false)
      expect(await via.getMatrixState(8, cols)).toEqual(matrixWith(8, cols))

      device.setSecureUnlocked(true)
      expect(await via.getMatrixState(8, cols)).toEqual(matrixWith(8, cols, [[0, 0], [4, 0], [4, cols - 1], [7, 2]]))
      const raw = await transport.request([0x02, 0x03, 4, 0xff, 0xff, 0xff, 0xff, 0xa5], { headerLength: 3 })
      expect(raw.kind).toBe('ok')
      expect(Array.from(new Uint8Array(raw.data.buffer, raw.data.byteOffset, 8)))
        .toEqual([0x02, 0x03, 4, 1 | (1 << (cols - 1)), 0, 0, 4, 0xa5])
      device.pressKey(4, 0, false)
      expect(await via.getMatrixState(8, cols)).toEqual(matrixWith(8, cols, [[0, 0], [4, cols - 1], [7, 2]]))
      device.setSecureUnlocked(false)
      expect(await via.getMatrixState(8, cols)).toEqual(matrixWith(8, cols))
    } finally {
      await transport.close()
    }
  })

  it('pages matrices wider than the EC11 boards and decodes big-endian row bytes', async () => {
    const device = createSimulatedDevice({ productId: 0x1834 })
    await device.open()
    const transport = new HidTransport(device)
    const offsets: number[] = []
    // Neither EC11 matrix needs multiple reports. Supply two firmware-format replies from a wider board.
    vi.spyOn(device, 'sendReport').mockImplementation(async (id, source) => {
      const data = source as Uint8Array
      expect(id).toBe(0)
      expect(data.length).toBe(REPORT_SIZE)
      expect(Array.from(data.subarray(0, 2))).toEqual([0x02, 0x03])
      const report = new Uint8Array(REPORT_SIZE)
      report.set(data)
      const offset = data[2]!
      offsets.push(offset)
      if (offset === 0) {
        report.set([0x01, 0x02, 0x04, 0x08], 3)
        report.set([0, 0, 0x80, 0], 27)
      } else if (offset === 7) {
        report.set([0, 0, 0, 0x01], 3)
      }
      device.emitUnsolicited(report)
    })
    try {
      const matrix = await new ViaClient(transport).getMatrixState(8, 25)
      expect(offsets).toEqual([0, 7])
      expect(matrix).toEqual(matrixWith(8, 25, [[0, 24], [0, 17], [0, 10], [0, 3], [6, 15], [7, 0]]))
    } finally {
      await transport.close()
    }
  })
})
