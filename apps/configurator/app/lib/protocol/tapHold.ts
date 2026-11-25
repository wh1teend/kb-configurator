import {
  TAP_HOLD_CHORDAL, TAP_HOLD_FEATURE_MASK, TAP_HOLD_FLOW, TAP_HOLD_GLOBAL_FLOW_SHIFT,
  TAP_HOLD_GLOBAL_HOLD_OTHER_SHIFT, TAP_HOLD_GLOBAL_MASK, TAP_HOLD_GLOBAL_PERMISSIVE_SHIFT, TAP_HOLD_HOLD_OTHER,
  TAP_HOLD_KEY_MASK, TAP_HOLD_OVERRIDE_CHORDAL_SHIFT, TAP_HOLD_OVERRIDE_HOLD_OTHER_SHIFT,
  TAP_HOLD_OVERRIDE_MASK, TAP_HOLD_OVERRIDE_OFF, TAP_HOLD_OVERRIDE_PERMISSIVE_SHIFT, TAP_HOLD_PERMISSIVE,
  TAP_HOLD_QUICK_TAP_TERM, TAP_HOLD_TAPPING_TERM, TAP_HOLD_VERSION, VIA_CUSTOM_CHANNEL, VIA_GET_CUSTOM,
  VIA_SET_CUSTOM, VIA_TAP_HOLD_GLOBAL, VIA_TAP_HOLD_INFO, VIA_TAP_HOLD_KEY, VIA_TAP_HOLD_RESET,
} from '../../generated/protocol'
import type { HidTransport } from '../hid/transport'
import { exchange, uint, word } from './bytes'

/** Feature bits reported by Tap-hold INFO. */
export enum TapHoldFeature {
  ChordalHold = TAP_HOLD_CHORDAL, PermissiveHold = TAP_HOLD_PERMISSIVE, HoldOnOtherKeyPress = TAP_HOLD_HOLD_OTHER,
  FlowTap = TAP_HOLD_FLOW, TappingTerm = TAP_HOLD_TAPPING_TERM, QuickTapTerm = TAP_HOLD_QUICK_TAP_TERM,
}

/** Matrix scope and supported tuning features. */
export interface TapHoldInfo { version: number; rows: number; cols: number; supported: number }

/** Global options; zero tapping term inherits, zero quick/flow terms disable. */
export interface TapHoldGlobal {
  chordalHold: boolean
  permissiveHold: boolean
  holdOnOtherKeyPress: boolean
  flowTap: boolean
  tappingTerm: number
  quickTapTerm: number
  flowTapTerm: number
}

/** One position's independent override of a global hold behavior. */
export type TapHoldOverride = 'inherit' | 'on' | 'off'

/** Per-position overrides; a tapping term of zero inherits the global term. */
export interface TapHoldKey {
  permissiveHold: TapHoldOverride
  holdOnOtherKeyPress: TapHoldOverride
  chordalHold: TapHoldOverride
  tappingTerm: number
}

const overrides = ['inherit', 'on', 'off'] as const

/** VIA channel 0 access to persistent tap-hold tuning. */
export class TapHoldClient {
  private capabilities?: TapHoldInfo
  constructor(private readonly transport: HidTransport) {}

  async info(): Promise<TapHoldInfo> {
    if (this.capabilities) return this.capabilities
    const reply = await exchange(this.transport, 3, [VIA_GET_CUSTOM, VIA_CUSTOM_CHANNEL, VIA_TAP_HOLD_INFO])
    const info = { version: reply.getUint8(3), rows: reply.getUint8(4), cols: reply.getUint8(5), supported: reply.getUint8(6) }
    if (info.version !== TAP_HOLD_VERSION || !info.rows || !info.cols || info.supported & ~TAP_HOLD_FEATURE_MASK) {
      throw new Error('Unsupported Tap-hold protocol or invalid capabilities')
    }
    return this.capabilities = Object.freeze(info)
  }

  async getGlobal(): Promise<TapHoldGlobal> {
    const reply = await exchange(this.transport, 3, [VIA_GET_CUSTOM, VIA_CUSTOM_CHANNEL, VIA_TAP_HOLD_GLOBAL])
    if (reply.getUint8(3) !== TAP_HOLD_VERSION) throw new Error('Unsupported Tap-hold global version')
    const flags = uint(reply.getUint8(4), TAP_HOLD_GLOBAL_MASK, 'Tap-hold flags')
    return {
      chordalHold: Boolean(flags & TapHoldFeature.ChordalHold),
      permissiveHold: Boolean(flags & TapHoldFeature.PermissiveHold),
      holdOnOtherKeyPress: Boolean(flags & TapHoldFeature.HoldOnOtherKeyPress),
      flowTap: Boolean(flags & TapHoldFeature.FlowTap),
      tappingTerm: reply.getUint16(5, true), quickTapTerm: reply.getUint16(7, true), flowTapTerm: reply.getUint16(9, true),
    }
  }

  async setGlobal(config: TapHoldGlobal): Promise<void> {
    const flags = Number(config.chordalHold) | Number(config.permissiveHold) << TAP_HOLD_GLOBAL_PERMISSIVE_SHIFT |
      Number(config.holdOnOtherKeyPress) << TAP_HOLD_GLOBAL_HOLD_OTHER_SHIFT | Number(config.flowTap) << TAP_HOLD_GLOBAL_FLOW_SHIFT
    await exchange(this.transport, 3, [VIA_SET_CUSTOM, VIA_CUSTOM_CHANNEL, VIA_TAP_HOLD_GLOBAL, TAP_HOLD_VERSION, flags, ...word(config.tappingTerm, true),
      ...word(config.quickTapTerm, true), ...word(config.flowTapTerm, true)])
  }

  async getKey(row: number, col: number): Promise<TapHoldKey> {
    await this.checkPosition(row, col)
    const reply = await exchange(this.transport, 5, [VIA_GET_CUSTOM, VIA_CUSTOM_CHANNEL, VIA_TAP_HOLD_KEY, row, col])
    const flags = uint(reply.getUint8(5), TAP_HOLD_KEY_MASK, 'Tap-hold key flags')
    const [permissiveHold, holdOnOtherKeyPress, chordalHold] = [
      TAP_HOLD_OVERRIDE_PERMISSIVE_SHIFT, TAP_HOLD_OVERRIDE_HOLD_OTHER_SHIFT, TAP_HOLD_OVERRIDE_CHORDAL_SHIFT,
    ].map(shift => overrides[(flags >> shift) & TAP_HOLD_OVERRIDE_MASK])
    if (!permissiveHold || !holdOnOtherKeyPress || !chordalHold) throw new Error('Invalid Tap-hold key override')
    return { permissiveHold, holdOnOtherKeyPress, chordalHold, tappingTerm: reply.getUint16(6, true) }
  }

  async setKey(row: number, col: number, config: TapHoldKey): Promise<void> {
    await this.checkPosition(row, col)
    const permissive = uint(overrides.indexOf(config.permissiveHold), TAP_HOLD_OVERRIDE_OFF, 'Permissive hold override')
    const hold = uint(overrides.indexOf(config.holdOnOtherKeyPress), TAP_HOLD_OVERRIDE_OFF, 'Hold on other key press override')
    const chordal = uint(overrides.indexOf(config.chordalHold), TAP_HOLD_OVERRIDE_OFF, 'Chordal hold override')
    const flags = permissive << TAP_HOLD_OVERRIDE_PERMISSIVE_SHIFT | hold << TAP_HOLD_OVERRIDE_HOLD_OTHER_SHIFT | chordal << TAP_HOLD_OVERRIDE_CHORDAL_SHIFT
    await exchange(this.transport, 5, [VIA_SET_CUSTOM, VIA_CUSTOM_CHANNEL, VIA_TAP_HOLD_KEY, row, col, flags, ...word(config.tappingTerm, true)])
  }

  async resetKeys(): Promise<void> {
    await exchange(this.transport, 3, [VIA_SET_CUSTOM, VIA_CUSTOM_CHANNEL, VIA_TAP_HOLD_RESET])
  }

  private async checkPosition(row: number, col: number): Promise<void> {
    const { rows, cols } = await this.info()
    uint(row, rows - 1, 'Tap-hold row')
    uint(col, cols - 1, 'Tap-hold column')
  }
}
