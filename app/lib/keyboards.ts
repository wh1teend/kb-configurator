// VIA keyboard definitions (v3 JSON) and a minimal KLE layout parser.
// Supports what the Charybdis definitions use: x/y offsets, w/h, rotation
// (r/rx/ry), decals (`d`), legends `row,col` (top-left) and `eN` (centre).

import mini from '~/data/keyboards/charybdis_3x6.json'
import nano from '~/data/keyboards/charybdis_3x5.json'

export interface CustomKeycode {
  name: string
  title: string
  shortName: string
}

export interface KeyboardDefinition {
  name: string
  vendorId: string
  productId: string
  matrix: { rows: number; cols: number }
  customKeycodes?: CustomKeycode[]
  layouts: { keymap: unknown[][] }
}

export interface LayoutKey {
  row: number
  col: number
  /** Encoder index when this key also carries an encoder (`eN` legend). */
  encoder?: number
  x: number
  y: number
  w: number
  h: number
  /** Rotation in degrees around (rx, ry), in key units. */
  r: number
  rx: number
  ry: number
}

export interface Layout {
  keys: LayoutKey[]
  width: number
  height: number
}

const definitions: KeyboardDefinition[] = [mini as KeyboardDefinition, nano as KeyboardDefinition]

export function definitionFor(productId: number): KeyboardDefinition | undefined {
  return definitions.find(d => Number.parseInt(d.productId, 16) === productId)
}

interface KleProps {
  x?: number
  y?: number
  w?: number
  h?: number
  r?: number
  rx?: number
  ry?: number
  d?: boolean
}

export function parseLayout(def: KeyboardDefinition): Layout {
  const keys: LayoutKey[] = []
  // KLE cursor state; rotation origin resets x/y as KLE does.
  let r = 0
  let rx = 0
  let ry = 0
  let y = 0
  for (const row of def.layouts.keymap) {
    let x = rx
    let props: KleProps = {}
    for (const item of row) {
      if (typeof item !== 'string') {
        props = { ...props, ...(item as KleProps) }
        if (props.r !== undefined) r = props.r
        if (props.rx !== undefined || props.ry !== undefined) {
          rx = props.rx ?? rx
          ry = props.ry ?? ry
          x = rx
          y = ry
        }
        continue
      }
      x += props.x ?? 0
      y += props.y ?? 0
      const w = props.w ?? 1
      const h = props.h ?? 1
      if (!props.d) {
        const legends = item.split('\n')
        const rc = /^(\d+),(\d+)$/.exec(legends[0] ?? '')
        if (rc) {
          const enc = /^e(\d+)$/.exec(legends[9] ?? '')
          keys.push({
            row: Number(rc[1]),
            col: Number(rc[2]),
            encoder: enc ? Number(enc[1]) : undefined,
            x, y, w, h, r, rx, ry,
          })
        }
      }
      x += w
      props = {}
    }
    y += 1
  }
  const width = Math.max(...keys.map(k => k.x + k.w))
  const height = Math.max(...keys.map(k => k.y + k.h))
  return { keys, width, height }
}
