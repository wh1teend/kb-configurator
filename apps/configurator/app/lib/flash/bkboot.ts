import { HidTimeoutError, HidTransport } from '../hid/transport'
import type { HidDeviceLike } from '../hid/types'
import { BKBOOT_FILTER } from '../hid/webhid'

export const BKBOOT_REPORT_BYTES = 64
export const BKBOOT_LOAD_ADDRESS = 0x10010000
export const BKBOOT_MAX_IMAGE = 192 * 1024
export const BKFW_MANIFEST_BYTES = 112
export const BKFW_HEADER_BYTES = BKFW_MANIFEST_BYTES + 64
export const MAX_BKFW_BYTES = BKFW_HEADER_BYTES + BKBOOT_MAX_IMAGE
export const BKBOOT_CHUNK_BYTES = BKBOOT_REPORT_BYTES - 7
export const BkbootCommand = { Info: 1, Begin: 2, Data: 3, Finish: 4, Reboot: 5 } as const
export const BkbootStatus = {
  Ok: 0, BadCommand: 1, BadArgument: 2, BadSequence: 3, BadManifest: 4, BadSignature: 5,
  WrongBoard: 6, Rollback: 7, BadDigest: 8, BadImage: 9, FlashError: 10, StateFull: 11,
} as const

const halfNames = ['any', 'left', 'right'] as const
type Half = typeof halfNames[number]
const magic = 0x424b4657

export class BkbootError extends Error {
  constructor(readonly reason: 'format' | 'size' | 'digest' | 'board' | 'half' | 'rollback' | 'device' | 'protocol' | 'timeout' | 'rejected', readonly status?: number) {
    super(status === undefined ? reason : `bkboot status ${status}`)
    this.name = 'BkbootError'
  }
}

export interface BkfwManifest {
  boardId: string
  half: Half
  version: number
  imageSize: number
  digest: Uint8Array<ArrayBuffer>
}

export interface BkfwFirmware extends BkfwManifest {
  header: Uint8Array<ArrayBuffer>
  image: Uint8Array<ArrayBuffer>
}

export interface BkbootInfo {
  protocol: 1
  boardId: string
  half: Half
  installedVersion: number | null
  minVersion: number
  maxImageSize: number
  keyFingerprint: Uint8Array<ArrayBuffer>
}

export type BkbootProgress =
  | { phase: 'upload'; completed: number; total: number }
  | { phase: 'verify' }

function boardId(field: Uint8Array, length: number): string | undefined {
  if (length < 1 || length > 60 || field.subarray(length).some(byte => byte !== 0)) return
  const value = String.fromCharCode(...field.subarray(0, length))
  return /[^A-Za-z0-9._:/-]/.test(value) ? undefined : value
}

/** Read the signed manifest without treating the signature as trusted. */
export function parseBkfwManifest(header: Uint8Array<ArrayBuffer>): BkfwManifest {
  if (header.length !== BKFW_HEADER_BYTES) throw new BkbootError('size')
  const view = new DataView(header.buffer, header.byteOffset, header.byteLength)
  const board = boardId(header.subarray(52, BKFW_MANIFEST_BYTES), header[6]!)
  const half = halfNames[header[5]!]
  const version = view.getUint32(8, true)
  if (view.getUint32(0) !== magic || header[4] !== 1 || header[7] !== 0 || !board || !half || !version ||
    view.getUint32(16, true) !== BKBOOT_LOAD_ADDRESS) throw new BkbootError('format')
  const imageSize = view.getUint32(12, true)
  if (imageSize < 8 || imageSize > BKBOOT_MAX_IMAGE) throw new BkbootError('size')
  return { boardId: board, half, version, imageSize, digest: header.subarray(20, 52) }
}

export function parseBkfw(buffer: ArrayBuffer): BkfwFirmware {
  if (buffer.byteLength < BKFW_HEADER_BYTES + 8 || buffer.byteLength > MAX_BKFW_BYTES) throw new BkbootError('size')
  const header = new Uint8Array(buffer, 0, BKFW_HEADER_BYTES)
  const manifest = parseBkfwManifest(header)
  if (buffer.byteLength !== BKFW_HEADER_BYTES + manifest.imageSize) throw new BkbootError('size')
  return { ...manifest, header, image: new Uint8Array(buffer, BKFW_HEADER_BYTES) }
}

export async function matchesBkfwDigest(image: Uint8Array<ArrayBuffer>, digest: Uint8Array): Promise<boolean> {
  const actual = new Uint8Array(await crypto.subtle.digest('SHA-256', image))
  return actual.length === digest.length && actual.every((byte, i) => byte === digest[i])
}

/** A single signed-updater HID session. Signature and eligibility are enforced by the device. */
export class BkbootClient {
  private tag = 0

  private constructor(private readonly transport: HidTransport) {}

  static async open(device: HidDeviceLike): Promise<BkbootClient> {
    if (device.vendorId !== BKBOOT_FILTER.vendorId || device.productId !== BKBOOT_FILTER.productId) throw new BkbootError('device')
    if (!device.opened) await device.open()
    return new BkbootClient(new HidTransport(device, 1000, BKBOOT_REPORT_BYTES))
  }

  async info(): Promise<BkbootInfo> {
    const info = await this.command(Uint8Array.of(BkbootCommand.Info, 0, 0))
    const half = halfNames[info.getUint8(4)]
    const installed = info.getUint8(5)
    const version = info.getUint32(6, true)
    const minVersion = info.getUint32(10, true)
    const maxImageSize = info.getUint32(14, true)
    if (info.getUint8(3) !== 1 || !half || installed > 1 || Boolean(version) !== Boolean(installed) || maxImageSize < 8) {
      throw new BkbootError('protocol')
    }
    const board = await this.command(Uint8Array.of(BkbootCommand.Info, 0, 1))
    const id = boardId(new Uint8Array(board.buffer, board.byteOffset + 3, BKBOOT_REPORT_BYTES - 3), info.getUint8(50))
    if (!id) throw new BkbootError('protocol')
    return {
      protocol: 1, boardId: id, half, installedVersion: installed ? version : null, minVersion, maxImageSize,
      keyFingerprint: new Uint8Array(info.buffer, info.byteOffset + 18, 32).slice(),
    }
  }

  async install(firmware: BkfwFirmware, onProgress?: (progress: BkbootProgress) => void): Promise<void> {
    const info = await this.info()
    if (firmware.boardId !== info.boardId) throw new BkbootError('board')
    if (firmware.half !== 'any' && firmware.half !== info.half) throw new BkbootError('half')
    if (firmware.version < info.minVersion) throw new BkbootError('rollback')
    if (firmware.imageSize > info.maxImageSize) throw new BkbootError('size')
    if (!await matchesBkfwDigest(firmware.image, firmware.digest)) throw new BkbootError('digest')
    await this.upload(BkbootCommand.Begin, firmware.header)
    onProgress?.({ phase: 'upload', completed: 0, total: firmware.imageSize })
    await this.upload(BkbootCommand.Data, firmware.image, completed => {
      onProgress?.({ phase: 'upload', completed, total: firmware.imageSize })
    })
    onProgress?.({ phase: 'verify' })
    // A maximum-size erase, program and readback can take tens of seconds.
    await this.command(Uint8Array.of(BkbootCommand.Finish, 0), 45_000)
  }

  async reboot(): Promise<void> { await this.command(Uint8Array.of(BkbootCommand.Reboot, 0)) }
  close(): Promise<void> { return this.transport.close() }

  private async upload(command: number, data: Uint8Array, onChunk?: (completed: number) => void) {
    const report = new Uint8Array(BKBOOT_REPORT_BYTES)
    const view = new DataView(report.buffer)
    report[0] = command
    for (let offset = 0; offset < data.length; offset += BKBOOT_CHUNK_BYTES) {
      const chunk = data.subarray(offset, offset + BKBOOT_CHUNK_BYTES)
      view.setUint32(2, offset, true)
      report[6] = chunk.length
      report.set(chunk, 7)
      report.fill(0, 7 + chunk.length)
      await this.command(report)
      onChunk?.(offset + chunk.length)
    }
  }

  private async command(report: Uint8Array, timeoutMs?: number): Promise<DataView> {
    report[1] = this.tag++ & 0xff
    try {
      const reply = await this.transport.request(report, { headerLength: 2, timeoutMs })
      if (reply.kind !== 'ok') throw new BkbootError('protocol')
      const status = reply.data.getUint8(2)
      if (status !== BkbootStatus.Ok) throw new BkbootError('rejected', status)
      return reply.data
    } catch (error) {
      if (error instanceof HidTimeoutError) throw new BkbootError('timeout')
      throw error
    }
  }
}
