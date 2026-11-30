import {
  BKBOOT_BOARD_BYTES, BKBOOT_CHUNK_BYTES, BKBOOT_CHUNK_DATA_OFFSET, BKBOOT_CHUNK_LENGTH_OFFSET, BKBOOT_CHUNK_OFFSET_OFFSET,
  BKBOOT_INFO_BOARD, BKBOOT_INFO_BOARD_LENGTH_OFFSET, BKBOOT_INFO_BOARD_OFFSET, BKBOOT_INFO_DIGEST_OFFSET,
  BKBOOT_INFO_FLOOR_OFFSET, BKBOOT_INFO_HALF_OFFSET, BKBOOT_INFO_MAX_IMAGE_OFFSET, BKBOOT_INFO_PROTOCOL_OFFSET,
  BKBOOT_INFO_SUMMARY, BKBOOT_INFO_VALID_OFFSET, BKBOOT_INFO_VERSION_OFFSET, BKBOOT_LOAD_ADDRESS, BKBOOT_MAX_IMAGE,
  BKBOOT_MIN_IMAGE, BKBOOT_OPCODE_OFFSET, BKBOOT_PROTOCOL_VERSION, BKBOOT_REPORT_BYTES, BKBOOT_STATUS_OFFSET,
  BKBOOT_TAG_OFFSET, BKFW_BOARD_LENGTH_OFFSET, BKFW_BOARD_OFFSET, BKFW_DIGEST_BYTES, BKFW_DIGEST_OFFSET, BKFW_FORMAT,
  BKFW_FORMAT_OFFSET, BKFW_HALF_OFFSET, BKFW_HALVES, BKFW_HEADER_BYTES, BKFW_IMAGE_SIZE_OFFSET, BKFW_LOAD_ADDRESS_OFFSET,
  BKFW_MAGIC_BE, BKFW_MANIFEST_BYTES, BKFW_RESERVED_OFFSET, BKFW_VERSION_OFFSET, BkbootCommand, BkbootStatus,
} from '~/generated/protocol'
import { HidTimeoutError, HidTransport } from '../hid/transport'
import type { HidDeviceLike } from '../hid/types'
import { BKBOOT_FILTER } from '../hid/webhid'

export {
  BKBOOT_CHUNK_BYTES, BKBOOT_LOAD_ADDRESS, BKBOOT_MAX_IMAGE, BKBOOT_REPORT_BYTES, BKFW_HEADER_BYTES, BKFW_MANIFEST_BYTES,
  BkbootCommand, BkbootStatus,
} from '~/generated/protocol'

export const MAX_BKFW_BYTES = BKFW_HEADER_BYTES + BKBOOT_MAX_IMAGE

type Half = typeof BKFW_HALVES[number]

export class BkbootError extends Error {
  /** `device`: for `board`, the board ID the device reported. */
  constructor(readonly reason: 'format' | 'size' | 'digest' | 'board' | 'half' | 'rollback' | 'device' | 'protocol' | 'timeout' | 'rejected', readonly status?: number, readonly device?: string) {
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
  protocol: typeof BKBOOT_PROTOCOL_VERSION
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
  if (length < 1 || length > BKBOOT_BOARD_BYTES || field.subarray(length).some(byte => byte !== 0)) return
  const value = String.fromCharCode(...field.subarray(0, length))
  return /[^A-Za-z0-9._:/-]/.test(value) ? undefined : value
}

/** Read the signed manifest without treating the signature as trusted. */
export function parseBkfwManifest(header: Uint8Array<ArrayBuffer>): BkfwManifest {
  if (header.length !== BKFW_HEADER_BYTES) throw new BkbootError('size')
  const view = new DataView(header.buffer, header.byteOffset, header.byteLength)
  const board = boardId(header.subarray(BKFW_BOARD_OFFSET, BKFW_MANIFEST_BYTES), header[BKFW_BOARD_LENGTH_OFFSET]!)
  const half = BKFW_HALVES[header[BKFW_HALF_OFFSET]!]
  const version = view.getUint32(BKFW_VERSION_OFFSET, true)
  if (view.getUint32(0) !== BKFW_MAGIC_BE || header[BKFW_FORMAT_OFFSET] !== BKFW_FORMAT ||
    header[BKFW_RESERVED_OFFSET] !== 0 || !board || !half || !version ||
    view.getUint32(BKFW_LOAD_ADDRESS_OFFSET, true) !== BKBOOT_LOAD_ADDRESS) throw new BkbootError('format')
  const imageSize = view.getUint32(BKFW_IMAGE_SIZE_OFFSET, true)
  if (imageSize < BKBOOT_MIN_IMAGE || imageSize > BKBOOT_MAX_IMAGE) throw new BkbootError('size')
  return { boardId: board, half, version, imageSize, digest: header.subarray(BKFW_DIGEST_OFFSET, BKFW_BOARD_OFFSET) }
}

export function parseBkfw(buffer: ArrayBuffer): BkfwFirmware {
  if (buffer.byteLength < BKFW_HEADER_BYTES + BKBOOT_MIN_IMAGE || buffer.byteLength > MAX_BKFW_BYTES) throw new BkbootError('size')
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
    const info = await this.command(Uint8Array.of(BkbootCommand.Info, 0, BKBOOT_INFO_SUMMARY))
    const half = BKFW_HALVES[info.getUint8(BKBOOT_INFO_HALF_OFFSET)]
    const installed = info.getUint8(BKBOOT_INFO_VALID_OFFSET)
    const version = info.getUint32(BKBOOT_INFO_VERSION_OFFSET, true)
    const minVersion = info.getUint32(BKBOOT_INFO_FLOOR_OFFSET, true)
    const maxImageSize = info.getUint32(BKBOOT_INFO_MAX_IMAGE_OFFSET, true)
    if (info.getUint8(BKBOOT_INFO_PROTOCOL_OFFSET) !== BKBOOT_PROTOCOL_VERSION || !half || installed > 1 ||
      Boolean(version) !== Boolean(installed) || maxImageSize < BKBOOT_MIN_IMAGE) {
      throw new BkbootError('protocol')
    }
    const board = await this.command(Uint8Array.of(BkbootCommand.Info, 0, BKBOOT_INFO_BOARD))
    const id = boardId(new Uint8Array(board.buffer, board.byteOffset + BKBOOT_INFO_BOARD_OFFSET,
      BKBOOT_REPORT_BYTES - BKBOOT_INFO_BOARD_OFFSET), info.getUint8(BKBOOT_INFO_BOARD_LENGTH_OFFSET))
    if (!id) throw new BkbootError('protocol')
    return {
      protocol: BKBOOT_PROTOCOL_VERSION, boardId: id, half, installedVersion: installed ? version : null, minVersion, maxImageSize,
      keyFingerprint: new Uint8Array(info.buffer, info.byteOffset + BKBOOT_INFO_DIGEST_OFFSET, BKFW_DIGEST_BYTES).slice(),
    }
  }

  async install(firmware: BkfwFirmware, onProgress?: (progress: BkbootProgress) => void): Promise<void> {
    const info = await this.info()
    if (firmware.boardId !== info.boardId) throw new BkbootError('board', undefined, info.boardId)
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
    report[BKBOOT_OPCODE_OFFSET] = command
    for (let offset = 0; offset < data.length; offset += BKBOOT_CHUNK_BYTES) {
      const chunk = data.subarray(offset, offset + BKBOOT_CHUNK_BYTES)
      view.setUint32(BKBOOT_CHUNK_OFFSET_OFFSET, offset, true)
      report[BKBOOT_CHUNK_LENGTH_OFFSET] = chunk.length
      report.set(chunk, BKBOOT_CHUNK_DATA_OFFSET)
      report.fill(0, BKBOOT_CHUNK_DATA_OFFSET + chunk.length)
      await this.command(report)
      onChunk?.(offset + chunk.length)
    }
  }

  private async command(report: Uint8Array, timeoutMs?: number): Promise<DataView> {
    report[BKBOOT_TAG_OFFSET] = this.tag++ & 0xff
    try {
      const reply = await this.transport.request(report, { headerLength: BKBOOT_STATUS_OFFSET, timeoutMs })
      if (reply.kind !== 'ok') throw new BkbootError('protocol')
      const status = reply.data.getUint8(BKBOOT_STATUS_OFFSET)
      if (status !== BkbootStatus.Ok) throw new BkbootError('rejected', status)
      return reply.data
    } catch (error) {
      if (error instanceof HidTimeoutError) throw new BkbootError('timeout')
      throw error
    }
  }
}
