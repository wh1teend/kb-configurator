import type { HidTransport } from '../hid/transport'
import { exchange, uint, word } from './bytes'

/** Feature bits reported by Tap-hold INFO. */
export enum TapHoldFeature {
  ChordalHold = 1, PermissiveHold = 2, HoldOnOtherKeyPress = 4, FlowTap = 8,
  TappingTerm = 16, QuickTapTerm = 32,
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
    const reply = await exchange(this.transport, 3, [0x08, 0, 0x78])
    const info = { version: reply.getUint8(3), rows: reply.getUint8(4), cols: reply.getUint8(5), supported: reply.getUint8(6) }
    if (info.version !== 1 || !info.rows || !info.cols || info.supported & ~0x3f) {
      throw new Error('Unsupported Tap-hold protocol or invalid capabilities')
    }
    return this.capabilities = Object.freeze(info)
  }

  async getGlobal(): Promise<TapHoldGlobal> {
    const reply = await exchange(this.transport, 3, [0x08, 0, 0x79])
    if (reply.getUint8(3) !== 1) throw new Error('Unsupported Tap-hold global version')
    const flags = uint(reply.getUint8(4), 0xf, 'Tap-hold flags')
    return {
      chordalHold: Boolean(flags & TapHoldFeature.ChordalHold),
      permissiveHold: Boolean(flags & TapHoldFeature.PermissiveHold),
      holdOnOtherKeyPress: Boolean(flags & TapHoldFeature.HoldOnOtherKeyPress),
      flowTap: Boolean(flags & TapHoldFeature.FlowTap),
      tappingTerm: reply.getUint16(5, true), quickTapTerm: reply.getUint16(7, true), flowTapTerm: reply.getUint16(9, true),
    }
  }

  async setGlobal(config: TapHoldGlobal): Promise<void> {
    const flags = Number(config.chordalHold) | Number(config.permissiveHold) << 1 |
      Number(config.holdOnOtherKeyPress) << 2 | Number(config.flowTap) << 3
    await exchange(this.transport, 3, [0x07, 0, 0x79, 1, flags, ...word(config.tappingTerm, true),
      ...word(config.quickTapTerm, true), ...word(config.flowTapTerm, true)])
  }

  async getKey(row: number, col: number): Promise<TapHoldKey> {
    await this.checkPosition(row, col)
    const reply = await exchange(this.transport, 5, [0x08, 0, 0x7a, row, col])
    const flags = uint(reply.getUint8(5), 0x3f, 'Tap-hold key flags')
    const [permissiveHold, holdOnOtherKeyPress, chordalHold] = [0, 2, 4].map(shift => overrides[(flags >> shift) & 3])
    if (!permissiveHold || !holdOnOtherKeyPress || !chordalHold) throw new Error('Invalid Tap-hold key override')
    return { permissiveHold, holdOnOtherKeyPress, chordalHold, tappingTerm: reply.getUint16(6, true) }
  }

  async setKey(row: number, col: number, config: TapHoldKey): Promise<void> {
    await this.checkPosition(row, col)
    const permissive = uint(overrides.indexOf(config.permissiveHold), 2, 'Permissive hold override')
    const hold = uint(overrides.indexOf(config.holdOnOtherKeyPress), 2, 'Hold on other key press override')
    const chordal = uint(overrides.indexOf(config.chordalHold), 2, 'Chordal hold override')
    await exchange(this.transport, 5, [0x07, 0, 0x7a, row, col, permissive | hold << 2 | chordal << 4, ...word(config.tappingTerm, true)])
  }

  async resetKeys(): Promise<void> {
    await exchange(this.transport, 3, [0x07, 0, 0x7b])
  }

  private async checkPosition(row: number, col: number): Promise<void> {
    const { rows, cols } = await this.info()
    uint(row, rows - 1, 'Tap-hold row')
    uint(col, cols - 1, 'Tap-hold column')
  }
}
