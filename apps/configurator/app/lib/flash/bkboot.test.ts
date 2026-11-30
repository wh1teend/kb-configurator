import { expect, it, vi } from 'vitest'
import { HidTransport } from '../hid/transport'
import { openSession } from '../protocol/session'
import { createSimulatedBkboot } from '../sim/bkboot'
import { createSimulatedDevice } from '../sim/device'
import { BkbootClient, parseBkfw, type BkbootProgress } from './bkboot'

const board = 'bastardkb/charybdis/3x6/splinktegrated_rev1:ec11'

it('discovers VIA capability, uploads over 64-byte HID, then reconnects the same simulated keyboard', async () => {
  const keyboard = createSimulatedDevice({ productId: 0x1832, bkboot: true })
  const updater = keyboard.updater!
  const session = await openSession(keyboard)
  expect(session.info.bkboot).toBe(true)
  await session.via.rebootToBootloader()
  await session.close()
  await expect(keyboard.open()).rejects.toThrow('updater mode')

  const send = vi.spyOn(updater.device, 'sendReport')
  const client = await BkbootClient.open(updater.device)
  try {
    expect(await client.info()).toMatchObject({ protocol: 1, installedVersion: 1, minVersion: 1, maxImageSize: 196608 })
    const firmware = parseBkfw(await updater.makePackage())
    const progress: BkbootProgress[] = []
    await client.install(firmware, value => progress.push(value))
    const reports = send.mock.calls.map(([id, packet]) => {
      expect(id).toBe(0)
      expect(packet.byteLength).toBe(64)
      return packet as Uint8Array
    })
    const begin = reports.filter(report => report[0] === 2)
    expect(begin.map(report => [report[2], report[6]])).toEqual([[0, 57], [57, 57], [114, 57], [171, 5]])
    const data = reports.filter(report => report[0] === 3)
    expect(data).toHaveLength(Math.ceil(firmware.imageSize / 57))
    expect(data.at(-1)?.[6]).toBe(firmware.imageSize % 57)
    expect(progress[0]).toEqual({ phase: 'upload', completed: 0, total: 4096 })
    expect(progress.slice(-2)).toEqual([{ phase: 'upload', completed: 4096, total: 4096 }, { phase: 'verify' }])
    expect(await client.info()).toMatchObject({ boardId: firmware.boardId, installedVersion: 2, minVersion: 2 })
    await client.reboot()
  } finally {
    await client.close()
  }
  const reconnected = await openSession(keyboard)
  expect(reconnected.info.bkboot).toBe(true)
  await reconnected.close()
})

it('does not recognize a legacy VIA keyboard as bkboot-capable', async () => {
  const session = await openSession(createSimulatedDevice({ productId: 0x1832 }))
  expect(session.info.bkboot).toBe(false)
  await session.close()
})

it('checks board, half, rollback and digest before BEGIN; the updater rejects a forged signature', async () => {
  const updater = createSimulatedBkboot(board, 'left')
  const firmware = parseBkfw(await updater.makePackage(2))
  const wrongBoard = parseBkfw(await createSimulatedBkboot('different-board').makePackage(2))
  const wrongHalf = parseBkfw(await updater.makePackage(2, 'right'))
  const corrupt = firmware.image.buffer.slice(0)
  new Uint8Array(corrupt)[176] = 1
  updater.enter()
  const send = vi.spyOn(updater.device, 'sendReport')
  const client = await BkbootClient.open(updater.device)
  try {
    await client.install(firmware)
    send.mockClear()
    await expect(client.install(wrongBoard)).rejects.toMatchObject({ reason: 'board', device: board })
    await expect(client.install(wrongHalf)).rejects.toMatchObject({ reason: 'half' })
    await expect(client.install(parseBkfw(await updater.makePackage(1)))).rejects.toMatchObject({ reason: 'rollback' })
    await expect(client.install(parseBkfw(corrupt))).rejects.toMatchObject({ reason: 'digest' })
    expect(send.mock.calls.every(([, bytes]) => (bytes as Uint8Array)[0] === 1)).toBe(true)
    const forged = await createSimulatedBkboot(board, 'left').makePackage(3)
    await expect(client.install(parseBkfw(forged))).rejects.toMatchObject({ reason: 'rejected', status: 5 })
    expect(await client.info()).toMatchObject({ installedVersion: 2, minVersion: 2 })
    await client.install(parseBkfw(await updater.makePackage(3, 'left')))
    expect(await client.info()).toMatchObject({ installedVersion: 3, minVersion: 3 })
  } finally {
    await client.close()
  }
})

it('rejects out-of-order chunks and cannot commit a truncated transfer', async () => {
  const updater = createSimulatedBkboot(board)
  updater.enter()
  await updater.device.open()
  const transport = new HidTransport(updater.device, 1000, 64)
  try {
    const outOfOrder = await transport.request([2, 10, 57, 0, 0, 0, 1, 0], { headerLength: 2 })
    expect(outOfOrder.data.getUint8(2)).toBe(3)
    const chunk = await transport.request([2, 11, 0, 0, 0, 0, 1, 0x42], { headerLength: 2 })
    expect(chunk.data.getUint8(2)).toBe(0)
    const finish = await transport.request([4, 12], { headerLength: 2 })
    expect(finish.data.getUint8(2)).toBe(3)
    const info = await transport.request([1, 13, 0], { headerLength: 2 })
    expect(info.data.getUint32(6, true)).toBe(1)
  } finally {
    await transport.close()
  }
})

it('requires a canonical manifest and exact file length', async () => {
  const buffer = await createSimulatedBkboot(board).makePackage(0x01020304)
  expect(parseBkfw(buffer)).toMatchObject({ boardId: board, version: 0x01020304, half: 'any', imageSize: 4096 })
  expect(() => parseBkfw(buffer.slice(0, -1))).toThrow('size')
  const invalidBytes = [[0, 0], [4, 2], [5, 3], [6, 61], [7, 1], [17, 1], [52, 0x80], [51 + board.length, 10], [111, 1]] as const
  for (const [offset, value] of invalidBytes) {
    const invalid = buffer.slice(0)
    new Uint8Array(invalid)[offset] = value
    expect(() => parseBkfw(invalid)).toThrow('format')
  }
})
