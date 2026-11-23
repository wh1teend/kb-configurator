// VIA keyboard definitions (v3 JSON) and a minimal KLE layout parser.
// Supports what the Charybdis definitions use: x/y offsets, w/h, rotation
// (r/rx/ry), decals (`d`), legends `row,col` (top-left) and `eN` (centre).

import mini from '~/data/keyboards/charybdis_3x6.json'
import nano from '~/data/keyboards/charybdis_3x5.json'
import miniLeft from '~/data/keyboards/charybdis_3x6_left.json'
import nanoLeft from '~/data/keyboards/charybdis_3x5_left.json'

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
  /** Trackball center in built-in layout coordinates, not a matrix key. */
  trackball?: { x: number; y: number }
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
  trackball?: KeyboardDefinition['trackball']
  width: number
  height: number
}

export type Handedness = 'right' | 'left'

const definitions: Record<Handedness, KeyboardDefinition[]> = {
  right: [mini, nano],
  left: [miniLeft, nanoLeft],
}

export function definitionFor(productId: number, handedness: Handedness = 'right'): KeyboardDefinition | undefined {
  return definitions[handedness].find(d => Number.parseInt(d.productId, 16) === productId)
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

export function layoutKeyCenter(k: LayoutKey): { x: number; y: number } {
  const x = k.x + k.w / 2
  const y = k.y + k.h / 2
  if (!k.r) return { x, y }

  const a = k.r * Math.PI / 180
  const c = Math.cos(a)
  const s = Math.sin(a)
  return {
    x: k.rx + (x - k.rx) * c - (y - k.ry) * s,
    y: k.ry + (x - k.rx) * s + (y - k.ry) * c,
  }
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
  // Rotated thumbs can extend past their nominal KLE rows.
  let left = 0
  let top = 0
  let right = 0
  let bottom = 0
  for (const k of keys) {
    const { x, y } = layoutKeyCenter(k)
    const a = k.r * Math.PI / 180
    const c = Math.abs(Math.cos(a))
    const s = Math.abs(Math.sin(a))
    const hw = (k.w * c + k.h * s) / 2
    const hh = (k.w * s + k.h * c) / 2
    left = Math.min(left, x - hw)
    top = Math.min(top, y - hh)
    right = Math.max(right, x + hw)
    bottom = Math.max(bottom, y + hh)
  }
  if (left || top) {
    for (const k of keys) {
      k.x -= left
      k.rx -= left
      k.y -= top
      k.ry -= top
    }
  }
  const trackball = def.trackball && { x: def.trackball.x - left, y: def.trackball.y - top }
  return { keys, trackball, width: right - left, height: bottom - top }
}
