import {
  OS_PROFILE_COUNT, OS_PROFILE_FLAG_ON, OS_PROFILE_KEEP_LAYER, OS_PROFILE_VERSION,
  TAP_HOLD_FEATURE_MASK, TAP_HOLD_GLOBAL_MASK, TAP_HOLD_GLOBAL_SIZE, TAP_HOLD_KEY_MASK, TAP_HOLD_KEY_SIZE,
  TAP_HOLD_OVERRIDE_CHORDAL_SHIFT, TAP_HOLD_OVERRIDE_HOLD_OTHER_SHIFT, TAP_HOLD_OVERRIDE_MASK,
  TAP_HOLD_OVERRIDE_PERMISSIVE_SHIFT, TAP_HOLD_VERSION, VIA_GET_CUSTOM, VIA_OS_PROFILE, VIA_OS_PROFILE_INFO,
  VIA_OS_PROFILE_REAPPLY, VIA_SET_CUSTOM, VIA_TAP_HOLD_GLOBAL, VIA_TAP_HOLD_INFO, VIA_TAP_HOLD_KEY, VIA_TAP_HOLD_RESET,
} from '../../generated/protocol'
import type { HostOs, OsProfile } from '../protocol/osProfile'

/** Model Tap-hold v1's EEPROM records without emulating the QMK key scanner. */
export function simulateTapHold(rows: number, cols: number, inherited: () => { flags: number; quick: number; flow: number }) {
  let global: Uint8Array | undefined
  const keys = new Uint8Array(rows * cols * TAP_HOLD_KEY_SIZE)
  return (report: Uint8Array<ArrayBuffer>) => {
    const [command, , id, row = 0, col = 0, flags = 0] = report
    switch (id) {
      case VIA_TAP_HOLD_INFO:
        if (command !== VIA_GET_CUSTOM) return false
        report.set([TAP_HOLD_VERSION, rows, cols, TAP_HOLD_FEATURE_MASK], 3)
        return true
      case VIA_TAP_HOLD_GLOBAL:
        if (command === VIA_GET_CUSTOM) {
          if (global) report.set(global, 3)
          else {
            const { flags, quick, flow } = inherited()
            report.set([TAP_HOLD_VERSION, flags, 0, 0, quick & 255, quick >>> 8, flow & 255, flow >>> 8], 3)
          }
        } else if (command === VIA_SET_CUSTOM && row === TAP_HOLD_VERSION && col <= TAP_HOLD_GLOBAL_MASK) global = report.slice(3, 3 + TAP_HOLD_GLOBAL_SIZE)
        else return false
        return true
      case VIA_TAP_HOLD_KEY: {
        if (row >= rows || col >= cols) return false
        const offset = (row * cols + col) * TAP_HOLD_KEY_SIZE
        if (command === VIA_GET_CUSTOM) report.set(keys.subarray(offset, offset + TAP_HOLD_KEY_SIZE), 5)
        else if (command === VIA_SET_CUSTOM && flags <= TAP_HOLD_KEY_MASK &&
          ((flags >> TAP_HOLD_OVERRIDE_PERMISSIVE_SHIFT) & TAP_HOLD_OVERRIDE_MASK) !== TAP_HOLD_OVERRIDE_MASK &&
          ((flags >> TAP_HOLD_OVERRIDE_HOLD_OTHER_SHIFT) & TAP_HOLD_OVERRIDE_MASK) !== TAP_HOLD_OVERRIDE_MASK &&
          ((flags >> TAP_HOLD_OVERRIDE_CHORDAL_SHIFT) & TAP_HOLD_OVERRIDE_MASK) !== TAP_HOLD_OVERRIDE_MASK) {
          keys.set(report.subarray(5, 5 + TAP_HOLD_KEY_SIZE), offset)
        } else return false
        return true
      }
      case VIA_TAP_HOLD_RESET:
        if (command !== VIA_SET_CUSTOM) return false
        keys.fill(0)
        return true
      default: return false
    }
  }
}

/** Model OS profile persistence independently from the profile currently applied. */
export function simulateOsProfiles(layers: number, detectedOs: HostOs, applyDefaultLayer: (layer: number | null) => void) {
  const profiles: OsProfile[] = Array.from({ length: OS_PROFILE_COUNT }, () => ({ enabled: false, swapCtrlGui: false, defaultLayer: null }))
  let applied = false
  return (report: Uint8Array<ArrayBuffer>) => {
    const [command, , id, os = 0, enabled = 0, swap = 0, layer = 0] = report
    switch (id) {
      case VIA_OS_PROFILE_INFO:
        if (command !== VIA_GET_CUSTOM) return false
        report.set([OS_PROFILE_VERSION, detectedOs, Number(applied), OS_PROFILE_FLAG_ON], 3)
        return true
      case VIA_OS_PROFILE: {
        const profile = profiles[os]
        if (!profile) return false
        if (command === VIA_GET_CUSTOM) report.set([Number(profile.enabled), Number(profile.swapCtrlGui), profile.defaultLayer ?? OS_PROFILE_KEEP_LAYER], 4)
        else if (command === VIA_SET_CUSTOM && enabled <= OS_PROFILE_FLAG_ON && swap <= OS_PROFILE_FLAG_ON && (layer === OS_PROFILE_KEEP_LAYER || layer < layers)) {
          profiles[os] = { enabled: Boolean(enabled), swapCtrlGui: Boolean(swap), defaultLayer: layer === OS_PROFILE_KEEP_LAYER ? null : layer }
        } else return false
        return true
      }
      case VIA_OS_PROFILE_REAPPLY: {
        if (command !== VIA_SET_CUSTOM) return false
        const profile = profiles[detectedOs]!
        applied = profile.enabled
        applyDefaultLayer(applied ? profile.defaultLayer : null)
        return true
      }
      default: return false
    }
  }
}
