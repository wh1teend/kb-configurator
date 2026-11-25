import type { HidTransport } from '../hid/transport'
import { exchange, uint } from './bytes'

/** Maximum UTF-8 byte length of a v3+ layer name; use INFO for the connected limit. */
export const LAYER_NAME_MAX_BYTES = 24

const encoder = new TextEncoder()
const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })

/** Firmware version, capacity, and current visibility of the layer list. */
export interface LayerMetaInfo {
  version: number
  maxLayers: number
  visibleCount: number
  nameMax: number
}

/** VIA custom-channel access to persistent layer names and visible layer count. */
export class LayerMetaClient {
  private limits?: Pick<LayerMetaInfo, 'version' | 'maxLayers' | 'nameMax'>

  constructor(private readonly transport: HidTransport) {}

  async info(): Promise<LayerMetaInfo> {
    const data = await exchange(this.transport, 3, [0x08, 0x00, 0x74])
    const version = data.getUint8(3)
    const maxLayers = data.getUint8(4)
    const visibleCount = data.getUint8(5)
    const nameMax = data.getUint8(6)
    const versionNameMax = version >= 3 ? LAYER_NAME_MAX_BYTES : 16
    if (version < 1 || version > 4 || maxLayers > 32 || visibleCount < 1 || visibleCount > maxLayers ||
      nameMax < 1 || nameMax > versionNameMax) {
      throw new Error('Unsupported Layer Metadata protocol or invalid capabilities')
    }
    this.limits = { version, maxLayers, nameMax }
    return { version, maxLayers, visibleCount, nameMax }
  }

  async getName(layer: number): Promise<string> {
    const { maxLayers, nameMax } = this.limits ?? await this.info()
    uint(layer, maxLayers - 1, 'Layer')
    const data = await exchange(this.transport, 4, [0x08, 0x00, 0x75, layer])
    const length = uint(data.getUint8(4), nameMax, 'Layer name length')
    return decoder.decode(new Uint8Array(data.buffer, data.byteOffset + 5, length))
  }

  async setName(layer: number, name: string): Promise<void> {
    const bytes = encoder.encode(name)
    uint(bytes.length, this.limits?.nameMax ?? LAYER_NAME_MAX_BYTES, 'Layer name UTF-8 byte length')
    const { maxLayers, nameMax } = this.limits ?? await this.info()
    uint(layer, maxLayers - 1, 'Layer')
    uint(bytes.length, nameMax, 'Layer name UTF-8 byte length')
    await exchange(this.transport, 4, [0x07, 0x00, 0x75, layer, bytes.length, ...bytes])
  }

  async setVisibleCount(count: number): Promise<void> {
    const { maxLayers } = this.limits ?? await this.info()
    if (!Number.isInteger(count) || count < 1 || count > maxLayers) {
      throw new RangeError(`Visible layer count must be an integer from 1 to ${maxLayers}`)
    }
    await exchange(this.transport, 4, [0x07, 0x00, 0x76, count])
  }

  /** Subscribe or unsubscribe the host to runtime layer-state packets (firmware v4). */
  async setEvents(enabled: boolean): Promise<void> {
    const { version } = this.limits ?? await this.info()
    if (version < 4) throw new Error('Layer events require Layer Metadata v4')
    await exchange(this.transport, 4, [0x07, 0, 0x73, Number(enabled)])
  }
}

/** One unsolicited layer-change snapshot with unsigned QMK layer bitmasks. */
export interface LayerStateEvent {
  sequence: number
  layerState: number
  defaultLayerState: number
  highestLayer: number
}

/** Parse only layer-state reports; unrelated, malformed and legacy events return null. */
export function parseLayerStateEvent(bytes: DataView | Uint8Array): LayerStateEvent | null {
  if (bytes.byteLength !== 32) return null
  const data = bytes instanceof DataView ? bytes : new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  if (data.getUint8(0) !== 0xa7 || data.getUint8(1) !== 0x4c) return null
  const layerState = data.getUint32(3, true)
  const defaultLayerState = data.getUint32(7, true)
  const highestLayer = data.getUint8(11)
  if (highestLayer !== Math.max(0, 31 - Math.clz32(layerState | defaultLayerState))) return null
  return { sequence: data.getUint8(2), layerState, defaultLayerState, highestLayer }
}
