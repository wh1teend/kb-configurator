import {
  EVENT_MAGIC, REPORT_SIZE, TEXT_EVENT_V1, TEXT_EVENT_V2, TEXT_SLOT_ADDRESS_SIZE, TEXT_SLOT_CHUNK_SIZE,
  TEXT_SLOT_COUNT, TEXT_SLOT_MAX_LEN, TEXT_SLOT_NO_SPACE, TEXT_SLOT_PAYLOAD_AT, TEXT_SLOT_V1_ADDRESS_SIZE,
  TEXT_SLOT_V1_CHUNK_SIZE, TEXT_SLOT_V1_COUNT, TEXT_SLOT_V1_MAX_LEN, TEXT_SLOT_V1_PAYLOAD_AT,
  TEXT_SLOT_V1_VERSION, TEXT_SLOT_VERSION, VIA_GET_CUSTOM, VIA_SET_CUSTOM, VIA_TEXT_SLOT_INFO,
  VIA_TEXT_SLOT_READ, VIA_TEXT_SLOT_WRITE,
} from '../../generated/protocol'
import { uint } from '../protocol/bytes'

/** Model firmware staging, compaction and activation packets for both text slot versions. */
export function simulateTextSlots(emit: (data: DataView) => void, version: typeof TEXT_SLOT_V1_VERSION | typeof TEXT_SLOT_VERSION, heapSize: number) {
  const v2 = version === TEXT_SLOT_VERSION
  const slotCount = v2 ? TEXT_SLOT_COUNT : TEXT_SLOT_V1_COUNT
  const maxLen = v2 ? TEXT_SLOT_MAX_LEN : TEXT_SLOT_V1_MAX_LEN
  const chunkSize = v2 ? TEXT_SLOT_CHUNK_SIZE : TEXT_SLOT_V1_CHUNK_SIZE
  const payload = v2 ? TEXT_SLOT_PAYLOAD_AT : TEXT_SLOT_V1_PAYLOAD_AT
  const records: { start: number; length: number }[] = Array.from({ length: slotCount }, () => ({ start: 0, length: 0 }))
  const heap = new Uint8Array(v2 ? heapSize : slotCount * maxLen)
  const legacyStage = version === TEXT_SLOT_V1_VERSION ? new Uint8Array(maxLen) : undefined
  let used = 0
  let stage: { slot: number; start: number; total: number; next: number } | undefined
  let eventId = 0

  function reserve(length: number): number {
    const live = records.filter(record => record.length).sort((a, b) => a.start - b.start)
    let end = 0
    for (const record of live) {
      if (record.start - end >= length) return end
      end = record.start + record.length
    }
    if (heap.length - end >= length) return end
    // Total space is sufficient, so consolidate holes while preserving live text.
    end = 0
    for (const record of live) {
      heap.copyWithin(end, record.start, record.start + record.length)
      record.start = end
      end += record.length
    }
    return end
  }

  return {
    command(report: Uint8Array): boolean {
      const [cmd, , value, slot = 0] = report
      const view = new DataView(report.buffer, report.byteOffset, report.byteLength)
      if (cmd === VIA_GET_CUSTOM && value === VIA_TEXT_SLOT_INFO) {
        report.set([version, slotCount & 0xff], 3)
        if (v2) {
          view.setUint16(5, maxLen, true)
          view.setUint16(7, heap.length - used, true)
          view.setUint16(9, heap.length, true)
        } else report[5] = maxLen
        return true
      }
      const record = records[slot]
      if (!record) return false
      const offset = v2 ? view.getUint16(4, true) : view.getUint8(4)
      if (cmd === VIA_GET_CUSTOM && value === VIA_TEXT_SLOT_READ) {
        if (offset > record.length) return false
        if (v2) view.setUint16(TEXT_SLOT_ADDRESS_SIZE, record.length, true)
        else report[TEXT_SLOT_V1_ADDRESS_SIZE] = record.length
        report.fill(0, payload)
        report.set(heap.subarray(record.start + offset, record.start + Math.min(record.length, offset + chunkSize)), payload)
        return true
      }
      const total = v2 ? view.getUint16(TEXT_SLOT_ADDRESS_SIZE, true) : view.getUint8(TEXT_SLOT_V1_ADDRESS_SIZE)
      if (cmd !== VIA_SET_CUSTOM || value !== VIA_TEXT_SLOT_WRITE || total > maxLen || (offset !== 0 && offset >= total)) return false
      if (offset === 0) {
        stage = undefined
        if (v2 && total > heap.length - used) {
          report[3] = TEXT_SLOT_NO_SPACE
          return false
        }
        stage = { slot, start: v2 ? reserve(total) : slot * maxLen, total, next: 0 }
      }
      if (!stage || stage.slot !== slot || stage.total !== total || stage.next !== offset) return false
      const contents = report.subarray(payload, payload + Math.min(chunkSize, total - offset))
      if (legacyStage) legacyStage.set(contents, offset)
      else heap.set(contents, stage.start + offset)
      stage.next += chunkSize
      if (stage.next >= total) {
        if (legacyStage) heap.set(legacyStage.subarray(0, total), stage.start)
        used += total - record.length
        record.start = stage.start
        record.length = total
        stage = undefined
      }
      return true
    },

    press(slot: number): void {
      const { start, length } = records[uint(slot, slotCount - 1, 'Text slot')]!
      if (!length && version === TEXT_SLOT_V1_VERSION) return
      const id = eventId
      eventId = (eventId + 1) & 0xff
      for (let offset = 0; offset < length; offset += chunkSize) {
        const report = new Uint8Array(REPORT_SIZE)
        report.set([EVENT_MAGIC, v2 ? TEXT_EVENT_V2 : TEXT_EVENT_V1, id, slot])
        if (v2) {
          const view = new DataView(report.buffer)
          view.setUint16(4, length, true)
          view.setUint16(6, offset, true)
        } else report.set([length, offset], 4)
        report.set(heap.subarray(start + offset, start + Math.min(length, offset + chunkSize)), payload)
        emit(new DataView(report.buffer))
      }
    },
  }
}
