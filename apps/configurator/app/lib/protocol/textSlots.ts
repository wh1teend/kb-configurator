import {
  EVENT_MAGIC, REPORT_SIZE, TEXT_EVENT_V1, TEXT_EVENT_V2, TEXT_SLOT_ADDRESS_SIZE, TEXT_SLOT_CHUNK_SIZE,
  TEXT_SLOT_COUNT, TEXT_SLOT_MAX_LEN, TEXT_SLOT_NO_SPACE, TEXT_SLOT_PAYLOAD_AT, TEXT_SLOT_V1_ADDRESS_SIZE,
  TEXT_SLOT_V1_CHUNK_SIZE, TEXT_SLOT_V1_COUNT, TEXT_SLOT_V1_MAX_LEN, TEXT_SLOT_V1_PAYLOAD_AT,
  TEXT_SLOT_V1_VERSION, TEXT_SLOT_VERSION, VIA_CUSTOM_CHANNEL, VIA_GET_CUSTOM, VIA_SET_CUSTOM,
  VIA_TEXT_SLOT_INFO, VIA_TEXT_SLOT_READ, VIA_TEXT_SLOT_WRITE,
} from '../../generated/protocol'
import type { HidTransport } from '../hid/transport'
import { exchange, HidUnsupportedError, uint, word } from './bytes'

/** First QMK user keycode reserved for the text slot module. */
export { TEXT_SLOT_KEYCODE_BASE } from '../../generated/protocol'
/** Number of reserved text keycodes (v2 slot limit). */
export { TEXT_SLOT_COUNT }
/** Maximum UTF-8 byte length of one v2 text slot. */
export { TEXT_SLOT_MAX_LEN }
/** Maximum v2 text payload in one report. */
export { TEXT_SLOT_CHUNK_SIZE }

const encoder = new TextEncoder()
const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })

/** Capabilities reported by Text Slots INFO. */
export interface TextSlotsInfo {
  version: number
  slotCount: number
  maxLen: number
  heapFree?: number
  heapSize?: number
}

/** Firmware could not reserve enough EEPROM heap to stage a text update. */
export class TextSlotOutOfSpaceError extends Error {
  constructor() {
    super('Text slot heap is full. Clear some text before saving.')
    this.name = 'TextSlotOutOfSpaceError'
  }
}

/** VIA custom-channel access to persistent UTF-8 text slots. */
export class TextSlotsClient {
  private settings?: TextSlotsInfo
  private queue = Promise.resolve()

  constructor(private readonly transport: HidTransport) {}

  async info(): Promise<TextSlotsInfo> {
    if (this.settings?.version === TEXT_SLOT_V1_VERSION) return this.settings
    const data = await exchange(this.transport, 3, [VIA_GET_CUSTOM, VIA_CUSTOM_CHANNEL, VIA_TEXT_SLOT_INFO])
    const version = data.getUint8(3)
    const count = data.getUint8(4)
    let settings: TextSlotsInfo
    if (version === TEXT_SLOT_V1_VERSION) {
      const maxLen = data.getUint8(5)
      if (!count || count > TEXT_SLOT_V1_COUNT || !maxLen || maxLen > TEXT_SLOT_V1_MAX_LEN) {
        throw new Error('Invalid Text Slots v1 capabilities')
      }
      settings = { version, slotCount: count, maxLen }
    } else if (version === TEXT_SLOT_VERSION) {
      const maxLen = data.getUint16(5, true)
      const heapFree = data.getUint16(7, true)
      const heapSize = data.getUint16(9, true)
      if (!maxLen || maxLen > TEXT_SLOT_MAX_LEN || heapSize < maxLen || heapFree > heapSize) {
        throw new Error('Invalid Text Slots v2 capabilities')
      }
      settings = { version, slotCount: count || TEXT_SLOT_COUNT, maxLen, heapFree, heapSize }
    } else throw new Error('Unsupported Text Slots protocol')
    this.settings = Object.freeze(settings)
    return settings
  }

  read(slot: number): Promise<string> {
    return this.run(async () => {
      const { version, slotCount, maxLen } = this.settings ?? await this.info()
      uint(slot, slotCount - 1, 'Text slot')
      const v2 = version === TEXT_SLOT_VERSION
      const headerLength = v2 ? TEXT_SLOT_ADDRESS_SIZE : TEXT_SLOT_V1_ADDRESS_SIZE
      const chunkSize = v2 ? TEXT_SLOT_CHUNK_SIZE : TEXT_SLOT_V1_CHUNK_SIZE
      const read = (offset: number) => exchange(this.transport, headerLength, [VIA_GET_CUSTOM, VIA_CUSTOM_CHANNEL, VIA_TEXT_SLOT_READ, slot, ...(v2 ? word(offset, true) : [offset])])
      const lengthAt = (reply: DataView) => v2 ? reply.getUint16(headerLength, true) : reply.getUint8(headerLength)
      const payload = v2 ? TEXT_SLOT_PAYLOAD_AT : TEXT_SLOT_V1_PAYLOAD_AT
      const first = await read(0)
      const length = uint(lengthAt(first), maxLen, 'Text slot length')
      const bytes = new Uint8Array(length)
      for (let offset = 0; offset < length; offset += chunkSize) {
        const data = offset === 0 ? first : await read(offset)
        if (lengthAt(data) !== length) throw new Error('Text slot length changed during read')
        bytes.set(new Uint8Array(data.buffer, data.byteOffset + payload, Math.min(length - offset, chunkSize)), offset)
      }
      return decoder.decode(bytes)
    })
  }

  write(slot: number, text: string): Promise<void> {
    return this.run(async () => {
      const { version, slotCount, maxLen } = this.settings ?? await this.info()
      uint(slot, slotCount - 1, 'Text slot')
      const bytes = encoder.encode(text)
      if (bytes.length > maxLen) throw new RangeError(`Text slot holds at most ${maxLen} UTF-8 bytes (got ${bytes.length})`)
      const v2 = version === TEXT_SLOT_VERSION
      const headerLength = v2 ? TEXT_SLOT_ADDRESS_SIZE : TEXT_SLOT_V1_ADDRESS_SIZE
      const chunkSize = v2 ? TEXT_SLOT_CHUNK_SIZE : TEXT_SLOT_V1_CHUNK_SIZE
      let offset = 0
      do {
        const chunk = bytes.subarray(offset, offset + chunkSize)
        const address = v2 ? [...word(offset, true), ...word(bytes.length, true)] : [offset, bytes.length]
        const request = [VIA_SET_CUSTOM, VIA_CUSTOM_CHANNEL, VIA_TEXT_SLOT_WRITE, slot, ...address, ...chunk]
        if (v2 && offset === 0 && bytes.length > 0) {
          const reply = await this.transport.request(request, { headerLength, unsupportedHeaderByte: { index: 3, value: TEXT_SLOT_NO_SPACE } })
          if (reply.kind === 'unsupported') {
            if (reply.data.getUint8(3) === TEXT_SLOT_NO_SPACE) throw new TextSlotOutOfSpaceError()
            throw new HidUnsupportedError(request.slice(0, headerLength))
          }
        } else {
          await exchange(this.transport, headerLength, request)
        }
        offset += chunkSize
      } while (offset < bytes.length)
    })
  }

  private run<T>(operation: () => Promise<T>): Promise<T> {
    // The firmware keeps a single write-staging record for all slots.
    const result = this.queue.then(operation)
    this.queue = result.then(() => {}, () => {})
    return result
  }
}

/** An unsolicited firmware report holding part of one text slot activation. */
export interface TextSlotEventChunk {
  eventId: number
  slot: number
  totalLen: number
  offset: number
  chunk: Uint8Array
  /** Data bytes per report (26 for legacy events, 24 for v2). */
  chunkSize: number
}

/** A completely reassembled, valid UTF-8 activation. */
export interface TextSlotEvent {
  eventId: number
  slot: number
  text: string
}

/** Parse a 32-byte Raw HID report, ignoring unrelated or malformed reports. */
export function parseTextSlotEvent(bytes: DataView | Uint8Array): TextSlotEventChunk | null {
  if (bytes.byteLength !== REPORT_SIZE) return null
  const data = bytes instanceof DataView ? bytes : new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const magic = data.getUint8(1)
  if (data.getUint8(0) !== EVENT_MAGIC || (magic !== TEXT_EVENT_V1 && magic !== TEXT_EVENT_V2)) return null
  const v2 = magic === TEXT_EVENT_V2
  const eventId = data.getUint8(2)
  const slot = data.getUint8(3)
  const totalLen = v2 ? data.getUint16(4, true) : data.getUint8(4)
  const offset = v2 ? data.getUint16(6, true) : data.getUint8(5)
  const chunkSize = v2 ? TEXT_SLOT_CHUNK_SIZE : TEXT_SLOT_V1_CHUNK_SIZE
  if (slot >= (v2 ? TEXT_SLOT_COUNT : TEXT_SLOT_V1_COUNT) || totalLen > (v2 ? TEXT_SLOT_MAX_LEN : TEXT_SLOT_V1_MAX_LEN)
    || offset >= totalLen || offset % chunkSize !== 0) return null
  const chunk = new Uint8Array(data.buffer, data.byteOffset + (v2 ? TEXT_SLOT_PAYLOAD_AT : TEXT_SLOT_V1_PAYLOAD_AT), Math.min(totalLen - offset, chunkSize))
  return { eventId, slot, totalLen, offset, chunk, chunkSize }
}

interface PartialEvent {
  slot: number
  bytes: Uint8Array
  chunkSize: number
  received: Set<number>
  expires: number
}

/** Assemble independent event IDs in any chunk order and expire incomplete events. */
export class TextSlotEventAssembler {
  private readonly pending = new Map<number, PartialEvent>()

  push({ eventId, slot, totalLen, offset, chunk, chunkSize }: TextSlotEventChunk, nowMs = performance.now()): TextSlotEvent | null {
    for (const [id, event] of this.pending) {
      if (event.expires <= nowMs) this.pending.delete(id)
    }
    let event = this.pending.get(eventId)
    if (event && (event.slot !== slot || event.bytes.length !== totalLen || event.chunkSize !== chunkSize)) {
      // A reused ID is safe to restart only when its first packet arrives.
      if (offset !== 0) return null
      event = undefined
    }
    if (!event) {
      event = { slot, bytes: new Uint8Array(totalLen), chunkSize, received: new Set(), expires: nowMs + (chunkSize === TEXT_SLOT_V1_CHUNK_SIZE ? 500 : 2000) }
      this.pending.set(eventId, event)
    }
    if (event.received.has(offset)) return null
    event.bytes.set(chunk, offset)
    event.received.add(offset)
    if (event.received.size !== Math.ceil(totalLen / chunkSize)) return null
    this.pending.delete(eventId)
    try {
      return { eventId, slot, text: decoder.decode(event.bytes) }
    } catch {
      return null
    }
  }

  clear(): void { this.pending.clear() }
}
