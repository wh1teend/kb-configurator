import type { HidTransport } from '../hid/transport'
import { exchange, uint, word } from './bytes'

/** Argos version, feature capacities and boot configuration reported by the keyboard. */
export interface ArgosKbInfo {
  protocolVersion: number
  tapDanceCount: number
  comboCount: number
  comboKeyCount: number
  /** Argos RGB storage layers, independent of visible VIA layers. */
  rgbLayerCount: number
  themeId: number
  keycodesVersion: string
  welcomeShown: boolean
  tappingTerm: number
  comboTerm: number
  pointingSide: 'left' | 'right'
}

/** A combo's result and its ordered keys, zero-padded on the wire. */
export interface ArgosComboDefinition { result: number; keys: readonly number[] }
/** A stored combo including the firmware's runtime enabled flag. */
export interface ArgosCombo extends ArgosComboDefinition { enabled: boolean }

/** Four tap dance actions in wire order. */
export interface ArgosTapDanceActions { onTap: number; onHold: number; onDoubleTap: number; onTapHold: number }
/** The four actions and the raw tapping term (zero uses the firmware default). */
export interface ArgosTapDance extends ArgosTapDanceActions { tappingTerm: number }
/** Result of assigning a dance action directly to a matrix position. */
export interface ArgosTapDanceAssignment extends ArgosTapDanceActions { index: number; assignedKeycode: number }

/** Per-layer LED override and its independent color channels. */
export interface ArgosLed { r: number; g: number; b: number; passthrough: boolean; on: boolean; custom: boolean }

/** Argos 0x0007 keyboard settings layered on the VIA Raw HID interface. */
export class ArgosClient {
  private comboCount = 24
  private comboKeyCount = 4
  private tapDanceCount = 50

  constructor(
    private readonly transport: HidTransport,
    private readonly ledCount?: number,
    private readonly matrix?: { layers: number; rows: number; cols: number },
    private readonly rgbLayerCount = 10,
  ) {}

  /** Return a new client with the same detected capacities and a fixed LED stride. */
  withLedCount(ledCount: number | undefined): ArgosClient {
    const client = new ArgosClient(this.transport, ledCount, this.matrix, this.rgbLayerCount)
    client.comboCount = this.comboCount
    client.comboKeyCount = this.comboKeyCount
    client.tapDanceCount = this.tapDanceCount
    return client
  }

  async getKbInfo(): Promise<ArgosKbInfo> {
    const data = await this.call(2, 0x01)
    const info: ArgosKbInfo = {
      protocolVersion: data.getUint16(2),
      tapDanceCount: data.getUint8(4),
      comboCount: data.getUint8(5),
      comboKeyCount: data.getUint8(6),
      rgbLayerCount: this.rgbLayerCount,
      themeId: data.getUint8(7),
      keycodesVersion: `${data.getUint8(8)}.${data.getUint8(9)}.${data.getUint8(10)}`,
      welcomeShown: data.getUint8(11) !== 0,
      tappingTerm: data.getUint16(12),
      comboTerm: data.getUint16(14),
      pointingSide: data.getUint8(16) ? 'left' : 'right',
    }
    this.comboCount = info.comboCount
    this.comboKeyCount = uint(info.comboKeyCount, 12, 'Combo key capacity')
    this.tapDanceCount = info.tapDanceCount
    return info
  }

  async getCombo(index: number): Promise<ArgosCombo> {
    const data = await this.call(3, 0x02, uint(index, this.comboCount - 1, 'Combo index'))
    const keys = Array.from({ length: this.comboKeyCount }, (_, i) => data.getUint16(8 + i * 2, true))
    return { enabled: data.getUint8(3) !== 0, result: data.getUint16(4, true), keys }
  }

  async setCombo(index: number, { result, keys }: ArgosComboDefinition): Promise<void> {
    uint(index, this.comboCount - 1, 'Combo index')
    if (keys.length > this.comboKeyCount) throw new RangeError(`A combo can contain at most ${this.comboKeyCount} keys`)
    const packet = [0x0e, index, ...word(result)]
    for (let i = 0; i < this.comboKeyCount; i++) packet.push(...word(keys[i] ?? 0))
    await this.call(3, ...packet)
  }

  async getTapDance(index: number): Promise<ArgosTapDance> {
    const data = await this.call(3, 0x07, uint(index, this.tapDanceCount - 1, 'Tap dance index'))
    return { ...tapDanceActions(data, 3, true), tappingTerm: data.getUint16(11, true) }
  }

  async setTapDance(index: number, { onTap, onHold, onDoubleTap, onTapHold, tappingTerm }: ArgosTapDance): Promise<void> {
    await this.call(3, 0x08, uint(index, this.tapDanceCount - 1, 'Tap dance index'),
      ...word(onTap), ...word(onHold), ...word(onDoubleTap), ...word(onTapHold), ...word(tappingTerm, true))
  }

  /** Assign a dance action at a key. New assignments require a free dance slot. */
  async setTapDanceKeycode(layer: number, row: number, col: number, keycode: number, action: number): Promise<ArgosTapDanceAssignment> {
    uint(layer, (this.matrix?.layers ?? 256) - 1, 'Layer')
    uint(row, (this.matrix?.rows ?? 256) - 1, 'Row')
    uint(col, (this.matrix?.cols ?? 256) - 1, 'Column')
    const codeBytes = word(keycode)
    uint(action, 3, 'Tap dance action')
    const current = (await exchange(this.transport, 4, [0x04, layer, row, col])).getUint16(4)
    if (current < 0x5700 || current >= 0x5700 + this.tapDanceCount) {
      let index = 0
      for (; index < this.tapDanceCount; index++) {
        const tap = await this.getTapDance(index)
        if (!tap.onTap && !tap.onHold && !tap.onDoubleTap && !tap.onTapHold) break
      }
      if (index === this.tapDanceCount) throw new Error('No free tap dance slot')
    }
    const data = await this.call(2, 0x13, layer, row, col, ...codeBytes, action)
    return { index: data.getUint8(2), assignedKeycode: data.getUint16(3), ...tapDanceActions(data, 5, false) }
  }

  async setTheme(themeId: number): Promise<void> { await this.call(2, 0x06, themeId) }
  async setWelcomeMessageDisplayed(shown: boolean): Promise<void> { await this.call(2, 0x10, Number(shown)) }
  async setGlobalTappingTerm(term: number): Promise<void> { await this.call(2, 0x11, ...word(term)) }
  async setGlobalComboTerm(term: number): Promise<void> { await this.call(2, 0x12, ...word(term)) }
  async getFlowTapTerm(): Promise<number> { return (await this.call(3, 0x1a, 0x01)).getUint16(3) }
  async setFlowTapTerm(term: number): Promise<void> { await this.call(3, 0x1a, 0x02, ...word(term)) }
  async getQuickTapTerm(): Promise<number> { return (await this.call(3, 0x1a, 0x03)).getUint16(3) }
  async setQuickTapTerm(term: number): Promise<void> { await this.call(3, 0x1a, 0x04, ...word(term)) }

  async getLed(layer: number, index: number, offset = 0): Promise<ArgosLed> {
    this.checkLedAddress(layer, index, offset)
    const data = await this.call(2, 0x14, layer, index, offset)
    return {
      r: data.getUint8(2),
      g: data.getUint8(3),
      b: data.getUint8(4),
      passthrough: data.getUint8(5) !== 0,
      on: data.getUint8(6) !== 0,
      custom: data.getUint8(7) !== 0,
    }
  }

  async setLed(layer: number, index: number, led: ArgosLed, offset = 0): Promise<void> {
    this.checkLedAddress(layer, index, offset)
    await this.call(13, 0x15, layer, 0, 0, led.r, led.g, led.b, Number(led.passthrough), Number(led.on), Number(led.custom), offset, index)
  }

  private checkLedAddress(layer: number, index: number, offset: number) {
    const ledCount = this.ledCount
    if (ledCount === undefined) {
      throw new Error(this.matrix
        ? 'Confirm the keyboard hardware to resolve the Argos LED stride'
        : 'LED addressing requires a known Argos LED stride')
    }
    if (!ledCount) throw new Error('Keyboard has no Argos LED matrix')
    uint(layer, this.rgbLayerCount - 1, 'RGB layer')
    uint(offset, ledCount - 1, 'LED offset')
    uint(index, ledCount - 1 - offset, 'LED index')
  }

  private call(headerLength: number, ...bytes: number[]): Promise<DataView> {
    return exchange(this.transport, headerLength, [0x90, ...bytes])
  }
}

function tapDanceActions(data: DataView, offset: number, littleEndian: boolean): ArgosTapDanceActions {
  return {
    onTap: data.getUint16(offset, littleEndian),
    onHold: data.getUint16(offset + 2, littleEndian),
    onDoubleTap: data.getUint16(offset + 4, littleEndian),
    onTapHold: data.getUint16(offset + 6, littleEndian),
  }
}
