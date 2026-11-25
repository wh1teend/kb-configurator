import { describe, expect, it, vi } from 'vitest'
import { HidTimeoutError, HidTransport, type HidTransportState } from '../hid/transport'
import { createSimulatedDevice } from '../sim/device'
import { HidUnsupportedError } from './bytes'
import { openSession } from './session'

function bytes(source: BufferSource): number[] {
  return Array.from(ArrayBuffer.isView(source)
    ? new Uint8Array(source.buffer, source.byteOffset, source.byteLength)
    : new Uint8Array(source))
}

function received(data: DataView): number[] {
  return Array.from(new Uint8Array(data.buffer, data.byteOffset, data.byteLength))
}

describe('Raw HID transport', () => {
  it('ignores unrelated successful and FF headers and serializes the next send', async () => {
    const device = createSimulatedDevice({ productId: 0x1834 })
    await device.open()
    const transport = new HidTransport(device)
    const listener = vi.fn()
    transport.onUnsolicited(listener)
    const send = vi.spyOn(device, 'sendReport')
    device.delayNextReply(10)
    const first = transport.request([0x14, 0, 0, 1], { headerLength: 4 })
    const second = transport.request([0x11], { headerLength: 1 })
    await Promise.resolve()
    expect(send).toHaveBeenCalledTimes(1)
    device.emitUnsolicited([0x14, 0, 0, 0, 0xff, 0xff]) // same command, wrong direction
    device.emitUnsolicited([0xff, 1, 0, 1]) // wrong layer; not this request's FF
    await expect(first).resolves.toMatchObject({ kind: 'ok' })
    expect((await first).data.getUint16(4)).toBe(0x00da)
    expect((await second).data.getUint8(1)).toBe(8)
    expect(send).toHaveBeenCalledTimes(2)
    expect(listener.mock.calls.map(([data]) => received(data).slice(0, 4))).toEqual([[0x14, 0, 0, 0], [0xff, 1, 0, 1]])
    await transport.close()
  })

  it('drops a late reply, rejects identical queued and new requests, then reconnects explicitly', async () => {
    vi.useFakeTimers()
    const device = createSimulatedDevice({ productId: 0x1834 })
    await device.open()
    const transport = new HidTransport(device, 20)
    try {
      const send = vi.spyOn(device, 'sendReport')
      const unsolicited = vi.fn()
      const states: HidTransportState[] = []
      transport.onUnsolicited(unsolicited)
      transport.onStateChange(state => states.push(state))
      device.delayNextReply(40)
      const request = () => transport.request([0x01], { headerLength: 1 })
      const first = expect(request()).rejects.toBeInstanceOf(HidTimeoutError)
      const queued = expect(request()).rejects.toThrow('desynced')
      await vi.advanceTimersByTimeAsync(20)
      await Promise.all([first, queued])
      await expect(request()).rejects.toThrow('desynced')
      await vi.advanceTimersByTimeAsync(20)
      expect(transport.state).toBe('desynced')
      expect(unsolicited).not.toHaveBeenCalled()
      expect(send).toHaveBeenCalledTimes(1)
      await expect(request()).rejects.toThrow('desynced')
      await transport.close()
      expect(states).toEqual(['desynced', 'closed'])
      const reconnected = await openSession(device)
      expect(reconnected.info.viaProtocolVersion).toBe(13)
      await reconnected.close()
    } finally {
      await transport.close()
      vi.useRealTimers()
    }
  })

  it('explicitly sends silent commands and models an unhandled header without desync', async () => {
    const device = createSimulatedDevice({ productId: 0x1834, encoders: false })
    await device.open()
    const transport = new HidTransport(device)
    const unsolicited = vi.fn()
    transport.onUnsolicited(unsolicited)
    await transport.send([0x90, 0x0f]) // recognized legacy capture, with no response
    await transport.send([0x90, 0x1a, 0xff]) // unrecognized term subcommand is consumed silently
    const reply = await transport.request([0x14, 3, 1, 1], { headerLength: 4 })
    expect(reply.kind).toBe('unsupported')
    expect(received(reply.data)).toEqual([0xff, 3, 1, 1, ...Array(28).fill(0)])
    expect(unsolicited).not.toHaveBeenCalled()
    expect(transport.state).toBe('ready')
    await transport.close()
  })
})

describe('VIA with simulated EC11 firmware', () => {
  it('uses big-endian row-major layers and chunked bulk offsets', async () => {
    const device = createSimulatedDevice({ productId: 0x1834 })
    const { via, close } = await openSession(device)
    const send = vi.spyOn(device, 'sendReport')
    const expected = Uint16Array.from({ length: 48 }, (_, i) => 0x1201 + i)
    await via.setLayer(3, 8, 6, expected)
    expect(send.mock.calls.map(([id, packet]) => [id, ...bytes(packet).slice(0, 4)])).toEqual([
      [0, 0x13, 0x01, 0x20, 28], [0, 0x13, 0x01, 0x3c, 28], [0, 0x13, 0x01, 0x58, 28], [0, 0x13, 0x01, 0x74, 12],
    ])
    expect(bytes(send.mock.calls[0]![1]).slice(4, 8)).toEqual([0x12, 0x01, 0x12, 0x02])
    expect(await via.getLayer(3, 8, 6)).toEqual(expected)
    expect(await via.getKeycode(3, 7, 5)).toBe(0x1230)
    await via.setKeycode(3, 2, 4, 0xabcd)
    expect(await via.getKeymapBuffer(3 * 96 + 2 * (2 * 6 + 4), 2)).toEqual(Uint8Array.of(0xab, 0xcd))
    expect(await via.getKeymapBuffer(8 * 96 - 1, 2)).toEqual(Uint8Array.of(1, 0))
    await close()
  })

  it('addresses encoder layers, physical and empty slots, and both directions', async () => {
    const device = createSimulatedDevice({ productId: 0x1832 })
    const { via, close, info } = await openSession(device)
    const send = vi.spyOn(device, 'sendReport')
    expect(info.encoders).toBe(true)
    expect(await via.getEncoder(2, 0, false)).toBe(0x032b)
    expect(await via.getEncoder(2, 0, true)).toBe(0x012b)
    expect(await via.getEncoder(1, 0, true)).toBe(1)
    expect(await via.getEncoder(4, 0, true)).toBe(0x00dc)
    expect(await via.getEncoder(4, 1, true)).toBe(0)
    expect(await via.getEncoder(7, 1, true)).toBe(1)
    await via.setEncoder(4, 1, false, 0x9abc)
    expect(bytes(send.mock.calls.at(-1)![1]).slice(0, 6)).toEqual([0x15, 4, 1, 0, 0x9a, 0xbc])
    expect(await via.getEncoder(4, 1, false)).toBe(0x9abc)
    expect(await via.getEncoder(4, 1, true)).toBe(0)
    expect(await via.getEncoder(3, 1, false)).toBe(0)
    await via.resetKeymap()
    expect(await via.getEncoder(4, 1, false)).toBe(0)
    await close()
  })

  it('manages macro bytes and VIA RGB channel values, and does not claim EEPROM reset', async () => {
    const device = createSimulatedDevice({ productId: 0x1834 })
    const { via, close } = await openSession(device)
    expect(await via.getMacroCount()).toBe(16)
    expect(await via.getMacroBufferSize()).toBe(8192)
    const data = new Uint8Array(40).map((_, i) => i + 1)
    await via.setMacroBuffer(0x102, data)
    expect(await via.getMacroBuffer(0x102, 40)).toEqual(data)
    await via.resetMacros()
    expect(await via.getMacroBuffer(0x102, 40)).toEqual(new Uint8Array(40))
    const send = vi.spyOn(device, 'sendReport')
    const macro = Uint8Array.of(0x41, 0)
    const [, written] = await Promise.all([via.writeMacros(macro), via.getMacroBuffer(0, 2)])
    expect(written).toEqual(macro)
    const packets = send.mock.calls.map(([, packet]) => bytes(packet).slice(0, 5))
    expect(packets[1]).toEqual([0x0f, 0x1f, 0xff, 1, 0xff])
    expect(packets.at(-2)).toEqual([0x0f, 0x1f, 0xff, 1, 0])
    expect(packets.at(-1)?.[0]).toBe(0x0e)
    expect(await via.getRgbBrightness()).toBe(64)
    expect(await via.getRgbSpeed()).toBe(32)
    expect(await via.getRgbEffect()).toBe(13)
    await via.setRgbEffect(255)
    expect(await via.getRgbEffect()).toBe(44)
    await via.setRgbBrightness(85)
    await via.setRgbColor({ hue: 129, saturation: 210 })
    await via.setRgbSpeed(70)
    await via.setRgbEffect(0)
    expect(await via.getRgbEffect()).toBe(0)
    await via.setRgbBrightness(44) // ignored while disabled
    expect(await via.getRgbBrightness()).toBe(85)
    expect(await via.getRgbColor()).toEqual({ hue: 129, saturation: 210 })
    expect(await via.getRgbSpeed()).toBe(70)
    await via.saveRgb()
    await expect(via.resetEeprom()).rejects.toBeInstanceOf(HidUnsupportedError)
    await close()
  })
})

describe('Argos with simulated EC11 firmware', () => {
  it('processes combo burst as unsolicited and honors the mixed combo and tap dance endianness', async () => {
    const device = createSimulatedDevice({ productId: 0x1834 })
    const { argos, transport, close } = await openSession(device)
    const burst = vi.fn()
    const raw = vi.fn(({ data }: { data: DataView }) => received(data))
    transport.onUnsolicited(burst)
    device.addEventListener('inputreport', raw)
    const send = vi.spyOn(device, 'sendReport')
    const combo = { result: 0x1234, keys: [0x5678, 0x9abc, 0, 0] }
    await argos!.setCombo(5, combo)
    expect(bytes(send.mock.calls[0]![1]).slice(0, 9)).toEqual([0x90, 0x0e, 5, 0x12, 0x34, 0x56, 0x78, 0x9a, 0xbc])
    expect(burst).toHaveBeenCalledTimes(5)
    for (const [data] of burst.mock.calls) expect(received(data)).toEqual([0x90, ...Array(31).fill(0)])
    expect(await argos!.getCombo(5)).toEqual({ enabled: true, ...combo })
    expect(raw.mock.results.at(-1)!.value.slice(0, 12)).toEqual([0x90, 0x02, 5, 1, 0x34, 0x12, 0, 0, 0x78, 0x56, 0xbc, 0x9a])
    const tap = { onTap: 0x1337, onHold: 0xabcd, onDoubleTap: 0x4567, onTapHold: 0x58ab, tappingTerm: 0x0142 }
    await argos!.setTapDance(6, tap)
    expect(bytes(send.mock.calls.at(-1)![1]).slice(0, 13)).toEqual([0x90, 8, 6, 0x13, 0x37, 0xab, 0xcd, 0x45, 0x67, 0x58, 0xab, 0x42, 0x01])
    expect(await argos!.getTapDance(6)).toEqual(tap)
    expect(raw.mock.results.at(-1)!.value.slice(0, 13)).toEqual([0x90, 7, 6, 0x37, 0x13, 0xcd, 0xab, 0x67, 0x45, 0xab, 0x58, 0x42, 0x01])
    await close()
  })

  it('uses short overwritten headers for per-key tap dance assignment and per-LED RGB lookup', async () => {
    const { via, argos, close } = await openSession(createSimulatedDevice({ productId: 0x1834 }))
    expect(await argos!.getLed(1, 0)).toEqual({ r: 64, g: 54, b: 0, passthrough: false, on: true, custom: true })
    await via.setKeycode(1, 2, 3, 0x0234)
    expect(await argos!.setTapDanceKeycode(1, 2, 3, 0x1234, 1)).toEqual({
      assignedKeycode: 0x5700, index: 0, onTap: 0x0234, onHold: 0x1234, onDoubleTap: 0, onTapHold: 0,
    })
    expect(await via.getKeycode(1, 2, 3)).toBe(0x5700)
    expect((await argos!.setTapDanceKeycode(1, 2, 3, 0, 1)).assignedKeycode).toBe(0x0234)
    expect(await via.getKeycode(1, 2, 3)).toBe(0x0234)
    const led = { r: 123, g: 45, b: 67, passthrough: false, on: true, custom: true }
    await argos!.setLed(2, 16, led, 21)
    expect(await argos!.getLed(2, 37)).toEqual(led)
    await expect(argos!.setLed(2, 20, led, 21)).rejects.toThrow('LED index')
    await close()
  })

  it('does not let firmware overwrite slot 0 when the tap dance table is full', async () => {
    const { argos, via, info, close } = await openSession(createSimulatedDevice({ productId: 0x1834 }))
    const tap = { onTap: 0x04, onHold: 0, onDoubleTap: 0, onTapHold: 0, tappingTerm: 0 }
    for (let i = 0; i < info.argos!.tapDanceCount; i++) await argos!.setTapDance(i, tap)
    const before = await via.getKeycode(0, 0, 0)
    await expect(argos!.setTapDanceKeycode(0, 0, 0, 0xaa, 1)).rejects.toThrow('No free tap dance slot')
    expect(await via.getKeycode(0, 0, 0)).toBe(before)
    expect(await argos!.getTapDance(0)).toEqual(tap)
    await close()
  })

  it('persists theme, welcome flag and all editable terms', async () => {
    const device = createSimulatedDevice({ productId: 0x1832 })
    const session = await openSession(device)
    await session.argos!.setTheme(88)
    await session.argos!.setWelcomeMessageDisplayed(true)
    await session.argos!.setGlobalTappingTerm(0x1234)
    await session.argos!.setGlobalComboTerm(0x0234)
    await session.argos!.setFlowTapTerm(0x0321)
    await session.argos!.setQuickTapTerm(0x0456)
    await session.close()
    const next = await openSession(device)
    expect(next.info.argos).toMatchObject({ themeId: 88, welcomeShown: true, tappingTerm: 0x1234, comboTerm: 0x0234, keycodesVersion: '0.0.8' })
    expect(await next.argos!.getFlowTapTerm()).toBe(0x0321)
    expect(await next.argos!.getQuickTapTerm()).toBe(0x0456)
    await next.close()
  })

  it('reads and writes pointer modes, direction keys and settings with the firmware word order', async () => {
    const device = createSimulatedDevice({ productId: 0x1832 })
    const { pointer, close } = await openSession(device)
    const send = vi.spyOn(device, 'sendReport')
    expect(await pointer!.getModeInfo(0)).toMatchObject({ dpi: 700, minDpi: 100, maxDpi: 3100, dpiStep: 100 })
    await pointer!.setDpi(9, 1300)
    expect(bytes(send.mock.calls.at(-1)![1]).slice(0, 6)).toEqual([0x90, 0x0c, 2, 9, 0x14, 0x05])
    await pointer!.setInvert(9, 1, true)
    await pointer!.setActivateOnLayer(9, 6)
    const customKeys = { left: 0x1234, right: 0xabcd, up: 0x789a, down: 0x11ff }
    await pointer!.setCustomMode(9, customKeys)
    expect(await pointer!.getModeInfo(9)).toEqual({ dpi: 1300, minDpi: 100, maxDpi: 2100, dpiStep: 100,
      invertX: false, invertY: true, activateOnLayer: 6, customKeys })
    await pointer!.setAutoMouseLayerEnabled(true)
    await pointer!.setAutoPrecisionOnMouseLayerEnabled(true)
    expect(await pointer!.getDeviceInfo()).toEqual({ type: 2, autoMouseLayerEnabled: true, autoPrecisionEnabled: true })
    await pointer!.setAutoMouseTime(0x0246)
    expect(bytes(send.mock.calls.at(-1)![1]).slice(0, 5)).toEqual([0x90, 0x0c, 0x0a, 0x02, 0x46])
    expect(await pointer!.getAutoMouseTime()).toBe(0x0246)
    await close()
  })

  it('probes absence of each optional feature rather than assuming by USB PID', async () => {
    const device = createSimulatedDevice({ productId: 0x1832, argos: false })
    const send = vi.spyOn(device, 'sendReport')
    const without = await openSession(device)
    expect(without.info).toMatchObject({
      vendorId: 0xa8f8,
      productId: 0x1832,
      layerCount: 7,
      encoders: false,
      profile: { rows: 8, cols: 5, ledCount: 36 },
      matrix: { rows: 8, cols: 5 },
    })
    expect(without.info.argos).toBeUndefined()
    expect(without.argos).toBeNull()
    expect(without.pointer).toBeNull()
    expect(without.transport.state).toBe('ready')
    expect(send.mock.calls.map(([, packet]) => bytes(packet).slice(0, 4)).filter(([command]) => command === 0x14 || command === 0x15))
      .toEqual([[0x14, 0, 0, 0]])
    await without.close()
    const noPointer = await openSession(createSimulatedDevice({ productId: 0x1832, pointer: false }))
    expect(noPointer.info.argos?.protocolVersion).toBe(7)
    expect(noPointer.argos).not.toBeNull()
    expect(noPointer.pointer).toBeNull()
    expect(noPointer.transport.state).toBe('ready')
    await noPointer.close()
  })

  it('does not apply a Charybdis hardware profile to another vendor using the same product ID', async () => {
    const device = createSimulatedDevice({ productId: 0x1834 })
    Object.defineProperty(device, 'vendorId', { value: 0x1234 })
    const session = await openSession(device)
    try {
      expect(session.info.vendorId).toBe(0x1234)
      expect(session.info.productId).toBe(0x1834)
      expect(session.info.profile).toBeUndefined()
      expect(session.info.matrix).toBeUndefined()
      expect(session.info.argos?.protocolVersion).toBe(7)
      await expect(session.argos!.getLed(0, 0)).rejects.toThrow('known Argos LED stride')
    } finally {
      await session.close()
    }
  })
})
