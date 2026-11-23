import { REPORT_SIZE } from '../hid/types'
import { uint } from '../protocol/bytes'
import { TEXT_SLOT_CHUNK_SIZE, TEXT_SLOT_COUNT, TEXT_SLOT_MAX_LEN } from '../protocol/textSlots'

/** Model the version 1 text slot EEPROM records, staging buffer, and key events. */
export function simulateTextSlots(emit: (data: DataView) => void) {
  const slots = Array.from({ length: TEXT_SLOT_COUNT }, () => new Uint8Array(0))
  let stage: { slot: number; bytes: Uint8Array<ArrayBuffer>; nextOffset: number } | undefined
  let eventId = 0

  return {
    command(report: Uint8Array): boolean {
      const [cmd, , value, slot = 0, offset = 0, totalLen = 0] = report
      if (cmd === 0x08 && value === 0x70) {
        report.set([1, TEXT_SLOT_COUNT, TEXT_SLOT_MAX_LEN], 3)
        return true
      }
      if (slot >= TEXT_SLOT_COUNT) return false
      if (cmd === 0x08 && value === 0x71) {
        const text = slots[slot]!
        if (offset > text.length) return false
        report[5] = text.length
        report.fill(0, 6)
        report.set(text.subarray(offset, offset + TEXT_SLOT_CHUNK_SIZE), 6)
        return true
      }
      if (cmd !== 0x07 || value !== 0x72 || totalLen > TEXT_SLOT_MAX_LEN || offset > totalLen) return false
      if (offset === 0) stage = { slot, bytes: new Uint8Array(totalLen), nextOffset: 0 }
      if (!stage || stage.slot !== slot || stage.bytes.length !== totalLen || stage.nextOffset !== offset) return false
      stage.bytes.set(report.subarray(6, 6 + Math.min(TEXT_SLOT_CHUNK_SIZE, totalLen - offset)), offset)
      stage.nextOffset += TEXT_SLOT_CHUNK_SIZE
      if (stage.nextOffset >= totalLen) {
        slots[slot] = stage.bytes
        stage = undefined
      }
      return true
    },

    press(slot: number): void {
      const bytes = slots[uint(slot, TEXT_SLOT_COUNT - 1, 'Text slot')]!
      if (!bytes.length) return
      const id = eventId
      eventId = (eventId + 1) & 0xff
      for (let offset = 0; offset < bytes.length; offset += TEXT_SLOT_CHUNK_SIZE) {
        const report = new Uint8Array(REPORT_SIZE)
        report.set([0xa7, 0x54, id, slot, bytes.length, offset])
        report.set(bytes.subarray(offset, offset + TEXT_SLOT_CHUNK_SIZE), 6)
        emit(new DataView(report.buffer))
      }
    },
  }
}
