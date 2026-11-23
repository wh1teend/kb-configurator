import type { HidTransport } from '../hid/transport'
import { exchange, uint, word } from './bytes'

/** Device kind and two global auto-mouse options. */
export interface PointerDeviceInfo {
  type: number
  autoMouseLayerEnabled: boolean
  autoPrecisionEnabled: boolean
}

/** Directional keycodes used by pointer modes 9–13. */
export interface PointerCustomKeys { left: number; right: number; up: number; down: number }

/** One of the firmware's 14 pointer mode configurations. */
export interface PointerModeInfo {
  dpi: number
  minDpi: number
  dpiStep: number
  maxDpi: number
  invertX: boolean
  invertY: boolean
  activateOnLayer: number
  customKeys?: PointerCustomKeys
}

/** BastardKB pointer commands multiplexed under Argos 0x0C. */
export class PointerClient {
  constructor(private readonly transport: HidTransport) {}

  async getDeviceInfo(): Promise<PointerDeviceInfo> {
    const data = await this.call(3, 0x04)
    return { type: data.getUint8(3), autoMouseLayerEnabled: data.getUint8(18) !== 0, autoPrecisionEnabled: data.getUint8(19) !== 0 }
  }

  async getModeInfo(mode: number): Promise<PointerModeInfo> {
    const data = await this.call(4, 0x01, uint(mode, 13, 'Pointer mode'))
    const info: PointerModeInfo = {
      dpi: data.getUint16(4, true),
      minDpi: data.getUint16(6, true),
      dpiStep: data.getUint8(8),
      maxDpi: data.getUint16(9, true),
      invertX: data.getUint8(11) !== 0,
      invertY: data.getUint8(12) !== 0,
      activateOnLayer: data.getUint8(21),
    }
    if (mode >= 9) {
      info.customKeys = { left: data.getUint16(13, true), right: data.getUint16(15, true), up: data.getUint16(17, true), down: data.getUint16(19, true) }
    }
    return info
  }

  /** Use the minimum, maximum and step from getModeInfo to choose a supported DPI. */
  async setDpi(mode: number, dpi: number): Promise<void> {
    await this.call(4, 0x02, uint(mode, 13, 'Pointer mode'), ...word(dpi, true))
  }

  async setInvert(mode: number, axis: 0 | 1, enabled: boolean): Promise<void> {
    await this.call(5, 0x03, uint(mode, 13, 'Pointer mode'), uint(axis, 1, 'Pointer axis'), Number(enabled))
  }

  async setAutoMouseLayerEnabled(enabled: boolean): Promise<void> { await this.call(3, 0x05, Number(enabled)) }
  async setAutoPrecisionOnMouseLayerEnabled(enabled: boolean): Promise<void> { await this.call(3, 0x06, Number(enabled)) }

  async setCustomMode(mode: number, { left, right, up, down }: PointerCustomKeys): Promise<void> {
    if (mode < 9) throw new RangeError('Custom pointer modes start at 9')
    await this.call(4, 0x07, uint(mode, 13, 'Pointer mode'), ...word(left, true), ...word(right, true), ...word(up, true), ...word(down, true))
  }

  async setActivateOnLayer(mode: number, layer: number): Promise<void> {
    await this.call(4, 0x08, uint(mode, 13, 'Pointer mode'), layer)
  }

  async getAutoMouseTime(): Promise<number> { return (await this.call(3, 0x09)).getUint16(3) }
  async setAutoMouseTime(time: number): Promise<void> { await this.call(3, 0x0a, ...word(time)) }

  private call(headerLength: number, ...bytes: number[]): Promise<DataView> {
    return exchange(this.transport, headerLength, [0x90, 0x0c, ...bytes])
  }
}
