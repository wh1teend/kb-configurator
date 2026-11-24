import { FLASH_BASE, FLASH_END, FLASH_PAGE_BYTES, FLASH_SECTOR_BYTES, type Uf2Firmware } from './uf2'

/** RP2040 ROM USB device filter (not the running keyboard). */
export const PICOBOOT_FILTER = { vendorId: 0x2e8a, productId: 0x0003 } as const
const MAGIC = 0x431fd10b
const RESET = 0x41
const STATUS = 0x42
const enum Cmd { Exclusive = 0x01, Reboot = 0x02, Erase = 0x03, Write = 0x05, ExitXip = 0x06, Read = 0x84 }

type Endpoint = { endpointNumber: number; direction: 'in' | 'out'; type: 'bulk' | 'interrupt' | 'isochronous' }
type Setup = { requestType: 'vendor'; recipient: 'interface'; request: number; value: number; index: number }
type InResult = { status: 'ok' | 'stall' | 'babble'; data?: DataView }
type OutResult = { status: InResult['status']; bytesWritten: number }

/** The WebUSB operations needed for the RP2040 vendor interface. */
export interface PicobootDevice {
  readonly vendorId: number
  readonly productId: number
  readonly opened: boolean
  readonly configuration: { interfaces: readonly {
    interfaceNumber: number; alternate: { interfaceClass: number; endpoints: readonly Endpoint[] }
  }[] } | null
  open(): Promise<void>
  close(): Promise<void>
  selectConfiguration(value: number): Promise<void>
  claimInterface(interfaceNumber: number): Promise<void>
  clearHalt(direction: Endpoint['direction'], endpoint: number): Promise<void>
  controlTransferIn(setup: Setup, length: number): Promise<InResult>
  controlTransferOut(setup: Setup): Promise<OutResult>
  transferIn(endpoint: number, length: number): Promise<InResult>
  transferOut(endpoint: number, data: Uint8Array<ArrayBuffer>): Promise<OutResult>
}

/** The browser chooser, available in secure contexts with WebUSB support. */
export function webUsb() {
  return (navigator as Navigator & { usb?: { requestDevice(options: { filters: typeof PICOBOOT_FILTER[] }): Promise<PicobootDevice> } }).usb
}

/** Progress through a single keyboard half's full erase/write/verify/reboot cycle. */
export interface FlashProgress {
  phase: 'connect' | 'preserve' | 'erase' | 'write' | 'verify' | 'reboot'
  completed: number
  total: number
}

/** A flash failure; `reason` selects an actionable UI message. */
export class PicobootError extends Error {
  constructor(readonly reason: 'device' | 'claim' | 'transfer' | 'timeout' | 'verify', message: string, options?: ErrorOptions) {
    super(message, options)
  }
}

async function withTimeout<T>(operation: Promise<T>, ms: number): Promise<T> {
  let id: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([operation, new Promise<never>((_, reject) => {
      id = setTimeout(() => reject(new PicobootError('timeout', 'RP2040 bootloader stopped responding')), ms)
    })])
  } finally {
    clearTimeout(id)
  }
}

/** Flash and verify one already-selected device; cancellation stops between ROM commands and never reboots partial writes. */
export async function flashFirmware(device: PicobootDevice, firmware: Uf2Firmware, options: {
  signal?: AbortSignal
  onProgress?: (progress: FlashProgress) => void
} = {}): Promise<void> {
  if (device.vendorId !== PICOBOOT_FILTER.vendorId || device.productId !== PICOBOOT_FILTER.productId || device.opened) {
    throw new PicobootError('device', 'Select a free RP2040 BOOTSEL device')
  }
  // Calculate every erase address before USB access, even when called outside the UI parser.
  const pagesPerSector = FLASH_SECTOR_BYTES / FLASH_PAGE_BYTES
  const fullSector = (1 << pagesPerSector) - 1
  const sectors = new Map<number, { data: Uint8Array<ArrayBuffer>; covered: number }>()
  let pageCount = 0
  let nextAddress = FLASH_BASE
  for (const { address, data } of firmware.spans) {
    const end = address + data.byteLength
    if (!data.byteLength || data.byteLength % FLASH_PAGE_BYTES || !Number.isSafeInteger(address) ||
      address < nextAddress || address % FLASH_PAGE_BYTES || end > FLASH_END) {
      throw new PicobootError('device', 'Firmware contains an invalid flash range')
    }
    for (let offset = 0; offset < data.byteLength; offset += FLASH_PAGE_BYTES) {
      const target = address + offset
      const start = target - target % FLASH_SECTOR_BYTES
      let sector = sectors.get(start)
      if (!sector) {
        sector = { data: new Uint8Array(FLASH_SECTOR_BYTES), covered: 0 }
        sectors.set(start, sector)
      }
      const sectorOffset = target - start
      sector.covered |= 1 << (sectorOffset / FLASH_PAGE_BYTES)
      sector.data.set(data.subarray(offset, offset + FLASH_PAGE_BYTES), sectorOffset)
    }
    nextAddress = end
    pageCount += data.byteLength / FLASH_PAGE_BYTES
  }
  if (!pageCount || pageCount !== firmware.pageCount) throw new PicobootError('device', 'Firmware contains an invalid page count')

  const progress = (phase: FlashProgress['phase'], completed: number, total: number) => options.onProgress?.({ phase, completed, total })
  const abort = () => options.signal?.throwIfAborted()
  abort()
  progress('connect', 0, 1)

  let reset: (() => Promise<void>) | undefined
  let rebooted = false
  try {
    let out: number, input: number
    let setup: (request: number) => Setup
    try {
      await withTimeout(device.open(), 3000)
      if (!device.configuration) await withTimeout(device.selectConfiguration(1), 3000)
      const iface = device.configuration?.interfaces.find(item => item.alternate.interfaceClass === 0xff &&
        item.alternate.endpoints.length === 2 && item.alternate.endpoints.every(ep => ep.type === 'bulk'))
      const outEp = iface?.alternate.endpoints.find(ep => ep.direction === 'out')
      const inEp = iface?.alternate.endpoints.find(ep => ep.direction === 'in')
      if (!iface || !outEp || !inEp) throw new Error('PICOBOOT vendor interface not found')
      await withTimeout(device.claimInterface(iface.interfaceNumber), 3000)
      out = outEp.endpointNumber
      input = inEp.endpointNumber
      setup = request => ({ requestType: 'vendor', recipient: 'interface', request, value: 0, index: iface.interfaceNumber })
      reset = async () => {
        await withTimeout(device.clearHalt('in', input), 1000)
        await withTimeout(device.clearHalt('out', out), 1000)
        const result = await withTimeout(device.controlTransferOut(setup(RESET)), 1000)
        if (result.status !== 'ok' || result.bytesWritten !== 0) throw new Error('PICOBOOT interface reset failed')
      }
      await reset()
    } catch (cause) {
      throw new PicobootError('claim', 'Could not open the PICOBOOT interface; check USB access and close other flash tools', { cause })
    }

    let token = 0
    const packet = new Uint8Array(32)
    const view = new DataView(packet.buffer)
    view.setUint32(0, MAGIC, true)
    // picotool sends one OUT byte for the read ACK; the RP2040 ROM accepts it like a zero-length ACK.
    const readAck = new Uint8Array(1)
    const send = async (data: Uint8Array<ArrayBuffer>, expected = data.byteLength) => {
      const result = await withTimeout(device.transferOut(out, data), 3000)
      if (result.status !== 'ok' || result.bytesWritten !== expected) throw new Error('Incomplete USB write')
    }
    const receive = async (length: number, expected = length, timeout = 3000) => {
      const result = await withTimeout(device.transferIn(input, length), timeout)
      const size = result.data?.byteLength ?? 0
      if (result.status !== 'ok' || size !== expected) throw new Error('Incomplete USB read')
      return result.data
    }
    async function checkStatus(cmd: Cmd) {
      const result = await withTimeout(device.controlTransferIn(setup(STATUS), 16), 1000)
      const status = result.data
      if (result.status !== 'ok' || status?.byteLength !== 16 || status.getUint32(0, true) !== token || status.getUint8(8) !== cmd) {
        throw new Error('PICOBOOT status did not match the current command')
      }
      const code = status.getUint32(4, true)
      if (code || status.getUint8(9)) throw new Error(`PICOBOOT command 0x${cmd.toString(16)} failed (status ${code})`)
    }
    async function command(cmd: Cmd, address = 0, length = 0, data?: Uint8Array<ArrayBuffer>) {
      abort()
      view.setUint32(4, ++token, true)
      view.setUint8(8, cmd)
      view.setUint8(9, cmd === Cmd.Exclusive ? 1 : cmd === Cmd.ExitXip ? 0 : cmd === Cmd.Reboot ? 12 : 8)
      view.setUint32(12, cmd === Cmd.Read || cmd === Cmd.Write ? length : 0, true)
      packet.fill(0, 16)
      view.setUint32(16, cmd === Cmd.Exclusive ? 1 : address, true)
      view.setUint32(20, length, true)
      if (cmd === Cmd.Reboot) view.setUint32(24, 500, true)
      try {
        await send(packet)
        if (cmd === Cmd.Read) {
          const received = await receive(length)
          await send(readAck)
          await checkStatus(cmd)
          return received!
        }
        if (data) await send(data)
        await receive(1, 0, cmd === Cmd.Erase ? 10000 : 3000)
        if (cmd !== Cmd.Reboot) await checkStatus(cmd)
      } catch (cause) {
        if (cause instanceof PicobootError) throw cause
        // A stall can carry a more useful ROM error code on the control endpoint.
        let detail = cause
        try { await checkStatus(cmd) } catch (error) { detail = error }
        throw new PicobootError('transfer', detail instanceof Error ? detail.message : 'PICOBOOT transfer failed', { cause })
      }
    }

    await command(Cmd.Exclusive)
    await command(Cmd.ExitXip)
    // Snapshot partially covered sectors before any erase, then preserve only pages absent from the UF2.
    const partial = [...sectors].filter(([, sector]) => sector.covered !== fullSector)
    if (partial.length) {
      progress('preserve', 0, partial.length)
      for (const [i, [address, { data, covered }]] of partial.entries()) {
        const original = (await command(Cmd.Read, address, FLASH_SECTOR_BYTES))!
        for (let page = 0; page < pagesPerSector; page++) {
          if (covered & (1 << page)) continue
          const offset = page * FLASH_PAGE_BYTES
          data.set(new Uint8Array(original.buffer, original.byteOffset + offset, FLASH_PAGE_BYTES), offset)
        }
        progress('preserve', i + 1, partial.length)
      }
    }
    let completed = 0
    progress('erase', completed, sectors.size)
    for (const sector of sectors.keys()) {
      await command(Cmd.Erase, sector, FLASH_SECTOR_BYTES)
      progress('erase', ++completed, sectors.size)
    }
    for (const phase of ['write', 'verify'] as const) {
      completed = 0
      const total = sectors.size * pagesPerSector
      progress(phase, completed, total)
      for (const [address, { data }] of sectors) {
        for (let offset = 0; offset < data.byteLength; offset += FLASH_PAGE_BYTES) {
          const target = address + offset
          const page = data.subarray(offset, offset + FLASH_PAGE_BYTES)
          if (phase === 'write') await command(Cmd.Write, target, FLASH_PAGE_BYTES, page)
          else {
            const actual = await command(Cmd.Read, target, FLASH_PAGE_BYTES)
            if (page.some((byte, i) => actual!.getUint8(i) !== byte)) {
              throw new PicobootError('verify', `Readback mismatch at flash page 0x${target.toString(16)}`)
            }
          }
          progress(phase, ++completed, total)
        }
      }
    }
    progress('reboot', 0, 1)
    await command(Cmd.Reboot)
    rebooted = true
    progress('reboot', 1, 1)
  } finally {
    // Clear exclusivity after failure but never issue a reboot; the user can start over in BOOTSEL.
    if (device.opened) {
      if (!rebooted) await reset?.().catch(() => {})
      await withTimeout(device.close(), 3000).catch(() => {})
    }
  }
}
