import { REPORT_SIZE } from '../hid/types'
import { uint } from '../protocol/bytes'
import { TEXT_SLOT_CHUNK_SIZE, TEXT_SLOT_COUNT, TEXT_SLOT_MAX_LEN } from '../protocol/textSlots'

/** Model firmware staging, compaction and activation packets for both text slot versions. */
export function simulateTextSlots(emit: (data: DataView) => void, version: 1 | 2, heapSize: number) {
  const slotCount = version === 2 ? TEXT_SLOT_COUNT : 32
  const maxLen = version === 2 ? TEXT_SLOT_MAX_LEN : 126
  const chunkSize = version === 2 ? TEXT_SLOT_CHUNK_SIZE : 26
  const payload = version === 2 ? 8 : 6
  const records: { start: number; length: number }[] = Array.from({ length: slotCount }, () => ({ start: 0, length: 0 }))
  const heap = new Uint8Array(version === 2 ? heapSize : slotCount * maxLen)
  const legacyStage = version === 1 ? new Uint8Array(maxLen) : undefined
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
      if (cmd === 0x08 && value === 0x70) {
        report.set([version, slotCount & 0xff], 3)
        if (version === 2) {
          view.setUint16(5, maxLen, true)
          view.setUint16(7, heap.length - used, true)
          view.setUint16(9, heap.length, true)
        } else report[5] = maxLen
        return true
      }
      const record = records[slot]
      if (!record) return false
      const offset = version === 2 ? view.getUint16(4, true) : view.getUint8(4)
      if (cmd === 0x08 && value === 0x71) {
        if (offset > record.length) return false
        if (version === 2) view.setUint16(6, record.length, true)
        else report[5] = record.length
        report.fill(0, payload)
        report.set(heap.subarray(record.start + offset, record.start + Math.min(record.length, offset + chunkSize)), payload)
        return true
      }
      const total = version === 2 ? view.getUint16(6, true) : view.getUint8(5)
      if (cmd !== 0x07 || value !== 0x72 || total > maxLen || (offset !== 0 && offset >= total)) return false
      if (offset === 0) {
        stage = undefined
        if (version === 2 && total > heap.length - used) {
          report[3] = 0xfe
          return false
        }
        stage = { slot, start: version === 2 ? reserve(total) : slot * maxLen, total, next: 0 }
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
      if (!length && version === 1) return
      const id = eventId
      eventId = (eventId + 1) & 0xff
      for (let offset = 0; offset < length; offset += chunkSize) {
        const report = new Uint8Array(REPORT_SIZE)
        report.set([0xa7, version === 2 ? 0x55 : 0x54, id, slot])
        if (version === 2) {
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
