import { expect, it, vi } from 'vitest'
import { flashFirmware, PICOBOOT_FILTER, type PicobootDevice } from './picoboot'
import { FLASH_BASE, type Uf2Firmware } from './uf2'

const empty = { status: 'ok' } as const
const ack = { status: 'ok', data: new DataView(new ArrayBuffer(0)) } as const
const config = { interfaces: [
  { interfaceNumber: 0, alternate: { interfaceClass: 8, endpoints: [] } },
  { interfaceNumber: 1, alternate: { interfaceClass: 255, endpoints: [
    { endpointNumber: 3, direction: 'out', type: 'bulk' }, { endpointNumber: 4, direction: 'in', type: 'bulk' },
  ] } },
] } as const

class BootRom implements PicobootDevice {
  vendorId = PICOBOOT_FILTER.vendorId
  productId = PICOBOOT_FILTER.productId
  opened = false
  configuration: PicobootDevice['configuration'] = null
  commands: { id: number; address: number; length: number; token: number }[] = []
  resets = 0
  claimed = false
  memory = new Uint8Array(8192)
  corruptRead = false
  failErase = false
  badToken = false
  private pending: typeof this.commands[number] | undefined
  private status: typeof this.commands[number] | undefined
  private payloadDone = false
  private expectingReadAck = false

  async open() { this.opened = true }
  async close() { this.opened = false; this.claimed = false }
  async selectConfiguration(index: number) { expect(index).toBe(1); this.configuration = config }
  async claimInterface(index: number) { expect(index).toBe(1); this.claimed = true }
  async clearHalt(direction: 'in' | 'out', number: number) { expect(number).toBe(direction === 'in' ? 4 : 3) }
  async controlTransferOut(setup: Parameters<PicobootDevice['controlTransferOut']>[0]) {
    expect(this.claimed).toBe(true)
    expect(setup).toEqual({ requestType: 'vendor', recipient: 'interface', request: 0x41, value: 0, index: 1 })
    this.pending = this.status = undefined
    this.expectingReadAck = false
    this.resets++
    return { ...empty, bytesWritten: 0 }
  }
  async controlTransferIn(setup: Parameters<PicobootDevice['controlTransferIn']>[0], length: number) {
    expect(setup).toEqual({ requestType: 'vendor', recipient: 'interface', request: 0x42, value: 0, index: 1 })
    expect(length).toBe(16)
    const cmd = this.status!
    const data = new DataView(new ArrayBuffer(16))
    data.setUint32(0, this.badToken ? cmd.token + 1 : cmd.token, true)
    data.setUint32(4, cmd.id === 3 && this.failErase ? 5 : 0, true)
    data.setUint8(8, cmd.id)
    return { ...empty, data }
  }
  async transferOut(endpoint: number, bytes: Uint8Array<ArrayBuffer>) {
    expect(endpoint).toBe(3)
    if (this.expectingReadAck) {
      expect(bytes.byteLength).toBe(1)
      this.expectingReadAck = false
      this.pending = undefined
    } else if (this.pending) {
      expect(this.pending.id).toBe(5)
      expect(bytes.byteLength).toBe(256)
      this.memory.set(bytes, this.pending.address - FLASH_BASE)
      this.payloadDone = true
    } else {
      expect(bytes.byteLength).toBe(32)
      const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
      expect(view.getUint32(0, true)).toBe(0x431fd10b)
      expect(view.getUint16(10, true)).toBe(0)
      const id = view.getUint8(8), token = view.getUint32(4, true)
      expect(token).toBe(this.commands.length + 1)
      expect(view.getUint8(9)).toBe(id === 1 ? 1 : id === 2 ? 12 : id === 6 ? 0 : 8)
      const address = view.getUint32(16, true), length = view.getUint32(20, true)
      const transfer = view.getUint32(12, true)
      expect(transfer).toBe(id === 5 || id === 0x84 ? length : 0)
      if (id === 1) expect(address).toBe(1)
      if (id === 2) expect([address, length, view.getUint32(24, true)]).toEqual([0, 0, 500])
      if (id === 3) {
        expect(address % 4096).toBe(0)
        expect(length).toBe(4096)
        this.memory.fill(0xff, address - FLASH_BASE, address - FLASH_BASE + 4096)
      }
      this.payloadDone = false
      this.pending = this.status = { id, address, length, token }
      this.commands.push(this.pending)
    }
    return { ...empty, bytesWritten: bytes.byteLength }
  }
  async transferIn(endpoint: number, length: number) {
    expect(endpoint).toBe(4)
    const cmd = this.pending!
    if (cmd.id === 0x84) {
      expect(length).toBe(cmd.length)
      expect([256, 4096]).toContain(length)
      this.expectingReadAck = true
      const bytes = this.memory.slice(cmd.address - FLASH_BASE, cmd.address - FLASH_BASE + length)
      if (this.corruptRead && length === 256) bytes[0] = 0
      return { ...empty, data: new DataView(bytes.buffer) }
    }
    if (cmd.id === 5) expect(this.payloadDone).toBe(true)
    expect(length).toBe(1)
    this.pending = undefined
    return cmd.id === 3 && this.failErase ? { status: 'stall' as const } : ack
  }
}

const image: Uf2Firmware = {
  pageCount: 18,
  spans: [
    { address: FLASH_BASE, data: new Uint8Array(256).fill(42) },
    { address: FLASH_BASE + 512, data: new Uint8Array(256).fill(13) },
    { address: FLASH_BASE + 4096, data: new Uint8Array(4096).fill(7) },
  ],
}

it('preserves uncovered pages and skips the initial read for a fully covered sector', async () => {
  const device = new BootRom()
  const neighbor = Uint8Array.from({ length: 256 }, (_, index) => index ^ 0xab)
  device.memory.set(neighbor, 256)
  const onProgress = vi.fn()
  await flashFirmware(device, image, { onProgress })
  const ids = device.commands.map(cmd => cmd.id)
  expect(ids).toEqual([1, 6, 0x84, 3, 3, ...Array(32).fill(5), ...Array(32).fill(0x84), 2])
  expect(device.commands.filter(cmd => cmd.id === 0x84 && cmd.length === 4096).map(cmd => cmd.address)).toEqual([FLASH_BASE])
  expect(device.memory.slice(256, 512)).toEqual(neighbor)
  expect(device.memory.slice(0, 256)).toEqual(image.spans[0]!.data)
  expect(device.memory.slice(4096)).toEqual(image.spans[2]!.data)
  expect(device.commands.filter(cmd => cmd.id === 3).map(cmd => cmd.address)).toEqual([FLASH_BASE, FLASH_BASE + 4096])
  expect(device.resets).toBe(1)
  expect(device.opened).toBe(false)
  expect(onProgress).toHaveBeenLastCalledWith({ phase: 'reboot', completed: 1, total: 1 })
})

it('does not reboot on bad readback and resets/releases the device for retry', async () => {
  const device = new BootRom()
  device.corruptRead = true
  await expect(flashFirmware(device, image)).rejects.toMatchObject({ reason: 'verify' })
  expect(device.commands.at(-1)?.id).toBe(0x84)
  expect(device.resets).toBe(2)
  expect(device.opened).toBe(false)
})

it('stops between commands on cancel, before issuing another write or reboot', async () => {
  const device = new BootRom()
  const controller = new AbortController()
  await expect(flashFirmware(device, image, {
    signal: controller.signal,
    onProgress: ({ phase, completed }) => { if (phase === 'write' && completed === 1) controller.abort() },
  })).rejects.toMatchObject({ name: 'AbortError' })
  expect(device.commands.map(cmd => cmd.id)).toEqual([1, 6, 0x84, 3, 3, 5])
  expect(device.resets).toBe(2)
  expect(device.opened).toBe(false)
})

it('reports a stalled command’s ROM status and rejects status from the wrong token', async () => {
  const failed = new BootRom()
  failed.failErase = true
  await expect(flashFirmware(failed, image)).rejects.toThrow('command 0x3 failed (status 5)')
  expect(failed.commands.map(cmd => cmd.id)).toEqual([1, 6, 0x84, 3])
  const mismatched = new BootRom()
  mismatched.badToken = true
  await expect(flashFirmware(mismatched, image)).rejects.toThrow('status did not match')
  expect(mismatched.commands.map(cmd => cmd.id)).toEqual([1])
})
