import { describe, expect, it, vi } from 'vitest'
import { exportConfig, importConfig } from './backup'
import { buildDefinition, definitionFor, definitionForVariant, hardwareKey, parseHardwareKey, parseLayout } from './keyboards'
import { HostOs } from './protocol/osProfile'
import { openSession } from './protocol/session'
import { createSimulatedDevice } from './sim/device'

describe('keyboard configuration backup', () => {
  it('restores every writable section on an EC11 Mini even with a legacy variant ID', async () => {
    const session = await openSession(createSimulatedDevice({ variant: 'charybdis-3x6-ec11' }))
    const layout = parseLayout(definitionForVariant('charybdis-3x6-ec11'))
    const { via, argos, pointer, textSlots, layerMeta } = session
    const text = 'こんにちは 🌍'.repeat(3)
    try {
      await via.setEncoder(4, 1, false, 0x002b) // The nonphysical slot also lives in EEPROM.
      await via.setEncoder(4, 0, false, 0x002d)
      await via.writeMacros(Uint8Array.of(0x48, 0x69, 0))
      await argos!.setCombo(0, { result: 4, keys: [6, 7, 8, 9] })
      await argos!.setTapDance(0, { onTap: 4, onHold: 5, onDoubleTap: 6, onTapHold: 7, tappingTerm: 230 })
      await via.setKeycode(0, 0, 0, 0x5700)
      await via.setRgbEffect(0)
      const { maxLayers } = await layerMeta!.info()
      const hiddenLayer = maxLayers - 1
      await layerMeta!.setName(0, 'Base')
      await layerMeta!.setName(hiddenLayer, '隠し🔑')
      await layerMeta!.setVisibleCount(3)
      await textSlots!.write(0, text)
      const ec11 = parseHardwareKey('charybdis-3x6-ec11')!
      const activeHardware = hardwareKey(ec11.model, ec11.hardware)
      const original = await exportConfig(session, layout, 'builtin', activeHardware)
      expect(JSON.parse(original).hardwareKey).toBe(activeHardware)
      const legacy = JSON.parse(original)
      for (const layer of legacy.encoders) layer.push({ ccw: 1, cw: 1 })
      legacy.encoders[4][1].ccw = 0x002b
      delete legacy.encoderIndices
      expect(legacy.encoders[4]).toEqual([{ ccw: 0x002d, cw: 1 }, { ccw: 0x002b, cw: 1 }])
      legacy.version = 6
      legacy.variantId = 'charybdis-3x6'
      delete legacy.hardwareKey
      const { slotCount, maxLen } = await textSlots!.info()
      const saved = JSON.parse(original).textSlots
      expect(saved).toMatchObject({ slotCount, maxLen })
      expect(saved.slots).toHaveLength(slotCount)
      expect(saved.slots[0]).toBe(text)
      expect(saved.slots[1]).toBe('')
      const metadata = JSON.parse(original).layerMeta
      expect(metadata.visibleCount).toBe(3)
      expect(metadata.names).toHaveLength(maxLayers)
      expect(metadata.names[hiddenLayer]).toBe('隠し🔑')

      await via.setKeycode(0, 0, 0, 0x002a)
      await via.setEncoder(4, 1, false, 0x002c)
      await via.setEncoder(4, 0, false, 0x002e)
      await via.resetMacros()
      await textSlots!.write(0, 'replacement')
      await textSlots!.write(1, 'must be cleared')
      await layerMeta!.setName(1, 'must clear')
      await layerMeta!.setName(hiddenLayer, 'replacement')
      await layerMeta!.setVisibleCount(maxLayers)
      await argos!.setCombo(0, { result: 0, keys: [] })
      await argos!.setCombo(0, { result: 0, keys: [] })
      await argos!.setCombo(0, { result: 0, keys: [] })
      await argos!.setCombo(0, { result: 5, keys: [9, 8, 7, 6] })
      expect((await argos!.getCombo(0)).keys).toEqual([9, 8, 7, 6])
      await argos!.setTapDance(0, { onTap: 0, onHold: 0, onDoubleTap: 0, onTapHold: 0, tappingTerm: 0 })
      await argos!.setGlobalTappingTerm(311)
      await argos!.setGlobalComboTerm(70)
      await argos!.setFlowTapTerm(230)
      await argos!.setQuickTapTerm(150)
      await argos!.setTheme(9)
      await argos!.setWelcomeMessageDisplayed(true)
      await pointer!.setAutoMouseLayerEnabled(true)
      await pointer!.setAutoPrecisionOnMouseLayerEnabled(true)
      await pointer!.setAutoMouseTime(1300)
      await pointer!.setDpi(9, 300)
      await pointer!.setInvert(9, 0, true)
      await pointer!.setInvert(9, 1, true)
      await pointer!.setActivateOnLayer(9, 3)
      await pointer!.setCustomMode(9, { left: 4, right: 5, up: 6, down: 7 })
      await via.setRgbEffect(2)
      await via.setRgbBrightness(90)
      await via.setRgbSpeed(55)
      await via.setRgbColor({ hue: 128, saturation: 110 })
      await via.setRgbEffect(0)
      await argos!.setLed(9, 40, { r: 1, g: 2, b: 3, custom: true, passthrough: false, on: true })

      const progress: number[] = []
      const summary = await importConfig(session, layout, JSON.stringify(legacy), event => progress.push(event.completed), activeHardware)
      expect(summary.skipped).toEqual([])
      expect(summary.written.slice(0, 2)).toEqual(['Keymap', 'Text slots'])
      expect(await textSlots!.read(0)).toBe(text)
      expect(await textSlots!.read(1)).toBe('')
      expect(summary.written).toContain('Layer metadata')
      expect(await via.getEncoder(4, 0, false)).toBe(0x002d)
      expect(await via.getEncoder(4, 1, false)).toBe(0x002c)
      expect(await layerMeta!.getName(1)).toBe('')
      expect(await layerMeta!.getName(hiddenLayer)).toBe('隠し🔑')
      expect((await layerMeta!.info()).visibleCount).toBe(3)
      expect(progress[0]).toBe(0)
      expect(progress.at(-1)).toBe(summary.written.length)
      expect(await exportConfig(session, layout, 'builtin', activeHardware)).toBe(original)
    } finally {
      await session.close()
    }
  })

  it('rejects the wrong vendor or product ID and a malformed late section before writing', async () => {
    const device = createSimulatedDevice({ productId: 0x1832 })
    const session = await openSession(device)
    const layout = parseLayout(definitionFor(0x1832)!)
    try {
      const key = await session.via.getKeycode(0, 0, 0)
      const data = JSON.parse(await exportConfig(session, layout, 'builtin'))
      data.layers[0][0] = 0x002a
      const send = vi.spyOn(device, 'sendReport')
      data.vendorId = 0x1234
      await expect(importConfig(session, layout, JSON.stringify(data))).rejects.toThrow('vendor ID')
      expect(send).not.toHaveBeenCalled()
      data.vendorId = device.vendorId
      data.productId = 0x1834
      await expect(importConfig(session, layout, JSON.stringify(data))).rejects.toThrow('product ID')
      data.productId = 0x1832
      data.leds[9].pop()
      await expect(importConfig(session, layout, JSON.stringify(data))).rejects.toThrow('layer LED colors')
      expect(await session.via.getKeycode(0, 0, 0)).toBe(key)
    } finally {
      await session.close()
    }
  })

  it('rejects a left-handed backup on a right-handed keyboard before sending any HID report', async () => {
    const productId = 0x1832
    const source = await openSession(createSimulatedDevice({ productId }))
    const device = createSimulatedDevice({ productId })
    const receiver = await openSession(device)
    try {
      source.info.argos!.pointingSide = 'left'
      // Identical custom layouts do not override a known handedness mismatch.
      const layout = parseLayout(definitionFor(productId)!)
      const json = await exportConfig(source, layout, 'custom')
      expect(JSON.parse(json)).toMatchObject({ version: 8, handedness: 'left', definitionSource: 'custom' })
      const send = vi.spyOn(device, 'sendReport')
      await expect(importConfig(receiver, layout, json)).rejects.toThrow('handedness does not match')
      expect(send).not.toHaveBeenCalled()
    } finally {
      await Promise.all([source.close(), receiver.close()])
    }
  })

  it('rejects text slots outside the target byte or index limits before sending any HID report', async () => {
    const productId = 0x1832
    const device = createSimulatedDevice({ productId })
    const session = await openSession(device)
    try {
      const layout = parseLayout(definitionFor(productId)!)
      const data = JSON.parse(await exportConfig(session, layout, 'builtin'))
      const { maxLen } = data.textSlots
      const send = vi.spyOn(device, 'sendReport')
      data.textSlots.maxLen = maxLen + 2
      data.textSlots.slots[0] = 'é'.repeat(Math.floor(maxLen / 2) + 1)
      await expect(importConfig(session, layout, JSON.stringify(data))).rejects.toThrow(`TS_0 exceeds this keyboard’s ${maxLen} UTF-8 byte limit`)

      data.textSlots.slots[0] = ''
      data.textSlots.slots.push('')
      data.textSlots.slotCount++
      await expect(importConfig(session, layout, JSON.stringify(data))).rejects.toThrow('text slot count exceeds')
      expect(send).not.toHaveBeenCalled()
    } finally {
      await session.close()
    }
  })

  it('validates visible count and UTF-8 layer names before writing', async () => {
    const device = createSimulatedDevice({ productId: 0x1832 })
    const session = await openSession(device)
    try {
      const layout = parseLayout(definitionFor(0x1832)!)
      const data = JSON.parse(await exportConfig(session, layout, 'builtin'))
      const { maxLayers, nameMax } = await session.layerMeta!.info()
      const send = vi.spyOn(device, 'sendReport')
      data.layerMeta.visibleCount = maxLayers + 1
      await expect(importConfig(session, layout, JSON.stringify(data))).rejects.toThrow('visible layer count')
      data.layerMeta.visibleCount = 1
      data.layerMeta.names[maxLayers - 1] = 'é'.repeat(Math.floor(nameMax / 2) + 1)
      await expect(importConfig(session, layout, JSON.stringify(data))).rejects.toThrow(`layer ${maxLayers - 1} name exceeds`)
      expect(send.mock.calls.map(([, source]) => (ArrayBuffer.isView(source)
        ? new DataView(source.buffer, source.byteOffset, source.byteLength)
        : new DataView(source)).getUint8(0))).toEqual([0x08]) // Only the layer metadata capability read.
    } finally {
      await session.close()
    }
  })

  it('imports a version 4 backup without changing layer metadata', async () => {
    const session = await openSession(createSimulatedDevice({ productId: 0x1832 }))
    try {
      const layout = parseLayout(definitionFor(0x1832)!)
      const data = JSON.parse(await exportConfig(session, layout, 'builtin'))
      data.version = 4
      delete data.layerMeta
      data.textSlots.slots[0] = 'restored text'
      await session.layerMeta!.setName(0, 'keep me')
      await session.layerMeta!.setVisibleCount(3)
      const summary = await importConfig(session, layout, JSON.stringify(data))
      expect(summary.written).not.toContain('Layer metadata')
      expect(await session.layerMeta!.getName(0)).toBe('keep me')
      expect((await session.layerMeta!.info()).visibleCount).toBe(3)
      expect(await session.textSlots!.read(0)).toBe('restored text')
    } finally {
      await session.close()
    }
  })

  it('imports a version 3 backup without changing text slots', async () => {
    const productId = 0x1832
    const session = await openSession(createSimulatedDevice({ productId }))
    try {
      const layout = parseLayout(definitionFor(productId)!)
      const data = JSON.parse(await exportConfig(session, layout, 'builtin'))
      data.version = 3
      delete data.textSlots
      delete data.layerMeta
      data.layers[0][0] = 0x002a
      await session.textSlots!.write(0, 'keep me')
      const summary = await importConfig(session, layout, JSON.stringify(data))
      expect(summary.written).not.toContain('Text slots')
      expect(await session.via.getKeycode(0, 0, 0)).toBe(0x002a)
      expect(await session.textSlots!.read(0)).toBe('keep me')
    } finally {
      await session.close()
    }
  })

  it('restores a known-handedness Nano backup to VIA-only firmware when matrix positions match', async () => {
    const productId = 0x1832
    const source = await openSession(createSimulatedDevice({ productId }))
    const receiver = await openSession(createSimulatedDevice({ productId, argos: false }))
    try {
      const layout = parseLayout(definitionFor(productId)!)
      const reordered = { ...layout, keys: [...layout.keys].reverse() }
      // Match the VIA-only simulator's layer capacity to isolate handedness validation.
      source.info.layerCount = receiver.info.layerCount
      await source.via.setKeycode(0, 0, 0, 0x002a)
      await source.via.writeMacros(Uint8Array.of(0x41, 0))
      await source.textSlots!.write(0, 'Привет')
      const json = await exportConfig(source, layout, 'builtin')
      expect(JSON.parse(json).handedness).toBe('right')
      const summary = await importConfig(receiver, reordered, json)
      expect(summary.written).toContain('Keymap')
      expect(summary.written).toContain('Macros')
      expect(summary.skipped).toContain('Encoders')
      expect(summary.skipped).toContain('Text slots (not supported by this firmware)')
      expect(summary.skipped).toContain('Layer metadata (not supported by this firmware)')
      expect(await receiver.via.getKeycode(0, 0, 0)).toBe(0x002a)
      const restored = JSON.parse(await exportConfig(receiver, reordered, 'custom'))
      expect(restored).toMatchObject({ handedness: 'unknown', definitionSource: 'custom' })
      expect(restored.encoders).toBeUndefined()
      expect(restored.textSlots).toBeUndefined()
      expect(restored.layoutFingerprint).toBe(JSON.parse(json).layoutFingerprint)
      expect(restored.macros.bytes).toEqual(JSON.parse(json).macros.bytes.slice(0, restored.macros.bytes.length))

      const offset = (await source.via.getMacroBufferSize()) - 2
      await source.via.setMacroBuffer(offset, Uint8Array.of(0x42))
      await importConfig(source, layout, JSON.stringify(restored))
      expect(await source.via.getMacroBuffer(offset, 2)).toEqual(Uint8Array.of(0, 0))
    } finally {
      await Promise.all([source.close(), receiver.close()])
    }
  })

  it('rejects macro bytes that do not fit before sending any HID write', async () => {
    const productId = 0x1832
    const device = createSimulatedDevice({ productId, argos: false })
    const session = await openSession(device)
    try {
      const layout = parseLayout(definitionFor(productId)!)
      const data = JSON.parse(await exportConfig(session, layout, 'builtin'))
      const { count, bytes } = data.macros
      const marker = bytes.length - 1
      const send = vi.spyOn(device, 'sendReport')

      // The receiver's write marker cannot hold a nonzero byte from a larger backup.
      bytes[marker] = 0x41
      bytes.push(0)
      await expect(importConfig(session, layout, JSON.stringify(data))).rejects.toThrow('macro data does not fit')

      // The nonzero bytes fit, but the final macro terminator would land in the marker.
      bytes[marker] = 0
      bytes.fill(0x41, 0, marker - count + 1)
      await expect(importConfig(session, layout, JSON.stringify(data))).rejects.toThrow('macro data does not fit')

      const commands = send.mock.calls.map(([, source]) => (ArrayBuffer.isView(source)
        ? new DataView(source.buffer, source.byteOffset, source.byteLength)
        : new DataView(source)).getUint8(0))
      expect(commands).toEqual([0x0d, 0x0c, 0x0d, 0x0c]) // Only macro size and count reads.
    } finally {
      await session.close()
    }
  })

  it('backs up and restores a third-party device sharing the Nano PID without a per-LED RGB stride', async () => {
    const productId = 0x1832
    const vendorId = 0x1234
    const device = createSimulatedDevice({ productId })
    Object.defineProperty(device, 'vendorId', { value: vendorId })
    const session = await openSession(device)
    try {
      const definition = definitionFor(productId)!
      const layout = parseLayout(definition)
      session.info.matrix = definition.matrix // A matching custom VIA definition supplies the dimensions.
      expect(session.argos).not.toBeNull()
      expect(session.info.profile).toBeUndefined()
      const json = await exportConfig(session, layout, 'custom')
      const data = JSON.parse(json)
      expect(data).toMatchObject({ vendorId, productId, definitionSource: 'custom' })
      expect(data).not.toHaveProperty('leds')

      await session.via.setKeycode(0, 0, 0, 0x002a)
      data.leds = [] // Ignore LED data when no hardware profile supplies the stride.
      const summary = await importConfig(session, layout, JSON.stringify(data))
      expect(summary.skipped).toContain('Per-LED RGB (unknown hardware profile)')
      expect(summary.written).not.toContain('Per-LED RGB')
      expect(await exportConfig(session, layout, 'custom')).toBe(json)
    } finally {
      await session.close()
    }
  })

  it('skips per-LED RGB when the hardware profile has no LEDs', async () => {
    const productId = 0x1835
    const session = await openSession(createSimulatedDevice({ productId }))
    try {
      const layout = parseLayout(definitionFor(productId)!)
      expect(session.argos).not.toBeNull()
      expect(session.info.profile?.ledCount).toBe(0)
      const data = JSON.parse(await exportConfig(session, layout, 'builtin'))
      expect(data).not.toHaveProperty('leds')
      data.leds = []
      const summary = await importConfig(session, layout, JSON.stringify(data))
      expect(summary.skipped).toContain('Per-LED RGB')
      expect(summary.written).not.toContain('Per-LED RGB')
    } finally {
      await session.close()
    }
  })

  it.each([7, 6, 5])('restores a version %i keymap across Dilemma Max variants without writing incompatible sections', async version => {
    const sourceId = 'dilemma-4x6-4-procyon'
    const receiverId = 'dilemma-4x6-4'
    const source = await openSession(createSimulatedDevice({ variant: sourceId }))
    const receiver = await openSession(createSimulatedDevice({ variant: receiverId }))
    try {
      const sourceLayout = parseLayout(definitionForVariant(sourceId))
      const receiverLayout = parseLayout(definitionForVariant(receiverId))
      await source.via.setKeycode(0, 0, 0, 0x002a)
      await source.pointer!.setAutoMouseTime(450)
      await receiver.pointer!.setAutoMouseTime(1250)
      const led = { r: 1, g: 2, b: 3, custom: true, passthrough: false, on: true }
      await receiver.argos!.setLed(0, 0, led)
      const sourceHardware = parseHardwareKey(sourceId)!
      const receiverHardware = parseHardwareKey(receiverId)!
      const activeHardware = hardwareKey(receiverHardware.model, receiverHardware.hardware)
      const sourceHardwareKey = hardwareKey(sourceHardware.model, sourceHardware.hardware)
      const data = JSON.parse(await exportConfig(source, sourceLayout, 'builtin', sourceHardwareKey))
      expect(data).toMatchObject({ hardwareKey: sourceHardwareKey, pointerType: 1, ledCount: 104 })
      expect(data.leds[0]).toHaveLength(104)
      data.version = version
      if (version < 7) {
        data.variantId = sourceId
        delete data.hardwareKey
      }
      if (version === 5) {
        delete data.variantId
        delete data.pointerType
        delete data.ledCount
      }

      const summary = await importConfig(receiver, receiverLayout, JSON.stringify(data), undefined, activeHardware)
      expect(summary.skipped).toContain('Pointing settings (pointing device type differs)')
      expect(summary.skipped).toContain('Per-LED RGB (LED count differs: backup 104, keyboard 102)')
      expect(summary.written).toContain('Keymap')
      expect(await receiver.via.getKeycode(0, 0, 0)).toBe(0x002a)
      expect(await receiver.pointer!.getAutoMouseTime()).toBe(1250)
      expect(await receiver.argos!.getLed(0, 0)).toEqual(led)
    } finally {
      await Promise.all([source.close(), receiver.close()])
    }
  })

  it('skips pointer settings when the second sensor differs despite an identical primary probe', async () => {
    const model = 'dilemma-3x5-3'
    const from = { left: { pointer: 'cirque', encoder: false }, right: { pointer: 'trackball', encoder: true } } as const
    const to = { ...from, right: { pointer: 'procyon', encoder: true } } as const
    const source = await openSession(createSimulatedDevice({ model, hardware: from }))
    const receiver = await openSession(createSimulatedDevice({ model, hardware: to }))
    try {
      const sourceLayout = parseLayout(buildDefinition(model, from))
      const receiverLayout = parseLayout(buildDefinition(model, to))
      expect(source.info.pointerType).toBe(receiver.info.pointerType)
      await source.pointer!.setAutoMouseTime(300)
      await receiver.pointer!.setAutoMouseTime(500)
      const backup = await exportConfig(source, sourceLayout, 'builtin', hardwareKey(model, from))
      expect(JSON.parse(backup).encoders[0]).toHaveLength(1)
      const summary = await importConfig(receiver, receiverLayout, backup, undefined, hardwareKey(model, to))
      expect(summary.written).toContain('Keymap')
      expect(summary.written).toContain('Encoders')
      expect(summary.skipped).toContain('Pointing settings (pointing device type differs)')
      expect(await receiver.pointer!.getAutoMouseTime()).toBe(500)
    } finally {
      await Promise.all([source.close(), receiver.close()])
    }
  })

  it.each([
    ['L-cirque+enc/R-none+enc', 'L-cirque/R-none+enc', [0, 1], 1],
    ['L-cirque+enc/R-none+enc', 'L-cirque/R-none+enc', [0], 0],
    ['L-none+enc/R-trackball+enc', 'L-none+enc/R-trackball', [0, 1], 0],
  ] as const)('migrates Charybdis backup %s to %s (saved indices %j)', async (oldKey, newKey, indices, sourceIndex) => {
    const model = 'charybdis-3x6'
    const active = `${model}:${newKey}`
    const hardware = parseHardwareKey(active)!.hardware
    const session = await openSession(createSimulatedDevice({ model, hardware }))
    try {
      const layout = parseLayout(buildDefinition(model, hardware))
      const data = JSON.parse(await exportConfig(session, layout, 'builtin', active))
      data.hardwareKey = `${model}:${oldKey}`
      data.layers[0][0] = 0x002a
      data.encoderIndices = indices
      const bindings = [{ ccw: 0x002b, cw: 0x002c }, { ccw: 0x002d, cw: 0x002e }]
      data.encoders = data.layers.map(() => indices.map(index => bindings[index]))
      const summary = await importConfig(session, layout, JSON.stringify(data), undefined, active)
      expect(summary.written).toEqual(expect.arrayContaining(['Keymap', 'Encoders']))
      expect(summary.skipped).toContain('Encoders sharing a pointing-device mount')
      expect(await session.via.getKeycode(0, 0, 0)).toBe(0x002a)
      expect(await session.via.getEncoder(0, 0, false)).toBe(data.encoders[0][sourceIndex].ccw)
      expect(await session.via.getEncoder(0, 0, true)).toBe(data.encoders[0][sourceIndex].cw)
    } finally {
      await session.close()
    }
  })

  it('round-trips expanded capacities, and preflights atomic heap replacements before any writes', async () => {
    const source = await openSession(createSimulatedDevice({ productId: 0x1834, expanded: true }))
    const device = createSimulatedDevice({ productId: 0x1834, expanded: true, textSlotHeapSize: 1024 })
    const receiver = await openSession(device)
    try {
      const layout = parseLayout(definitionFor(0x1834)!)
      const text = 'é'.repeat(256)
      const led = { r: 1, g: 2, b: 3, custom: true, passthrough: false, on: true }
      await source.textSlots!.write(255, text)
      await source.via.setKeycode(31, 0, 0, 0x7f3f)
      await source.layerMeta!.setName(31, 'é'.repeat(12))
      await source.argos!.setLed(31, 40, led)
      await receiver.textSlots!.write(255, 'x'.repeat(1000))
      const original = await exportConfig(source, layout, 'builtin')
      const data = JSON.parse(original)
      expect(data).toMatchObject({ version: 8, layerCount: 32, textSlots: { slotCount: 256, maxLen: 1024 }, macros: { count: 128 } })
      expect(data.argos.tapDances).toHaveLength(255)
      expect(data.leds).toHaveLength(32)
      const send = vi.spyOn(device, 'sendReport')
      await expect(importConfig(receiver, layout, original)).rejects.toThrow('shared heap')
      expect(send.mock.calls.every(([, report]) => {
        const bytes = report as Uint8Array
        return bytes[0] === 0x08 // Only preflight capacity and slot reads.
      })).toBe(true)
      expect(await receiver.textSlots!.read(255)).toBe('x'.repeat(1000))
      await receiver.textSlots!.write(255, '')
      await receiver.textSlots!.write(255 - 1, 'y'.repeat(1000))
      const restored = await importConfig(receiver, layout, original)
      expect(restored.written).toContain('Text slots')
      expect(await receiver.textSlots!.read(254)).toBe('')
      expect(await receiver.textSlots!.read(255)).toBe(text)
      expect(await receiver.via.getKeycode(31, 0, 0)).toBe(0x7f3f)
      expect(await receiver.layerMeta!.getName(31)).toBe('é'.repeat(12))
      expect(await receiver.argos!.getLed(31, 40)).toEqual(led)
    } finally {
      await Promise.all([source.close(), receiver.close()])
    }
  })

  it('restores v8 tap-hold and OS profiles and validates them before any writes', async () => {
    const opts = { productId: 0x1832, tapHold: true, osProfile: true } as const
    const source = await openSession(createSimulatedDevice(opts))
    const device = createSimulatedDevice(opts)
    const receiver = await openSession(device)
    try {
      const layout = parseLayout(definitionFor(opts.productId)!)
      const inherit = { permissiveHold: 'inherit', holdOnOtherKeyPress: 'inherit', chordalHold: 'inherit', tappingTerm: 0 } as const
      const override = { ...inherit, permissiveHold: 'off', chordalHold: 'on', tappingTerm: 365 } as const
      const profile = { enabled: true, swapCtrlGui: true, defaultLayer: 3 }
      const global = { ...await source.tapHold!.getGlobal(), tappingTerm: 290, flowTap: false }
      await source.tapHold!.setGlobal(global)
      await source.tapHold!.setKey(0, 2, override)
      await receiver.tapHold!.setKey(0, 1, override)
      await source.osProfile!.setProfile(HostOs.MacOS, profile)
      const json = await exportConfig(source, layout, 'builtin')
      const send = vi.spyOn(device, 'sendReport')
      const badKey = JSON.parse(json)
      badKey.tapHold.keys[0][2].chordalHold = 'yes'
      await expect(importConfig(receiver, layout, JSON.stringify(badKey))).rejects.toThrow('chordal hold override')
      const badOs = JSON.parse(json)
      badOs.osProfiles[HostOs.MacOS].defaultLayer = 8
      await expect(importConfig(receiver, layout, JSON.stringify(badOs))).rejects.toThrow('OS profile default layer')
      expect(send.mock.calls.every(([, report]) => (report as Uint8Array)[0] === 0x08)).toBe(true)
      expect((await importConfig(receiver, layout, json)).written).toEqual(expect.arrayContaining(['Tap-hold', 'OS profiles']))
      expect(await receiver.tapHold!.getGlobal()).toEqual(global)
      expect(await receiver.tapHold!.getKey(0, 2)).toEqual(override)
      expect(await receiver.tapHold!.getKey(0, 1)).toEqual(inherit)
      expect(await receiver.osProfile!.getProfile(HostOs.MacOS)).toEqual(profile)
      expect((await receiver.osProfile!.info()).applied).toBe(false)

      const prior = JSON.parse(json)
      prior.version = 7
      delete prior.tapHold
      delete prior.osProfiles
      expect((await importConfig(receiver, layout, JSON.stringify(prior))).written).not.toContain('Tap-hold')
      expect(await receiver.tapHold!.getKey(0, 2)).toEqual(override)
    } finally {
      await Promise.all([source.close(), receiver.close()])
    }
  })

  it('imports an eight-layer legacy backup on expanded firmware without changing later key/RGB layers', async () => {
    const productId = 0x1834
    const source = await openSession(createSimulatedDevice({ productId }))
    const receiver = await openSession(createSimulatedDevice({ productId, expanded: true }))
    try {
      const layout = parseLayout(definitionFor(productId)!)
      await source.via.setKeycode(7, 0, 0, 0x002b)
      await source.textSlots!.write(31, 'legacy')
      await receiver.via.setKeycode(31, 0, 0, 0x002a)
      const highLed = await receiver.argos!.getLed(31, 40)
      const data = JSON.parse(await exportConfig(source, layout, 'builtin'))
      data.version = 6
      data.variantId = null
      delete data.hardwareKey
      delete data.encoderIndices
      await importConfig(receiver, layout, JSON.stringify(data))
      expect(await receiver.via.getKeycode(7, 0, 0)).toBe(0x002b)
      expect(await receiver.via.getKeycode(31, 0, 0)).toBe(0x002a)
      expect(await receiver.textSlots!.read(31)).toBe('legacy')
      expect(await receiver.argos!.getLed(31, 40)).toEqual(highLed)
    } finally {
      await Promise.all([source.close(), receiver.close()])
    }
  })

  it('rejects a different layout and unverifiable older versions before sending any HID report', async () => {
    const productId = 0x1832
    const device = createSimulatedDevice({ productId, argos: false })
    const session = await openSession(device)
    try {
      const layout = parseLayout(definitionFor(productId)!)
      const json = await exportConfig(session, layout, 'builtin')
      const send = vi.spyOn(device, 'sendReport')
      const different = { ...layout, keys: layout.keys.slice(1) }
      await expect(importConfig(session, different, json)).rejects.toThrow('layout fingerprint does not match')
      const old = JSON.parse(json)
      old.version = 2
      delete old.vendorId
      await expect(importConfig(session, layout, JSON.stringify(old))).rejects.toThrow('version 2 does not record the vendor ID')
      old.version = 1
      delete old.handedness
      delete old.definitionSource
      delete old.layoutFingerprint
      await expect(importConfig(session, layout, JSON.stringify(old))).rejects.toThrow('version 1 does not record handedness or layout')
      expect(send).not.toHaveBeenCalled()
    } finally {
      await session.close()
    }
  })
})
