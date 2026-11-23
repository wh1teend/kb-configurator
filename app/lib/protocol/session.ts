import { HidTransport } from '../hid/transport'
import type { HidDeviceLike } from '../hid/types'
import { BASTARDKB_VENDOR_ID } from '../hid/webhid'
import { ArgosClient, type ArgosKbInfo } from './argos'
import { HidUnsupportedError } from './bytes'
import { PointerClient } from './pointer'
import { charybdisProfile, type CharybdisProfile } from './profiles'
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
  encoderSupported: boolean
  /** Zero when unsupported; VIA cannot report the count when supported. */
  encoderCount?: 0
  argos?: ArgosKbInfo
}

/** One opened keyboard, including optional positively probed protocol clients. */
export interface KeyboardSession {
  transport: HidTransport
  via: ViaClient
  argos: ArgosClient | null
  pointer: PointerClient | null
  info: KeyboardSessionInfo
  close(): Promise<void>
}

/** Open a connection and probe VIA, encoder mapping, Argos, and pointing support. */
export async function openSession(device: HidDeviceLike): Promise<KeyboardSession> {
  if (!device.opened) await device.open()
  const transport = new HidTransport(device)
  try {
    const via = new ViaClient(transport)
    const viaProtocolVersion = await via.getProtocolVersion()
    const layerCount = await via.getLayerCount()
    const encoder = await probe(() => via.getEncoder(0, 0, true))
    const profile = device.vendorId === BASTARDKB_VENDOR_ID ? charybdisProfile(device.productId) : undefined
    const argos = new ArgosClient(transport, profile?.ledCount, profile && { layers: layerCount, rows: profile.rows, cols: profile.cols })
    const argosInfo = await probe(() => argos.getKbInfo())
    const pointer = argosInfo ? new PointerClient(transport) : null
    const pointerInfo = pointer ? await probe(() => pointer.getDeviceInfo()) : null
    const info: KeyboardSessionInfo = {
      vendorId: device.vendorId,
      productId: device.productId,
      viaProtocolVersion,
      layerCount,
      encoderSupported: encoder !== null,
    }
    if (encoder === null) info.encoderCount = 0
    if (profile) {
      info.profile = profile
      info.matrix = { rows: profile.rows, cols: profile.cols }
    }
    if (argosInfo) info.argos = argosInfo
    return { transport, via, argos: argosInfo ? argos : null, pointer: pointerInfo ? pointer : null, info, close: () => transport.close() }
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
