import type { HidTransport } from '../hid/transport'
import { exchange, uint } from './bytes'

/** First QMK user keycode reserved for the text slot module. */
export const TEXT_SLOT_KEYCODE_BASE = 0x7e40
/** Number of text slots in protocol version 1. */
export const TEXT_SLOT_COUNT = 32
/** Maximum UTF-8 byte length of one text slot in protocol version 1. */
export const TEXT_SLOT_MAX_LEN = 126
/** Maximum text payload in one report. */
export const TEXT_SLOT_CHUNK_SIZE = 26

const encoder = new TextEncoder()
const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })

/** Capabilities reported by Text Slots INFO. */
export interface TextSlotsInfo {
  version: number
  slotCount: number
  maxLen: number
}

/** VIA custom-channel access to persistent UTF-8 text slots. */
export class TextSlotsClient {
  private settings?: TextSlotsInfo
  private queue = Promise.resolve()

  constructor(private readonly transport: HidTransport) {}

  async info(): Promise<TextSlotsInfo> {
    if (this.settings) return this.settings
    const data = await exchange(this.transport, 3, [0x08, 0x00, 0x70])
    const settings = { version: data.getUint8(3), slotCount: data.getUint8(4), maxLen: data.getUint8(5) }
    if (settings.version !== 1 || settings.slotCount < 1 || settings.slotCount > TEXT_SLOT_COUNT ||
      settings.maxLen < 1 || settings.maxLen > TEXT_SLOT_MAX_LEN) {
      throw new Error('Unsupported Text Slots protocol or invalid capabilities')
    }
    this.settings = Object.freeze(settings)
    return settings
  }

  read(slot: number): Promise<string> {
    return this.run(async () => {
      const { slotCount, maxLen } = await this.info()
      uint(slot, slotCount - 1, 'Text slot')
      const first = await exchange(this.transport, 5, [0x08, 0x00, 0x71, slot, 0])
      const length = uint(first.getUint8(5), maxLen, 'Text slot length')
      const bytes = new Uint8Array(length)
      bytes.set(new Uint8Array(first.buffer, first.byteOffset + 6, Math.min(length, TEXT_SLOT_CHUNK_SIZE)))
      for (let offset = TEXT_SLOT_CHUNK_SIZE; offset < length; offset += TEXT_SLOT_CHUNK_SIZE) {
        const data = await exchange(this.transport, 5, [0x08, 0x00, 0x71, slot, offset])
        if (data.getUint8(5) !== length) throw new Error('Text slot length changed during read')
        bytes.set(new Uint8Array(data.buffer, data.byteOffset + 6, Math.min(length - offset, TEXT_SLOT_CHUNK_SIZE)), offset)
      }
      return decoder.decode(bytes)
    })
  }

  write(slot: number, text: string): Promise<void> {
    return this.run(async () => {
      const { slotCount, maxLen } = await this.info()
      uint(slot, slotCount - 1, 'Text slot')
      const bytes = encoder.encode(text)
      if (bytes.length > maxLen) throw new RangeError(`Text slot holds at most ${maxLen} UTF-8 bytes (got ${bytes.length})`)
      let offset = 0
      do {
        const chunk = bytes.subarray(offset, offset + TEXT_SLOT_CHUNK_SIZE)
        await exchange(this.transport, 5, [0x07, 0x00, 0x72, slot, offset, bytes.length, ...chunk])
        offset += TEXT_SLOT_CHUNK_SIZE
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
}

/** A completely reassembled, valid UTF-8 activation. */
export interface TextSlotEvent {
  eventId: number
  slot: number
  text: string
}

/** Parse a 32-byte Raw HID report, ignoring unrelated or malformed reports. */
export function parseTextSlotEvent(bytes: DataView | Uint8Array): TextSlotEventChunk | null {
  if (bytes.byteLength !== 32) return null
  const data = bytes instanceof DataView ? bytes : new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  if (data.getUint8(0) !== 0xa7 || data.getUint8(1) !== 0x54) return null
  const eventId = data.getUint8(2)
  const slot = data.getUint8(3)
  const totalLen = data.getUint8(4)
  const offset = data.getUint8(5)
  if (slot >= TEXT_SLOT_COUNT || totalLen > TEXT_SLOT_MAX_LEN || offset >= totalLen || offset % TEXT_SLOT_CHUNK_SIZE !== 0) return null
  const chunk = new Uint8Array(data.buffer, data.byteOffset + 6, Math.min(totalLen - offset, TEXT_SLOT_CHUNK_SIZE))
  return { eventId, slot, totalLen, offset, chunk }
}

interface PartialEvent {
  slot: number
  bytes: Uint8Array
  chunks: number
  expires: number
}

/** Assemble independent event IDs in any chunk order; expire incomplete events after 500 ms. */
export class TextSlotEventAssembler {
  private readonly pending = new Map<number, PartialEvent>()

  push({ eventId, slot, totalLen, offset, chunk }: TextSlotEventChunk, nowMs = performance.now()): TextSlotEvent | null {
    for (const [id, event] of this.pending) {
      if (event.expires <= nowMs) this.pending.delete(id)
    }
    let event = this.pending.get(eventId)
    if (event && (event.slot !== slot || event.bytes.length !== totalLen)) {
      // A reused ID is safe to restart only when its first packet arrives.
      if (offset !== 0) return null
      event = undefined
    }
    if (!event) {
      event = { slot, bytes: new Uint8Array(totalLen), chunks: 0, expires: nowMs + 500 }
      this.pending.set(eventId, event)
    }
    const bit = 1 << (offset / TEXT_SLOT_CHUNK_SIZE)
    if (event.chunks & bit) return null
    event.bytes.set(chunk, offset)
    event.chunks |= bit
    if (event.chunks !== (1 << Math.ceil(totalLen / TEXT_SLOT_CHUNK_SIZE)) - 1) return null
    this.pending.delete(eventId)
    try {
      return { eventId, slot, text: decoder.decode(event.bytes) }
    } catch {
      return null
    }
  }

  clear(): void { this.pending.clear() }
}
