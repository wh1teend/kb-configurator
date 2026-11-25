import { BKBOOT_USB_PID, RAW_HID_USAGE_PAGE as usagePage, RAW_HID_USAGE as usage } from '../../generated/protocol'
import type { HidDeviceLike } from './types'
import { CHARYBDIS_PROFILES } from '../protocol/profiles'

/** BastardKB USB vendor identifier. */
export const BASTARDKB_VENDOR_ID = 0xa8f8

export const BKBOOT_FILTER = { vendorId: BASTARDKB_VENDOR_ID, productId: BKBOOT_USB_PID, usagePage, usage }
const supportedProducts = Object.keys(CHARYBDIS_PROFILES).map(Number)
const filters = [
  ...supportedProducts.map(productId => ({ vendorId: BASTARDKB_VENDOR_ID, productId, usagePage, usage })),
  { usagePage, usage },
]

function knownBoard(device: HidDeviceLike) {
  return device.vendorId === BASTARDKB_VENDOR_ID && supportedProducts.includes(device.productId)
}

function isBkboot(device: HidDeviceLike) {
  return device.vendorId === BKBOOT_FILTER.vendorId && device.productId === BKBOOT_FILTER.productId
}

/** Prompt for permission in a user gesture, only for the signed updater. */
export async function requestBkboot(): Promise<HidDeviceLike | null> {
  if (typeof navigator === 'undefined' || !navigator.hid) throw new Error('WebHID is not available in this browser')
  const [device] = await navigator.hid.requestDevice({ filters: [BKBOOT_FILTER] })
  return device ?? null
}

export async function getGrantedUpdaters(): Promise<HidDeviceLike[]> {
  if (typeof navigator === 'undefined' || !navigator.hid) return []
  return (await navigator.hid.getDevices()).filter(device =>
    isBkboot(device) && device.collections.some(collection => collection.usagePage === usagePage && collection.usage === usage),
  )
}

/** Show WebHID's filtered chooser; return null if no keyboard was chosen. */
export async function requestKeyboard(): Promise<HidDeviceLike | null> {
  if (typeof navigator === 'undefined' || !navigator.hid) throw new Error('WebHID is not available in this browser')
  const options = { filters, exclusionFilters: [BKBOOT_FILTER] }
  const [device] = await navigator.hid.requestDevice(options)
  return device && !isBkboot(device) ? device : null
}

/** Get permitted devices which expose the supported Raw HID collection. */
export async function getGrantedKeyboards(): Promise<HidDeviceLike[]> {
  if (typeof navigator === 'undefined' || !navigator.hid) return []
  return (await navigator.hid.getDevices()).filter(device =>
    // Match the same VIA collection as the chooser, regardless of vendor.
    !isBkboot(device) && device.collections.some(collection => collection.usagePage === usagePage && collection.usage === usage),
  ).sort((a, b) => Number(knownBoard(b)) - Number(knownBoard(a)))
}
