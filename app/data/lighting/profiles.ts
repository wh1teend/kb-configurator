import { charybdisProfile } from '~/lib/protocol/profiles'

// Both splinktegrated_rev1 EC11 builds inherit charybdis/info.json's animation enables.
// IDs follow rgb_matrix_effects.inc, with reactive/framebuffer effects enabled by
// rgb_matrix/post_config.h and no community or custom effects appended.
const ec11Effects = [
  'Off',
  'Solid Color',
  'Alphas / Mods',
  'Gradient Up / Down',
  'Gradient Left / Right',
  'Breathing',
  'Band Saturation',
  'Band Brightness',
  'Pinwheel Band Saturation',
  'Pinwheel Band Brightness',
  'Spiral Band Saturation',
  'Spiral Band Brightness',
  'Rainbow Cycle',
  'Cycle Left / Right',
  'Cycle Up / Down',
  'Rainbow Moving Chevron',
  'Cycle Out / In',
  'Dual Cycle Out / In',
  'Cycle Pinwheel',
  'Cycle Spiral',
  'Dual Beacon',
  'Rainbow Beacon',
  'Rainbow Pinwheels',
  'Raindrops',
  'Jellybean Raindrops',
  'Hue Breathing',
  'Hue Pendulum',
  'Hue Wave',
  'Pixel Rain',
  'Pixel Flow',
  'Pixel Fractal',
  'Typing Heatmap',
  'Digital Rain',
  'Solid Reactive Simple',
  'Solid Reactive',
  'Solid Reactive Wide',
  'Solid Reactive Multiwide',
  'Solid Reactive Cross',
  'Solid Reactive Multicross',
  'Solid Reactive Nexus',
  'Solid Reactive Multinexus',
  'Splash',
  'Multisplash',
  'Solid Splash',
  'Solid Multisplash',
] as const

type LightingProfile = {
  effects: readonly string[]
  ledMatrix: readonly (readonly (number | null)[])[]
}

// g_led_config matrix rows from charybdis/{3x6,3x5}/*.c; null is NO_LED.
export const lightingProfiles: Partial<Record<number, LightingProfile>> = {
  0x1834: {
    effects: ec11Effects,
    ledMatrix: [
      [0, 5, 6, 11, 12, 15],
      [1, 4, 7, 10, 13, 16],
      [2, 3, 8, 9, 14, 17],
      [null, 20, null, 18, 19, null],
      [21, 26, 27, 32, 33, 36],
      [22, 25, 28, 31, 34, 37],
      [23, 24, 29, 30, 35, 38],
      [null, 41, null, 39, 40, null],
    ],
  },
  0x1832: {
    effects: ec11Effects,
    ledMatrix: [
      [2, 3, 8, 9, 12],
      [1, 4, 7, 10, 13],
      [0, 5, 6, 11, 14],
      [17, null, 15, 16, null],
      [20, 21, 26, 27, 30],
      [19, 22, 25, 28, 31],
      [18, 23, 24, 29, 32],
      [33, null, 34, null, null],
    ],
  },
}

export function ledIndexAt(productId: number, row: number, col: number): number | undefined {
  const index = lightingProfiles[productId]?.ledMatrix[row]?.[col]
  const limit = charybdisProfile(productId)?.ledCount ?? 0
  // Mini's synthetic LED 41 aliases LED 0 on the next Argos layer.
  if (index != null && index < limit) return index
}
