import { BKBOOT_VIA_CAPABILITY, BKBOOT_VIA_ENTER, BKBOOT_VIA_VALUE, ROM_BOOTSEL_VIA_CAPABILITY, SPLIT_CLONE_VIA_VALUE, VIA_CUSTOM_CHANNEL, VIA_GET_CUSTOM, VIA_SET_CUSTOM } from '../../generated/protocol'
import type { HidTransport } from '../hid/transport'
import { exchange, HidUnsupportedError, uint, word } from './bytes'

/** RGB matrix color is a pair of QMK hue and saturation bytes. */
export interface ViaRgbColor { hue: number; saturation: number }

/** Sender side of split clone on the USB half (firmware modules/wh1teend/split_clone/split_clone.h, report page 0). */
export interface SplitCloneStatus {
  phase: 'start' | 'probe' | 'begin' | 'erase' | 'send' | 'commit' | 'verify' | 'end'
  result: 'running' | 'notNeeded' | 'done' | 'failed'
  ownVersion: number
  /** Version the other half reported; 0 until it answered. */
  peerVersion: number
  sent: number
  total: number
}

const SPLIT_CLONE_PHASES = ['start', 'probe', 'begin', 'erase', 'send', 'commit', 'verify', 'end'] as const
const SPLIT_CLONE_RESULTS = ['running', 'notNeeded', 'done', 'failed'] as const

/** VIA 0x000D keymap, encoder, macro, and RGB matrix commands. */
export class ViaClient {
  private macroQueue = Promise.resolve()

  constructor(private readonly transport: HidTransport) { }

  async getProtocolVersion(): Promise<number> {
    return (await this.call(1, 0x01)).getUint16(1)
  }

  async getLayerCount(): Promise<number> {
    return (await this.call(1, 0x11)).getUint8(1)
  }

  async supportsBkboot(): Promise<boolean> {
    const reply = await this.call(3, VIA_GET_CUSTOM, VIA_CUSTOM_CHANNEL, BKBOOT_VIA_VALUE)
    return BKBOOT_VIA_CAPABILITY.every((byte, i) => reply.getUint8(3 + i) === byte)
  }

  /** Whether this firmware can reboot itself into the RP2040 ROM bootloader. Stock firmware replies unhandled. */
  async supportsBootsel(): Promise<boolean> {
    try {
      const reply = await this.call(3, VIA_GET_CUSTOM, VIA_CUSTOM_CHANNEL, BKBOOT_VIA_VALUE)
      return ROM_BOOTSEL_VIA_CAPABILITY.every((byte, i) => reply.getUint8(3 + i) === byte)
    } catch (error) {
      if (error instanceof HidUnsupportedError) return false
      throw error
    }
  }

  /** The keyboard echoes, then drops off USB about 100 ms later and reappears as its bootloader (bkboot or the ROM). */
  async rebootToBootloader(): Promise<void> {
    await this.call(4, VIA_SET_CUSTOM, VIA_CUSTOM_CHANNEL, BKBOOT_VIA_VALUE, BKBOOT_VIA_ENTER)
  }

  /** Whether and how the USB half is passing its firmware to the other half; null if the firmware lacks split clone. */
  async getSplitCloneStatus(): Promise<SplitCloneStatus | null> {
    let reply: DataView
    try {
      reply = await this.call(3, VIA_GET_CUSTOM, VIA_CUSTOM_CHANNEL, SPLIT_CLONE_VIA_VALUE, 0)
    } catch (error) {
      if (error instanceof HidUnsupportedError) return null
      throw error
    }
    const phase = SPLIT_CLONE_PHASES[reply.getUint8(3)]
    const result = SPLIT_CLONE_RESULTS[reply.getUint8(4)]
    if (!phase || !result) return null
    return {
      phase,
      result,
      ownVersion: reply.getUint32(9, true),
      peerVersion: reply.getUint32(13, true),
      sent: reply.getUint32(17, true),
      total: reply.getUint32(21, true),
    }
  }

  /** Run split clone again from the version probe. */
  async restartSplitClone(): Promise<void> {
    await this.call(4, VIA_SET_CUSTOM, VIA_CUSTOM_CHANNEL, SPLIT_CLONE_VIA_VALUE, 1)
  }

  /** Read switch state by matrix position. An all-up matrix and a locked matrix look identical. */
  async getMatrixState(rows: number, cols: number): Promise<boolean[][]> {
    uint(rows, 256, 'Rows')
    uint(cols, 32, 'Columns')
    if (!rows || !cols) throw new RangeError('Matrix must contain at least one key')
    const bytesPerRow = Math.ceil(cols / 8)
    const rowsPerReport = Math.floor(28 / bytesPerRow)
    const matrix: boolean[][] = []
    for (let offset = 0; offset < rows; offset += rowsPerReport) {
      const data = await this.call(3, 0x02, 0x03, offset)
      const rowCount = Math.min(rowsPerReport, rows - offset)
      for (let row = 0; row < rowCount; row++) {
        const rowEnd = 3 + (row + 1) * bytesPerRow
        matrix.push(Array.from({ length: cols }, (_, col) =>
          (data.getUint8(rowEnd - 1 - (col >> 3)) & (1 << (col & 7))) !== 0,
        ))
      }
    }
    return matrix
  }

  async getKeycode(layer: number, row: number, col: number): Promise<number> {
    return (await this.call(4, 0x04, layer, row, col)).getUint16(4)
  }

  async setKeycode(layer: number, row: number, col: number, keycode: number): Promise<void> {
    await this.call(4, 0x05, layer, row, col, ...word(keycode))
  }

  async resetKeymap(): Promise<void> { await this.call(1, 0x06) }

  getKeymapBuffer(offset: number, length: number): Promise<Uint8Array> {
    return this.readBuffer(0x12, offset, length)
  }

  setKeymapBuffer(offset: number, data: Uint8Array): Promise<void> {
    return this.writeBuffer(0x13, offset, data)
  }

  /** Read a complete matrix layer in row-major order, including empty positions. */
  async getLayer(layer: number, rows: number, cols: number): Promise<Uint16Array> {
    const size = layerSize(rows, cols)
    const bytes = await this.getKeymapBuffer(uint(layer, 255, 'Layer') * size, size)
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
    const keys = new Uint16Array(size / 2)
    for (let i = 0; i < keys.length; i++) keys[i] = view.getUint16(2 * i)
    return keys
  }

  /** Write a complete matrix layer in row-major order. */
  async setLayer(layer: number, rows: number, cols: number, keys: ArrayLike<number>): Promise<void> {
    const size = layerSize(rows, cols)
    if (keys.length !== size / 2) throw new RangeError('Key count must match the matrix size')
    const bytes = new Uint8Array(size)
    const view = new DataView(bytes.buffer)
    for (let i = 0; i < keys.length; i++) view.setUint16(2 * i, uint(keys[i]!, 0xffff, 'Keycode'))
    await this.setKeymapBuffer(uint(layer, 255, 'Layer') * size, bytes)
  }

  async getEncoder(layer: number, index: number, clockwise: boolean): Promise<number> {
    return (await this.call(4, 0x14, layer, index, Number(clockwise))).getUint16(4)
  }

  async setEncoder(layer: number, index: number, clockwise: boolean, keycode: number): Promise<void> {
    await this.call(4, 0x15, layer, index, Number(clockwise), ...word(keycode))
  }

  async getMacroCount(): Promise<number> { return (await this.call(1, 0x0c)).getUint8(1) }
  async getMacroBufferSize(): Promise<number> { return (await this.call(1, 0x0d)).getUint16(1) }
  getMacroBuffer(offset: number, length: number): Promise<Uint8Array> {
    return this.queueMacro(() => this.readBuffer(0x0e, offset, length))
  }

  setMacroBuffer(offset: number, data: Uint8Array): Promise<void> {
    return this.queueMacro(() => this.writeBuffer(0x0f, offset, data))
  }

  resetMacros(): Promise<void> {
    return this.queueMacro(async () => { await this.call(1, 0x10) })
  }

  /** Replace the complete macro buffer, with a write-in-progress marker until all data is committed. */
  writeMacros(data: Uint8Array): Promise<void> {
    return this.queueMacro(async () => {
      const size = await this.getMacroBufferSize()
      if (size < 1 || data.length >= size) throw new RangeError('Macros leave no room for the write marker')
      if (data.length && data[data.length - 1] !== 0) throw new RangeError('Macro stream must end with a NUL')
      const content = new Uint8Array(size - 1)
      content.set(data)
      await this.writeBuffer(0x0f, size - 1, Uint8Array.of(0xff))
      await this.writeBuffer(0x0f, 0, content)
      await this.writeBuffer(0x0f, size - 1, Uint8Array.of(0))
    })
  }

  async getRgbBrightness(): Promise<number> { return (await this.call(3, VIA_GET_CUSTOM, 3, 1)).getUint8(3) }
  async setRgbBrightness(brightness: number): Promise<void> { await this.call(3, VIA_SET_CUSTOM, 3, 1, brightness) }
  async getRgbEffect(): Promise<number> { return (await this.call(3, VIA_GET_CUSTOM, 3, 2)).getUint8(3) }
  async setRgbEffect(effect: number): Promise<void> { await this.call(3, VIA_SET_CUSTOM, 3, 2, effect) }
  async getRgbSpeed(): Promise<number> { return (await this.call(3, VIA_GET_CUSTOM, 3, 3)).getUint8(3) }
  async setRgbSpeed(speed: number): Promise<void> { await this.call(3, VIA_SET_CUSTOM, 3, 3, speed) }

  async getRgbColor(): Promise<ViaRgbColor> {
    const data = await this.call(3, VIA_GET_CUSTOM, 3, 4)
    return { hue: data.getUint8(3), saturation: data.getUint8(4) }
  }

  async setRgbColor({ hue, saturation }: ViaRgbColor): Promise<void> { await this.call(3, VIA_SET_CUSTOM, 3, 4, hue, saturation) }
  async saveRgb(): Promise<void> { await this.call(2, 0x09, 3) }
  async resetEeprom(): Promise<void> { await this.call(1, 0x0a) }

  private queueMacro<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.macroQueue.then(operation)
    this.macroQueue = result.then(() => { }, () => { })
    return result
  }

  private call(headerLength: number, ...bytes: number[]): Promise<DataView> {
    return exchange(this.transport, headerLength, bytes)
  }

  private async readBuffer(command: number, offset: number, length: number): Promise<Uint8Array> {
    uint(offset, 0xffff, 'Offset')
    uint(length, 0x10000 - offset, 'Length')
    const result = new Uint8Array(length)
    for (let i = 0; i < length; i += 28) {
      const count = Math.min(28, length - i)
      const view = await this.call(4, command, ...word(offset + i), count)
      result.set(new Uint8Array(view.buffer, view.byteOffset + 4, count), i)
    }
    return result
  }

  private async writeBuffer(command: number, offset: number, data: Uint8Array): Promise<void> {
    uint(offset, 0xffff, 'Offset')
    uint(data.length, 0x10000 - offset, 'Length')
    for (let i = 0; i < data.length; i += 28) {
      const chunk = data.subarray(i, i + 28)
      await this.call(4, command, ...word(offset + i), chunk.length, ...chunk)
    }
  }
}

function layerSize(rows: number, cols: number): number {
  const keys = uint(rows, 255, 'Rows') * uint(cols, 255, 'Columns')
  if (!keys) throw new RangeError('Matrix must contain at least one key')
  return 2 * keys
}
