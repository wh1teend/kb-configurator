import { HidTransport } from '../hid/transport'
import type { HidDeviceLike } from '../hid/types'
import { BASTARDKB_VENDOR_ID } from '../hid/webhid'
import { ArgosClient, type ArgosKbInfo } from './argos'
import { HidUnsupportedError } from './bytes'
import { LayerMetaClient } from './layerMeta'
import { OsProfileClient } from './osProfile'
import { PointerClient } from './pointer'
import { charybdisProfile, type CharybdisProfile } from './profiles'
import { TapHoldClient } from './tapHold'
import { TextSlotsClient } from './textSlots'
import { ViaClient } from './via'

/** Firmware capabilities and known physical matrix dimensions. */
export interface KeyboardSessionInfo {
  vendorId: number
  productId: number
  viaProtocolVersion: number
  layerCount: number
  bkboot: boolean
  /** Known board wiring, selected only when both USB IDs match. */
  profile?: CharybdisProfile
  matrix?: { rows: number; cols: number }
  /** False only when the VIA encoder-map handler is unsupported. */
  encoders: boolean
  /** Count proved by a terminating 0xFF reply; stock QMK can leave it unknown. */
  encoderCount: number | undefined
  /** Driver reported by Argos: 0 unknown, 1 Procyon, 2 trackball, 3 Cirque. */
  pointerType?: number
  argos?: ArgosKbInfo
  /** Firmware handles the OS_* shortcut keycodes (OS profile INFO). */
  osKeys?: boolean
}

/** One opened keyboard, including optional positively probed protocol clients. */
export interface KeyboardSession {
  transport: HidTransport
  via: ViaClient
  argos: ArgosClient | null
  pointer: PointerClient | null
  textSlots: TextSlotsClient | null
  layerMeta: LayerMetaClient | null
  tapHold: TapHoldClient | null
  osProfile: OsProfileClient | null
  info: KeyboardSessionInfo
  /** Resolve or clear a manually selected Max stride; replaces the Argos client to invalidate stale batches. */
  applyVariantProfile(this: KeyboardSession, pointerType: 1 | 3 | undefined): void
  close(): Promise<void>
}

/** Open a connection and probe VIA and its optional firmware extensions. */
export async function openSession(device: HidDeviceLike): Promise<KeyboardSession> {
  if (!device.opened) await device.open()
  const transport = new HidTransport(device)
  try {
    const via = new ViaClient(transport)
    const viaProtocolVersion = await via.getProtocolVersion()
    const layerCount = await via.getLayerCount()
    const encoderCount = await probeEncoderCount(via)
    const knownVendor = device.vendorId === BASTARDKB_VENDOR_ID
    const pointer = new PointerClient(transport)
    const usesVariantStride = knownVendor && device.productId === 0x1837
    function deviceProfile(pointerType?: number) {
      const profile = knownVendor ? charybdisProfile(device.productId, pointerType) : undefined
      return profile && encoderCount !== undefined && encoderCount !== profile.encoderCount ? { ...profile, encoderCount } : profile
    }
    const initialProfile = deviceProfile()
    const matrix = initialProfile && { rows: initialProfile.rows, cols: initialProfile.cols }
    const layerMeta = new LayerMetaClient(transport)
    const layerMetaInfo = await probe(() => layerMeta.info())
    // Expanded local firmware ships layer metadata v3 and increases both physical keymap and Argos RGB layers.
    const rgbLayers = knownVendor && (layerMetaInfo?.version ?? 0) >= 3 && layerCount === 32 ? 32 : 10
    const argosProbe = new ArgosClient(transport, initialProfile?.ledCount, matrix && { layers: layerCount, ...matrix }, rgbLayers)
    const argosInfo = await probe(() => argosProbe.getKbInfo())
    const pointerInfo = argosInfo ? await probe(() => pointer.getDeviceInfo()) : null
    const pointerType = pointerInfo?.type
    const resolvedPointerType = usesVariantStride && (pointerType === 1 || pointerType === 3) ? pointerType : undefined
    const profile = resolvedPointerType === undefined ? initialProfile : deviceProfile(resolvedPointerType)
    const ledCount = profile?.ledCount
    const argos = argosInfo && (resolvedPointerType !== undefined && ledCount !== undefined
      ? argosProbe.withLedCount(ledCount) : argosProbe)
    const info: KeyboardSessionInfo = {
      vendorId: device.vendorId,
      productId: device.productId,
      viaProtocolVersion,
      layerCount,
      bkboot: knownVendor && (await probe(() => via.supportsBkboot())) === true,
      encoders: encoderCount !== 0,
      encoderCount,
      profile,
      matrix,
      pointerType,
      argos: argosInfo ?? undefined,
    }
    const textSlots = new TextSlotsClient(transport)
    const textSlotsInfo = await probe(() => textSlots.info())
    const tapHold = new TapHoldClient(transport)
    const tapHoldInfo = await probe(() => tapHold.info())
    const osProfile = new OsProfileClient(transport, layerCount)
    const osProfileInfo = await probe(() => osProfile.info())
    info.osKeys = osProfileInfo?.osKeys === true
    return {
      transport,
      via,
      argos,
      pointer: pointerInfo ? pointer : null,
      textSlots: textSlotsInfo ? textSlots : null,
      layerMeta: layerMetaInfo ? layerMeta : null,
      tapHold: tapHoldInfo ? tapHold : null,
      osProfile: osProfileInfo ? osProfile : null,
      info,
      applyVariantProfile(pointerType) {
        if (!usesVariantStride || resolvedPointerType !== undefined) return
        const profile = deviceProfile(pointerType)
        const ledCount = profile?.ledCount
        if (ledCount === this.info.profile?.ledCount) return
        this.info = { ...this.info, profile }
        this.argos = this.argos?.withLedCount(ledCount) ?? null
      },
      close: () => transport.close(),
    }
  } catch (error) {
    await transport.close().catch(() => {})
    throw error
  }
}

async function probeEncoderCount(via: ViaClient): Promise<number | undefined> {
  for (let index = 0; index < 4; index++) {
    if (await probe(() => via.getEncoder(0, index, false)) === null) return index
  }
  // Unmodified QMK echoes the request with KC_NO for out-of-range slots.
  // KC_NO also denotes a valid unmapped slot, so the keycode cannot prove the count.
  return undefined
}

async function probe<T>(read: () => Promise<T>): Promise<T | null> {
  try {
    return await read()
  } catch (error) {
    if (error instanceof HidUnsupportedError) return null
    throw error
  }
}
