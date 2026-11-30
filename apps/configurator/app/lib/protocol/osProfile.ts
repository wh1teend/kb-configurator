import {
  HOST_OS_IOS, HOST_OS_LINUX, HOST_OS_MACOS, HOST_OS_UNSURE, HOST_OS_WINDOWS, LAYER_STATE_BITS,
  OS_PROFILE_FLAG_ON, OS_PROFILE_KEEP_LAYER, OS_PROFILE_VERSION, VIA_CUSTOM_CHANNEL, VIA_GET_CUSTOM,
  VIA_OS_PROFILE, VIA_OS_PROFILE_INFO, VIA_OS_PROFILE_REAPPLY, VIA_SET_CUSTOM,
} from '../../generated/protocol'
import type { HidTransport } from '../hid/transport'
import { exchange, uint } from './bytes'

/** QMK's detected host OS identifiers. */
export enum HostOs {
  Unsure = HOST_OS_UNSURE, Linux = HOST_OS_LINUX, Windows = HOST_OS_WINDOWS, MacOS = HOST_OS_MACOS, IOS = HOST_OS_IOS,
}

/** Host-detection status; applied indicates that an enabled profile is in effect; osKeys that OS_* shortcut keycodes work. */
export interface OsProfileInfo { version: number; detectedOs: HostOs; applied: boolean; osKeys: boolean }

/** One stored profile; a null default layer keeps the keyboard's current default. */
export interface OsProfile { enabled: boolean; swapCtrlGui: boolean; defaultLayer: number | null }

/** VIA channel 0 access to host operating-system profiles. */
export class OsProfileClient {
  constructor(private readonly transport: HidTransport, private readonly maxLayers: number = LAYER_STATE_BITS) {}

  async info(): Promise<OsProfileInfo> {
    const reply = await exchange(this.transport, 3, [VIA_GET_CUSTOM, VIA_CUSTOM_CHANNEL, VIA_OS_PROFILE_INFO])
    const version = reply.getUint8(3)
    if (version !== OS_PROFILE_VERSION) throw new Error('Unsupported OS profile protocol')
    return {
      version,
      detectedOs: uint(reply.getUint8(4), HostOs.IOS, 'Detected host OS'),
      applied: Boolean(uint(reply.getUint8(5), OS_PROFILE_FLAG_ON, 'OS profile applied')),
      osKeys: Boolean(uint(reply.getUint8(6), OS_PROFILE_FLAG_ON, 'OS shortcut keycodes')),
    }
  }

  async getProfile(os: HostOs): Promise<OsProfile> {
    uint(os, HostOs.IOS, 'Host OS')
    const reply = await exchange(this.transport, 4, [VIA_GET_CUSTOM, VIA_CUSTOM_CHANNEL, VIA_OS_PROFILE, os])
    const layer = reply.getUint8(6)
    return {
      enabled: Boolean(uint(reply.getUint8(4), OS_PROFILE_FLAG_ON, 'OS profile enabled')),
      swapCtrlGui: Boolean(uint(reply.getUint8(5), OS_PROFILE_FLAG_ON, 'OS profile Ctrl/GUI swap')),
      defaultLayer: layer === OS_PROFILE_KEEP_LAYER ? null : uint(layer, this.maxLayers - 1, 'OS profile default layer'),
    }
  }

  async setProfile(os: HostOs, config: OsProfile): Promise<void> {
    uint(os, HostOs.IOS, 'Host OS')
    const layer = config.defaultLayer === null ? OS_PROFILE_KEEP_LAYER : uint(config.defaultLayer, this.maxLayers - 1, 'OS profile default layer')
    await exchange(this.transport, 4, [VIA_SET_CUSTOM, VIA_CUSTOM_CHANNEL, VIA_OS_PROFILE, os, Number(config.enabled), Number(config.swapCtrlGui), layer])
  }

  async reapply(): Promise<void> {
    await exchange(this.transport, 3, [VIA_SET_CUSTOM, VIA_CUSTOM_CHANNEL, VIA_OS_PROFILE_REAPPLY])
  }
}
