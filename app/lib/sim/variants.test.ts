import { expect, it, vi } from 'vitest'
import { definitionForVariant, KEYBOARD_VARIANTS, parseLayout, resolveConnectedVariant, variantsFor } from '../keyboards'
import { HidUnsupportedError } from '../protocol/bytes'
import { openSession } from '../protocol/session'
import { createSimulatedDevice } from './device'

// Counts correspond to QMK keyboard.json, vendor config.h, and encoder_map.
// Argos's LED table stride may be smaller than QMK's RGB Matrix count.
const variants = [
  ['charybdis-3x5', 0x1832, 8, 5, 36, 36, 0, 2, 0x14, 0],
  ['charybdis-3x5-ec11', 0x1832, 8, 5, 36, 36, 2, 2, 0x14, 0xda],
  ['charybdis-3x5-left', 0x1832, 8, 5, 36, 36, 0, 2, 0x14, 0],
  ['charybdis-3x6', 0x1834, 8, 6, 42, 41, 0, 2, 0xe3, 0],
  ['charybdis-3x6-ec11', 0x1834, 8, 6, 42, 41, 2, 2, 0xe3, 0xda],
  ['charybdis-3x6-left', 0x1834, 8, 6, 42, 41, 0, 2, 0xe3, 0],
  ['charybdis-4x6', 0x1833, 10, 6, 58, 56, 0, 2, 0x29, 0],
  ['charybdis-4x6-left', 0x1833, 10, 6, 58, 56, 0, 2, 0x29, 0],
  ['dilemma-3x5-2', 0x1835, 8, 5, 0, 0, 0, 3, 0x14, 0],
  ['dilemma-3x5-3', 0x1836, 8, 5, 72, 72, 2, 3, 0x14, 0xd9],
  ['dilemma-3x5-3-procyon', 0x1836, 8, 5, 72, 72, 2, 1, 0x14, 0xd9],
  ['dilemma-3x5-3-trackball', 0x1836, 8, 5, 72, 72, 2, 2, 0x14, 0xd9],
  ['dilemma-4x6-4', 0x1837, 10, 6, 104, 102, 2, 3, 0x29, 0xda],
  ['dilemma-4x6-4-procyon', 0x1837, 10, 6, 104, 104, 2, 1, 0x29, 0xda],
] as const

it('covers every registered demo variant', () => {
  expect(new Set(variants.map(([id]) => id))).toEqual(new Set(KEYBOARD_VARIANTS.map(({ id }) => id)))
  expect(() => createSimulatedDevice({ variant: 'unregistered' })).toThrow('Unknown demo keyboard')
})

it.each(variants)('opens and probes %s', async (variant, productId, rows, cols, matrixLedCount, ledCount, encoderCount, pointerType, keycode, cw) => {
  const { info, via, argos, pointer, close } = await openSession(createSimulatedDevice({ variant }))
  try {
    expect(info.productId).toBe(productId)
    expect(info.layerCount).toBe(8)
    expect(info.profile).toMatchObject({ matrixLedCount, ledCount, encoderCount })
    expect(definitionForVariant(variant).matrix).toEqual(info.matrix)
    expect(info.encoders).toBe(encoderCount > 0)
    expect(info.pointerType).toBe(pointerType)
    expect((await pointer!.getDeviceInfo()).type).toBe(pointerType)
    expect(await pointer!.getModeInfo(0)).toMatchObject({ dpi: 700, dpiStep: 100 })
    expect(info.argos?.pointingSide).toBe(variant.endsWith('-left') ? 'left' : 'right')
    expect(await via.getKeycode(0, 0, 0)).toBe(keycode)
    if (encoderCount) {
      expect(await via.getEncoder(0, 0, true)).toBe(cw)
      expect(await via.getEncoder(0, encoderCount, true)).toBe(0)
      if (variant.startsWith('dilemma')) expect(await via.getEncoder(0, 1, true)).toBe(0x00a9)
    } else {
      await expect(via.getEncoder(0, 0, true)).rejects.toBeInstanceOf(HidUnsupportedError)
    }
    if (ledCount) {
      const led = { r: 12, g: 23, b: 34, passthrough: false, on: true, custom: true }
      await argos!.setLed(0, ledCount - 1, led)
      expect(await argos!.getLed(0, ledCount - 1)).toEqual(led)
      await expect(argos!.getLed(0, ledCount)).rejects.toThrow('LED index')
    } else {
      await expect(via.getRgbEffect()).rejects.toBeInstanceOf(HidUnsupportedError)
      await expect(argos!.getLed(0, 0)).rejects.toThrow('no Argos LED matrix')
    }
  } finally {
    await close()
  }
})

it.each([
  ['charybdis-3x5', 1, 0, 0x0004, 0x2804],
  ['charybdis-3x6', 2, 1, 0x001d, 0x431d],
] as const)('uses the VIA probe to resolve %s and legacy right-handed preferences', async (id, row, col, stockKey, ec11Key) => {
  const ec11Id = `${id}-ec11`
  const stock = await openSession(createSimulatedDevice({ variant: id, argos: false }))
  const retrofit = await openSession(createSimulatedDevice({ variant: ec11Id, argos: false }))
  try {
    expect(stock.argos).toBeNull()
    expect(retrofit.argos).toBeNull()
    expect(stock.info.encoders).toBe(false)
    expect(retrofit.info.encoders).toBe(true)
    expect(await stock.via.getKeycode(0, row, col)).toBe(stockKey)
    expect(await retrofit.via.getKeycode(0, row, col)).toBe(ec11Key)

    const supported = variantsFor(stock.info.productId)
    const vanilla = resolveConnectedVariant(supported, stock.info, id)
    expect(vanilla.candidates.map(variant => variant.id)).toEqual([id, `${id}-left`])
    expect(vanilla.preferred?.id).toBe(id)
    expect(resolveConnectedVariant(supported, stock.info, `${id}-left`).preferred?.id).toBe(`${id}-left`)
    expect(resolveConnectedVariant(supported, stock.info, ec11Id).preferred).toBeUndefined()
    const detected = resolveConnectedVariant(supported, retrofit.info, id)
    expect(detected.candidates.map(variant => variant.id)).toEqual([ec11Id])
    expect(detected.preferred?.id).toBe(ec11Id)

    const standard = parseLayout(definitionForVariant(id))
    const ec11 = parseLayout(definitionForVariant(ec11Id))
    expect(standard.keys.some(key => key.encoder !== undefined)).toBe(false)
    expect(ec11.keys.filter(key => key.encoder !== undefined).map(key => key.encoder)).toEqual([0])
    expect(standard.keys.map(({ row, col }) => [row, col])).toEqual(ec11.keys.map(({ row, col }) => [row, col]))
  } finally {
    await stock.close()
    await retrofit.close()
  }
})

it('keeps the Dilemma encoder map when simulating VIA without Argos', async () => {
  const { via, argos, pointer, info, close } = await openSession(createSimulatedDevice({ variant: 'dilemma-4x6-4', argos: false }))
  try {
    expect(argos).toBeNull()
    expect(pointer).toBeNull()
    expect(info.encoders).toBe(true)
    expect(info.layerCount).toBe(8)
    expect(await via.getEncoder(0, 0, false)).toBe(0x00d9)
    expect(await via.getEncoder(7, 1, true)).toBe(1)
  } finally {
    await close()
  }
})

it('requires Max hardware confirmation when Argos does not identify its pointer driver', async () => {
  const device = createSimulatedDevice({ variant: 'dilemma-4x6-4-procyon', pointer: false })
  const send = vi.spyOn(device, 'sendReport')
  const session = await openSession(device)
  const argos = session.argos!
  const led = { r: 12, g: 23, b: 34, passthrough: false, on: true, custom: true }
  try {
    expect(session.info.profile?.ledCount).toBeUndefined()
    send.mockClear()
    await expect(argos.setLed(1, 0, led)).rejects.toThrow('Confirm the keyboard hardware')
    await expect(argos.getLed(1, 0)).rejects.toThrow('Confirm the keyboard hardware')
    expect(send).not.toHaveBeenCalled()

    session.applyVariantProfile(1)
    const procyon = session.argos!
    expect(procyon).not.toBe(argos)
    expect(session.info.profile?.ledCount).toBe(104)
    expect(session.info.pointerType).toBeUndefined()
    await procyon.setLed(1, 103, led)
    expect(await procyon.getLed(1, 103)).toEqual(led)
    await expect(procyon.setLed(1, 104, led)).rejects.toThrow('LED index')
    await expect(argos.getLed(1, 0)).rejects.toThrow('Confirm the keyboard hardware')

    // A published session snapshot must be able to switch again.
    const published = { ...session }
    published.applyVariantProfile(3)
    expect(published.argos).not.toBe(procyon)
    expect(published.info.profile?.ledCount).toBe(102)
    await expect(published.argos!.getLed(1, 103)).rejects.toThrow('LED index')
    expect(await procyon.getLed(1, 103)).toEqual(led)

    const cirque = published.argos
    published.applyVariantProfile(undefined)
    expect(published.argos).not.toBe(cirque)
    expect(published.info.profile?.ledCount).toBeUndefined()
    await expect(published.argos!.setLed(1, 0, led)).rejects.toThrow('Confirm the keyboard hardware')
  } finally {
    await session.close()
  }
})

it('does not overwrite a positively identified Max LED stride', async () => {
  const session = await openSession(createSimulatedDevice({ variant: 'dilemma-4x6-4' }))
  const argos = session.argos
  try {
    session.applyVariantProfile(1)
    expect(session.argos).toBe(argos)
    expect(session.info.pointerType).toBe(3)
    expect(session.info.profile?.ledCount).toBe(102)
  } finally {
    await session.close()
  }
})
