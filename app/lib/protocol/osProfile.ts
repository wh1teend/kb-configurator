import type { HidTransport } from '../hid/transport'
import { exchange, uint } from './bytes'

/** QMK's detected host OS identifiers. */
export enum HostOs { Unsure = 0, Linux = 1, Windows = 2, MacOS = 3, IOS = 4 }

/** Host-detection status; applied indicates that an enabled profile is in effect. */
export interface OsProfileInfo { version: number; detectedOs: HostOs; applied: boolean }

/** One stored profile; a null default layer keeps the keyboard's current default. */
export interface OsProfile { enabled: boolean; swapCtrlGui: boolean; defaultLayer: number | null }

/** VIA channel 0 access to host operating-system profiles. */
export class OsProfileClient {
  constructor(private readonly transport: HidTransport, private readonly maxLayers = 32) {}

  async info(): Promise<OsProfileInfo> {
    const reply = await exchange(this.transport, 3, [0x08, 0, 0x7c])
    const version = reply.getUint8(3)
    if (version !== 1) throw new Error('Unsupported OS profile protocol')
    return {
      version,
      detectedOs: uint(reply.getUint8(4), HostOs.IOS, 'Detected host OS'),
      applied: Boolean(uint(reply.getUint8(5), 1, 'OS profile applied')),
    }
  }

  async getProfile(os: HostOs): Promise<OsProfile> {
    uint(os, HostOs.IOS, 'Host OS')
    const reply = await exchange(this.transport, 4, [0x08, 0, 0x7d, os])
    const layer = reply.getUint8(6)
    return {
      enabled: Boolean(uint(reply.getUint8(4), 1, 'OS profile enabled')),
      swapCtrlGui: Boolean(uint(reply.getUint8(5), 1, 'OS profile Ctrl/GUI swap')),
      defaultLayer: layer === 0xff ? null : uint(layer, this.maxLayers - 1, 'OS profile default layer'),
    }
  }

  async setProfile(os: HostOs, config: OsProfile): Promise<void> {
    uint(os, HostOs.IOS, 'Host OS')
    const layer = config.defaultLayer === null ? 0xff : uint(config.defaultLayer, this.maxLayers - 1, 'OS profile default layer')
    await exchange(this.transport, 4, [0x07, 0, 0x7d, os, Number(config.enabled), Number(config.swapCtrlGui), layer])
  }

  async reapply(): Promise<void> {
    await exchange(this.transport, 3, [0x07, 0, 0x7e])
  }
}
