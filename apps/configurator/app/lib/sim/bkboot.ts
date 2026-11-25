import {
  BKBOOT_CHUNK_DATA_OFFSET, BKBOOT_CHUNK_LENGTH_OFFSET, BKBOOT_CHUNK_OFFSET_OFFSET, BKBOOT_INFO_BOARD,
  BKBOOT_INFO_BOARD_LENGTH_OFFSET, BKBOOT_INFO_BOARD_OFFSET, BKBOOT_INFO_DIGEST_OFFSET, BKBOOT_INFO_FLOOR_OFFSET,
  BKBOOT_INFO_MAX_IMAGE_OFFSET, BKBOOT_INFO_PAGE_OFFSET, BKBOOT_INFO_PROTOCOL_OFFSET, BKBOOT_INFO_SUMMARY,
  BKBOOT_INFO_VERSION_OFFSET,
  BKBOOT_OPCODE_OFFSET, BKBOOT_PROTOCOL_VERSION, BKBOOT_STATUS_OFFSET, BKFW_BOARD_OFFSET, BKFW_DIGEST_OFFSET,
  BKFW_FORMAT, BKFW_FORMAT_OFFSET, BKFW_HALVES, BKFW_IMAGE_SIZE_OFFSET, BKFW_LOAD_ADDRESS_OFFSET,
  BKFW_MAGIC_BE, BKFW_VERSION_OFFSET,
} from '~/generated/protocol'
import {
  BKBOOT_CHUNK_BYTES, BKBOOT_LOAD_ADDRESS, BKBOOT_MAX_IMAGE, BKBOOT_REPORT_BYTES, BKFW_HEADER_BYTES,
  BKFW_MANIFEST_BYTES, BkbootCommand, BkbootStatus, matchesBkfwDigest, parseBkfwManifest, type BkfwManifest,
} from '../flash/bkboot'
import type { HidDeviceLike, HidInputReport } from '../hid/types'
import { BKBOOT_FILTER } from '../hid/webhid'

export interface SimulatedBkboot {
  readonly device: HidDeviceLike
  readonly active: boolean
  enter(): void
  makePackage(version?: number, targetHalf?: BkfwManifest['half']): Promise<ArrayBuffer>
}

/** A separate USB identity, using a non-exportable in-memory key for this demo device only. */
export function createSimulatedBkboot(boardId: string, half: BkfwManifest['half'] = 'any'): SimulatedBkboot {
  const board = new TextEncoder().encode(boardId)
  let key: Promise<CryptoKeyPair> | undefined
  let active = false
  let opened = false
  let installedVersion = 1
  let minVersion = 1
  const header = new Uint8Array(BKFW_HEADER_BYTES)
  let manifest: BkfwManifest | undefined
  let headerLength = 0
  let image: Uint8Array<ArrayBuffer> | undefined
  let imageLength = 0
  const listeners = new Set<(event: HidInputReport) => void>()

  async function dispatch(report: Uint8Array<ArrayBuffer>, reply: Uint8Array<ArrayBuffer>): Promise<number> {
    const input = new DataView(report.buffer)
    const output = new DataView(reply.buffer)
    switch (report[BKBOOT_OPCODE_OFFSET]) {
      case BkbootCommand.Info:
        if (report[BKBOOT_INFO_PAGE_OFFSET] === BKBOOT_INFO_SUMMARY) {
          reply.set([BKBOOT_PROTOCOL_VERSION, BKFW_HALVES.indexOf(half), Number(installedVersion > 0)], BKBOOT_INFO_PROTOCOL_OFFSET)
          output.setUint32(BKBOOT_INFO_VERSION_OFFSET, installedVersion, true)
          output.setUint32(BKBOOT_INFO_FLOOR_OFFSET, minVersion, true)
          output.setUint32(BKBOOT_INFO_MAX_IMAGE_OFFSET, BKBOOT_MAX_IMAGE, true)
          const { publicKey } = await (key ??= crypto.subtle.generateKey('Ed25519', false, ['sign', 'verify']))
          reply.set(new Uint8Array(await crypto.subtle.digest('SHA-256', await crypto.subtle.exportKey('raw', publicKey))), BKBOOT_INFO_DIGEST_OFFSET)
          reply[BKBOOT_INFO_BOARD_LENGTH_OFFSET] = board.length
        } else if (report[BKBOOT_INFO_PAGE_OFFSET] === BKBOOT_INFO_BOARD) reply.set(board, BKBOOT_INFO_BOARD_OFFSET)
        else return BkbootStatus.BadArgument
        break
      case BkbootCommand.Begin:
      case BkbootCommand.Data: {
        const offset = input.getUint32(BKBOOT_CHUNK_OFFSET_OFFSET, true)
        const length = report[BKBOOT_CHUNK_LENGTH_OFFSET]!
        const begin = report[BKBOOT_OPCODE_OFFSET] === BkbootCommand.Begin
        if (begin && offset === 0) {
          headerLength = 0
          manifest = undefined
          image = undefined
          imageLength = 0
        }
        const buffer = begin ? header : image
        const received = begin ? headerLength : imageLength
        const invalidLength = !length || length > BKBOOT_CHUNK_BYTES || (buffer && length > buffer.length - received)
        if (begin && invalidLength) return BkbootStatus.BadArgument
        if (!buffer || offset !== received) return BkbootStatus.BadSequence
        if (invalidLength) return BkbootStatus.BadArgument
        buffer.set(report.subarray(BKBOOT_CHUNK_DATA_OFFSET, BKBOOT_CHUNK_DATA_OFFSET + length), offset)
        if (!begin) {
          imageLength += length
          break
        }
        headerLength += length
        if (headerLength !== header.length) break
        headerLength = 0
        let parsed: BkfwManifest
        try { parsed = parseBkfwManifest(header) } catch { return BkbootStatus.BadManifest }
        if (parsed.boardId !== boardId || (parsed.half !== 'any' && parsed.half !== half)) return BkbootStatus.WrongBoard
        if (parsed.version < minVersion) return BkbootStatus.Rollback
        const { publicKey } = await (key ??= crypto.subtle.generateKey('Ed25519', false, ['sign', 'verify']))
        if (!await crypto.subtle.verify('Ed25519', publicKey, header.subarray(BKFW_MANIFEST_BYTES), header.subarray(0, BKFW_MANIFEST_BYTES))) {
          return BkbootStatus.BadSignature
        }
        manifest = parsed
        headerLength = header.length
        image = new Uint8Array(parsed.imageSize)
        break
      }
      case BkbootCommand.Finish: {
        if (!manifest || !image || headerLength !== header.length || imageLength !== image.length) return BkbootStatus.BadSequence
        headerLength = 0
        if (!await matchesBkfwDigest(image, manifest.digest)) return BkbootStatus.BadDigest
        const vector = new DataView(image.buffer)
        const stack = vector.getUint32(0, true)
        const reset = vector.getUint32(4, true)
        const pc = reset - 1
        if (stack <= 0x20000000 || stack > 0x20042000 || (stack & 7) || !(reset & 1) ||
          pc < BKBOOT_LOAD_ADDRESS + 8 || pc > BKBOOT_LOAD_ADDRESS + image.length - 2) return BkbootStatus.BadImage
        installedVersion = minVersion = manifest.version
        image = undefined
        manifest = undefined
        break
      }
      case BkbootCommand.Reboot:
        break
      default: return BkbootStatus.BadCommand
    }
    return BkbootStatus.Ok
  }

  const device: HidDeviceLike = {
    vendorId: BKBOOT_FILTER.vendorId,
    productId: BKBOOT_FILTER.productId,
    productName: 'bkboot · Demo',
    get opened() { return opened },
    async open() {
      if (!active) throw new Error('Simulated updater is not connected')
      opened = true
    },
    async close() { opened = false },
    addEventListener(_type, listener) { listeners.add(listener) },
    removeEventListener(_type, listener) { listeners.delete(listener) },
    async sendReport(id, source) {
      if (!opened || !active) throw new Error('Simulated updater is not connected')
      if (id !== 0 || source.byteLength !== BKBOOT_REPORT_BYTES) throw new RangeError('Expected an unnumbered 64-byte report')
      const bytes = ArrayBuffer.isView(source)
        ? new Uint8Array(source.buffer, source.byteOffset, source.byteLength).slice()
        : new Uint8Array(source).slice()
      const reply = new Uint8Array(BKBOOT_REPORT_BYTES)
      reply.set(bytes.subarray(0, BKBOOT_STATUS_OFFSET))
      const status = reply[BKBOOT_STATUS_OFFSET] = await dispatch(bytes, reply)
      if (status !== BkbootStatus.Ok) reply.fill(0, BKBOOT_STATUS_OFFSET + 1)
      if (opened) for (const listener of listeners) listener({ data: new DataView(reply.buffer) })
      if (status === BkbootStatus.Ok && bytes[BKBOOT_OPCODE_OFFSET] === BkbootCommand.Reboot) {
        active = opened = false
        headerLength = imageLength = 0
        image = manifest = undefined
      }
    },
  }

  return {
    device,
    get active() { return active },
    enter() { active = true },
    async makePackage(version = installedVersion + 1, targetHalf: BkfwManifest['half'] = 'any'): Promise<ArrayBuffer> {
      const size = 4096
      const buffer = new ArrayBuffer(BKFW_HEADER_BYTES + size)
      const bytes = new Uint8Array(buffer)
      const view = new DataView(buffer)
      view.setUint32(0, BKFW_MAGIC_BE)
      bytes.set([BKFW_FORMAT, BKFW_HALVES.indexOf(targetHalf), board.length], BKFW_FORMAT_OFFSET)
      view.setUint32(BKFW_VERSION_OFFSET, version, true)
      view.setUint32(BKFW_IMAGE_SIZE_OFFSET, size, true)
      view.setUint32(BKFW_LOAD_ADDRESS_OFFSET, BKBOOT_LOAD_ADDRESS, true)
      bytes.set(board, BKFW_BOARD_OFFSET)
      view.setUint32(BKFW_HEADER_BYTES, 0x20040000, true)
      view.setUint32(BKFW_HEADER_BYTES + 4, BKBOOT_LOAD_ADDRESS + 9, true)
      bytes.set(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes.subarray(BKFW_HEADER_BYTES))), BKFW_DIGEST_OFFSET)
      const { privateKey } = await (key ??= crypto.subtle.generateKey('Ed25519', false, ['sign', 'verify']))
      bytes.set(new Uint8Array(await crypto.subtle.sign('Ed25519', privateKey, bytes.subarray(0, BKFW_MANIFEST_BYTES))), BKFW_MANIFEST_BYTES)
      return buffer
    },
  }
}
