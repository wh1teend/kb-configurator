import { describe, expect, it } from 'vitest'
import { exportConfig, importConfig } from './backup'
import { openSession } from './protocol/session'
import { createSimulatedDevice } from './sim/device'

describe('keyboard configuration backup', () => {
  it('restores every writable section on the simulated Mini', async () => {
    const session = await openSession(createSimulatedDevice({ productId: 0x1834 }))
    const { via, argos, pointer } = session
    try {
      await via.setEncoder(4, 1, false, 0x002b) // The nonphysical slot also lives in EEPROM.
      await via.writeMacros(Uint8Array.of(0x48, 0x69, 0))
      await argos!.setCombo(0, { result: 4, keys: [6, 7, 8, 9] })
      await argos!.setTapDance(0, { onTap: 4, onHold: 5, onDoubleTap: 6, onTapHold: 7, tappingTerm: 230 })
      await via.setKeycode(0, 0, 0, 0x5700)
      await via.setRgbEffect(0)
      const original = await exportConfig(session)

      await via.setKeycode(0, 0, 0, 0x002a)
      await via.setEncoder(4, 1, false, 0x002c)
      await via.resetMacros()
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
      const summary = await importConfig(session, original, event => progress.push(event.completed))
      expect(summary.skipped).toEqual([])
      expect(progress[0]).toBe(0)
      expect(progress.at(-1)).toBe(summary.written.length)
      expect(await exportConfig(session)).toBe(original)
    } finally {
      await session.close()
    }
  })

  it('rejects a different product ID and a malformed late section before any writes', async () => {
    const session = await openSession(createSimulatedDevice({ productId: 0x1832 }))
    try {
      const key = await session.via.getKeycode(0, 0, 0)
      const data = JSON.parse(await exportConfig(session))
      data.layers[0][0] = 0x002a
      data.productId = 0x1834
      await expect(importConfig(session, JSON.stringify(data))).rejects.toThrow('product ID')
      data.productId = 0x1832
      data.leds[9].pop()
      await expect(importConfig(session, JSON.stringify(data))).rejects.toThrow('layer LED colors')
      expect(await session.via.getKeycode(0, 0, 0)).toBe(key)
    } finally {
      await session.close()
    }
  })
})
