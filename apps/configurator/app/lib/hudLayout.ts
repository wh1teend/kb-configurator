import type { LayerData } from '~/composables/useKeymap'
import type { HudIdentity, HudLayout } from '~/generated/protocol'
import type { Layout } from './keyboards'
import { keyLegend } from './legends'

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
