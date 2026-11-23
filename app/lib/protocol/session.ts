import { HidTransport } from '../hid/transport'
import type { HidDeviceLike } from '../hid/types'
import { BASTARDKB_VENDOR_ID } from '../hid/webhid'
import { ArgosClient, type ArgosKbInfo } from './argos'
import { HidUnsupportedError } from './bytes'
import { PointerClient } from './pointer'
import { charybdisProfile, type CharybdisProfile } from './profiles'
import { TextSlotsClient } from './textSlots'
import { ViaClient } from './via'

/** Firmware capabilities and known physical matrix dimensions. */
export interface KeyboardSessionInfo {
  vendorId: number
  productId: number
  viaProtocolVersion: number
  layerCount: number
  /** Known board wiring, selected only when both USB IDs match. */
  profile?: CharybdisProfile
  matrix?: { rows: number; cols: number }
  /** Whether the firmware responds to VIA's encoder-map command. */
  encoders: boolean
  argos?: ArgosKbInfo
}

/** One opened keyboard, including optional positively probed protocol clients. */
export interface KeyboardSession {
  transport: HidTransport
  via: ViaClient
  argos: ArgosClient | null
  pointer: PointerClient | null
  textSlots: TextSlotsClient | null
  info: KeyboardSessionInfo
  close(): Promise<void>
}

/** Open a connection and probe VIA, encoder mapping, Argos, pointing, and text slots. */
export async function openSession(device: HidDeviceLike): Promise<KeyboardSession> {
  if (!device.opened) await device.open()
  const transport = new HidTransport(device)
  try {
    const via = new ViaClient(transport)
    const viaProtocolVersion = await via.getProtocolVersion()
    const layerCount = await via.getLayerCount()
    const encoder = await probe(() => via.getEncoder(0, 0, false))
    const profile = device.vendorId === BASTARDKB_VENDOR_ID ? charybdisProfile(device.productId) : undefined
    const argos = new ArgosClient(transport, profile?.ledCount, profile && { layers: layerCount, rows: profile.rows, cols: profile.cols })
    const argosInfo = await probe(() => argos.getKbInfo())
    const pointer = argosInfo ? new PointerClient(transport) : null
    const pointerInfo = pointer ? await probe(() => pointer.getDeviceInfo()) : null
    const textSlots = new TextSlotsClient(transport)
    const textSlotsInfo = await probe(() => textSlots.info())
    const info: KeyboardSessionInfo = {
      vendorId: device.vendorId,
      productId: device.productId,
      viaProtocolVersion,
      layerCount,
      encoders: encoder !== null,
    }
    if (profile) {
      info.profile = profile
      info.matrix = { rows: profile.rows, cols: profile.cols }
    }
    if (argosInfo) info.argos = argosInfo
    return {
      transport,
      via,
      argos: argosInfo ? argos : null,
      pointer: pointerInfo ? pointer : null,
      textSlots: textSlotsInfo ? textSlots : null,
      info,
      close: () => transport.close(),
    }
  } catch (error) {
    await transport.close().catch(() => {})
    throw error
  }
}

async function probe<T>(read: () => Promise<T>): Promise<T | null> {
  try {
    return await read()
  } catch (error) {
    if (error instanceof HidUnsupportedError) return null
    throw error
  }
}
