// Charybdis/info.json and the RGB-equipped Dilemma variants enable the same effects.
// IDs follow rgb_matrix_effects.inc, including reactive and framebuffer effects.
export const rgbEffects = [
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

type LedMatrix = readonly (readonly (number | null)[])[]

// Charybdis uses g_led_config from each size's .c file (identical for left-handed
// variants). Dilemma uses the index of each matrix vertex in keyboard.json's
// rgb_matrix.layout. Within each Dilemma PID, the coordinate/index pairs match.
const ledMatrices: Partial<Record<number, LedMatrix>> = {
  0x1833: [
    [0, 7, 8, 15, 16, 20],
    [1, 6, 9, 14, 17, 21],
    [2, 5, 10, 13, 18, 22],
    [3, 4, 11, 12, 19, 23],
    [null, 28, 24, 26, 27, 25],
    [29, 36, 37, 44, 45, 49],
    [30, 35, 38, 43, 46, 50],
    [31, 34, 39, 42, 47, 51],
    [32, 33, 40, 41, 48, 52],
    [null, 53, 55, 54],
  ],
  0x1834: [
    [0, 5, 6, 11, 12, 15],
    [1, 4, 7, 10, 13, 16],
    [2, 3, 8, 9, 14, 17],
    [null, 20, null, 18, 19],
    [21, 26, 27, 32, 33, 36],
    [22, 25, 28, 31, 34, 37],
    [23, 24, 29, 30, 35, 38],
    [null, 41, null, 39, 40],
  ],
  0x1832: [
    [2, 3, 8, 9, 12],
    [1, 4, 7, 10, 13],
    [0, 5, 6, 11, 14],
    [17, null, 15, 16],
    [20, 21, 26, 27, 30],
    [19, 22, 25, 28, 31],
    [18, 23, 24, 29, 32],
    [33, null, 34],
  ],
  0x1836: [
    [22, 21, 20, 19, 18],
    [23, 24, 25, 26, 27],
    [32, 31, 30, 29, 28],
    [34, 35, 33],
    [58, 57, 56, 55, 54],
    [59, 60, 61, 62, 63],
    [68, 67, 66, 65, 64],
    [70, 71, 69],
  ],
  0x1837: [
    [29, 28, 27, 26, 25, 24],
    [30, 31, 32, 33, 34, 35],
    [41, 40, 39, 38, 37, 36],
    [42, 43, 44, 45, 46, 47],
    [null, 49, 50, 48, 51],
    [81, 80, 79, 78, 77, 76],
    [82, 83, 84, 85, 86, 87],
    [93, 92, 91, 90, 89, 88],
    [94, 95, 96, 97, 98, 99],
    [null, 101, 102, 100, 103],
  ],
}

export function ledIndexAt(productId: number, stride: number, row: number, col: number): number | undefined {
  const index = ledMatrices[productId]?.[row]?.[col]
  // QMK matrix LEDs beyond the probed Argos stride alias the next layer.
  if (index != null && index < stride) return index
}
