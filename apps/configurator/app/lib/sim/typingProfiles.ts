import { HostOs, type OsProfile } from '../protocol/osProfile'

/** Model Tap-hold v1's EEPROM records without emulating the QMK key scanner. */
export function simulateTapHold(rows: number, cols: number, inherited: () => { flags: number; quick: number; flow: number }) {
  let global: Uint8Array | undefined
  const keys = new Uint8Array(rows * cols * 3)
  return (report: Uint8Array<ArrayBuffer>) => {
    const [command, , id, row = 0, col = 0, flags = 0] = report
    switch (id) {
      case 0x78:
        if (command !== 0x08) return false
        report.set([1, rows, cols, 0x3f], 3)
        return true
      case 0x79:
        if (command === 0x08) {
          if (global) report.set(global, 3)
          else {
            const { flags, quick, flow } = inherited()
            report.set([1, flags, 0, 0, quick & 255, quick >>> 8, flow & 255, flow >>> 8], 3)
          }
        } else if (command === 0x07 && row === 1 && col <= 0xf) global = report.slice(3, 11)
        else return false
        return true
      case 0x7a: {
        if (row >= rows || col >= cols) return false
        const offset = (row * cols + col) * 3
        if (command === 0x08) report.set(keys.subarray(offset, offset + 3), 5)
        else if (command === 0x07 && flags <= 0x3f && (flags & 3) !== 3 && (flags & 0xc) !== 0xc && (flags & 0x30) !== 0x30) {
          keys.set(report.subarray(5, 8), offset)
        } else return false
        return true
      }
      case 0x7b:
        if (command !== 0x07) return false
        keys.fill(0)
        return true
      default: return false
    }
  }
}

/** Model OS profile persistence independently from the profile currently applied. */
export function simulateOsProfiles(layers: number, detectedOs: HostOs, applyDefaultLayer: (layer: number | null) => void) {
  const profiles: OsProfile[] = Array.from({ length: HostOs.IOS + 1 }, () => ({ enabled: false, swapCtrlGui: false, defaultLayer: null }))
  let applied = false
  return (report: Uint8Array<ArrayBuffer>) => {
    const [command, , id, os = 0, enabled = 0, swap = 0, layer = 0] = report
    switch (id) {
      case 0x7c:
        if (command !== 0x08) return false
        report.set([1, detectedOs, Number(applied)], 3)
        return true
      case 0x7d: {
        const profile = profiles[os]
        if (!profile) return false
        if (command === 0x08) report.set([Number(profile.enabled), Number(profile.swapCtrlGui), profile.defaultLayer ?? 0xff], 4)
        else if (command === 0x07 && enabled <= 1 && swap <= 1 && (layer === 0xff || layer < layers)) {
          profiles[os] = { enabled: Boolean(enabled), swapCtrlGui: Boolean(swap), defaultLayer: layer === 0xff ? null : layer }
        } else return false
        return true
      }
      case 0x7e: {
        if (command !== 0x07) return false
        const profile = profiles[detectedOs]!
        applied = profile.enabled
        applyDefaultLayer(applied ? profile.defaultLayer : null)
        return true
      }
      default: return false
    }
  }
}
