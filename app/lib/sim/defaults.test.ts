import { expect, it } from 'vitest'
import { openSession } from '../protocol/session'
import { createSimulatedDevice } from './device'

it.each([
  {
    productId: 0x1834,
    cols: 6,
    compiledLayers: 4,
    samples: [
      [0, 0, 0, 0x00e3], // KC_LGUI
      [0, 2, 1, 0x431d], // LT(3, KC_Z)
      [0, 3, 0, 0x0000], // unused matrix position
      [0, 3, 1, 0x5221], // MO(1)
      [3, 0, 4, 0x7e00], // DPI_MOD
      [3, 3, 4, 0x00d1], // MS_BTN1
    ],
  },
  {
    productId: 0x1832,
    cols: 5,
    compiledLayers: 7,
    samples: [
      [0, 0, 0, 0x0014], // KC_Q
      [0, 1, 0, 0x2804], // LGUI_T(KC_A)
      [0, 2, 0, 0x441d], // LT(4, KC_Z)
      [0, 3, 1, 0x0000], // unused matrix position
      [4, 0, 3, 0x7e00], // DPI_MOD
      [4, 3, 3, 0x00d1], // MS_BTN1
      [6, 0, 0, 0x022f], // S(KC_LBRC)
    ],
  },
] as const)('loads and resets the compiled keymap for PID $productId', async ({ productId, cols, compiledLayers, samples }) => {
  const { via, close, info } = await openSession(createSimulatedDevice({ productId }))
  try {
    for (const [layer, row, col, code] of samples) {
      expect(await via.getKeycode(layer, row, col)).toBe(code)
    }
    for (let layer = compiledLayers; layer < info.layerCount; layer++) {
      expect(await via.getLayer(layer, 8, cols)).toEqual(new Uint16Array(8 * cols).fill(1))
    }
    await via.setKeycode(0, 0, 0, 0x1234)
    expect(await via.getKeycode(0, 0, 0)).toBe(0x1234)
    await via.resetKeymap()
    expect(await via.getKeycode(0, 0, 0)).toBe(samples[0][3])
  } finally {
    await close()
  }
})
