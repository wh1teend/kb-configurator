import type { LayerData } from '~/composables/useKeymap'
import type { Layout } from './keyboards'
import { keyLegend } from './legends'

export const HUD_LAYER_COUNT = 32
export interface HudIdentity {
  vid: number
  pid: number
  name: string
}

export interface HudLayout extends HudIdentity {
  keys: (Pick<Layout['keys'][number], 'x' | 'y' | 'w' | 'h' | 'r' | 'rx' | 'ry'> & { id: string })[]
  layers: { index: number; name: string; color: string; legends: Record<string, { label: string; sub?: string }> }[]
}
export function buildHudLayout(
  identity: HudIdentity,
  layout: Layout,
  names: readonly string[],
  keymap: readonly LayerData[],
  colors: readonly string[],
  language: Parameters<typeof keyLegend>[1],
): HudLayout {
  const keys = layout.keys.map(({ row, col, x, y, w, h, r, rx, ry }) => ({
    id: `${row},${col}`, x, y, w, h, r, rx, ry,
  }))
  return {
    ...identity,
    keys,
    layers: keymap.map(({ keys: codes }, index) => ({
      index, name: names[index]!, color: colors[index % colors.length]!,
      legends: Object.fromEntries(keys.flatMap(({ id }) => {
        const code = codes.get(id)
        if (code === undefined) return []
        // Use the slot's title, not a preview of potentially private text.
        const { label, secondary, badge, shift } = keyLegend(code, language, names)
        const sub = secondary ?? badge ?? shift
        return [[id, { label, ...(sub && { sub }) }]]
      })),
    })),
  }
}
