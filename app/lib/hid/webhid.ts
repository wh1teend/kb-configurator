import type { HidDeviceLike } from './types'

/** USB vendor identifier and Raw HID collection shared by both EC11 keyboards. */
export const BASTARDKB_VENDOR_ID = 0xa8f8

const usagePage = 0xff60
const usage = 0x61
const supportedProducts = [0x1834, 0x1832]
const filters = [
  ...supportedProducts.map(productId => ({ vendorId: BASTARDKB_VENDOR_ID, productId, usagePage, usage })),
  { usagePage, usage },
]

function knownBoard(device: HidDeviceLike) {
  return device.vendorId === BASTARDKB_VENDOR_ID && supportedProducts.includes(device.productId)
}

/** Show WebHID's filtered chooser; return null if no keyboard was chosen. */
export async function requestKeyboard(): Promise<HidDeviceLike | null> {
  if (typeof navigator === 'undefined' || !navigator.hid) throw new Error('WebHID is not available in this browser')
  const [device] = await navigator.hid.requestDevice({ filters })
  return device ?? null
}

/** Get permitted devices which expose the supported Raw HID collection. */
export async function getGrantedKeyboards(): Promise<HidDeviceLike[]> {
  if (typeof navigator === 'undefined' || !navigator.hid) return []
  return (await navigator.hid.getDevices()).filter(device =>
    // Match the same VIA collection as the chooser, regardless of vendor.
    device.collections.some(collection => collection.usagePage === usagePage && collection.usage === usage),
  ).sort((a, b) => Number(knownBoard(b)) - Number(knownBoard(a)))
}
