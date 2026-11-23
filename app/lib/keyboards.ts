// VIA keyboard definitions (v3 JSON) and a minimal KLE layout parser.
// Supports what the Charybdis definitions use: x/y offsets, w/h, rotation
// (r/rx/ry), decals (`d`), legends `row,col` (top-left) and `eN` (centre).

import mini from '~/data/keyboards/charybdis_3x6.json'
import nano from '~/data/keyboards/charybdis_3x5.json'
import miniLeft from '~/data/keyboards/charybdis_3x6_left.json'
import nanoLeft from '~/data/keyboards/charybdis_3x5_left.json'
import charybdis from '~/data/keyboards/charybdis_4x6.json'
import charybdisLeft from '~/data/keyboards/charybdis_4x6_left.json'
import dilemma2 from '~/data/keyboards/dilemma_3x5_2.json'
import dilemma3 from '~/data/keyboards/dilemma_3x5_3.json'
import dilemma3Procyon from '~/data/keyboards/dilemma_3x5_3_procyon.json'
import dilemma3Trackball from '~/data/keyboards/dilemma_3x5_3_trackball.json'
import dilemmaMax from '~/data/keyboards/dilemma_4x6_4.json'
import dilemmaMaxProcyon from '~/data/keyboards/dilemma_4x6_4_procyon.json'

export interface CustomKeycode {
  name: string
  title: string
  shortName: string
}

export type Handedness = 'right' | 'left'

export interface KeyboardVariant {
  id: string
  label: string
  family: 'Charybdis' | 'Dilemma'
  productId: number
  handedness: Handedness
  pointing: 'trackball' | 'cirque' | 'procyon' | 'none'
  /** Right-handed Mini/Nano with the EC11 encoder retrofit. */
  ec11: boolean
}

interface PointingDevice {
  kind: Exclude<KeyboardVariant['pointing'], 'none'>
  /** Center and dimensions in key units. */
  x: number
  y: number
  w: number
  h: number
}

export interface KeyboardDefinition {
  name: string
  vendorId: string
  productId: string
  matrix: { rows: number; cols: number }
  pointing?: PointingDevice
  /** With EC11 installed, these left thumb keys mirror their right-side counterparts. */
  ec11Thumbs?: Readonly<Record<string, string>>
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
  pointing?: PointingDevice
  ec11Thumbs?: KeyboardDefinition['ec11Thumbs']
  width: number
  height: number
}

function withoutEc11({ ec11Thumbs: _, pointing, ...definition }: typeof mini | typeof nano): KeyboardDefinition {
  return {
    ...definition,
    pointing: { ...pointing, kind: 'trackball' },
    // The EC11 click is an ordinary matrix key on the standard board.
    layouts: { keymap: definition.layouts.keymap.map(row =>
      row.map(item => typeof item === 'string' && item.endsWith('\ne0') ? item.split('\n')[0] : item),
    ) },
  }
}

const definitions = {
  'charybdis-4x6': charybdis,
  'charybdis-4x6-left': charybdisLeft,
  'charybdis-3x6': withoutEc11(mini),
  'charybdis-3x6-ec11': mini,
  'charybdis-3x6-left': miniLeft,
  'charybdis-3x5': withoutEc11(nano),
  'charybdis-3x5-ec11': nano,
  'charybdis-3x5-left': nanoLeft,
  'dilemma-3x5-2': dilemma2,
  'dilemma-3x5-3': dilemma3,
  'dilemma-3x5-3-procyon': dilemma3Procyon,
  'dilemma-3x5-3-trackball': dilemma3Trackball,
  'dilemma-4x6-4': dilemmaMax,
  'dilemma-4x6-4-procyon': dilemmaMaxProcyon,
} as Record<string, KeyboardDefinition>

export const KEYBOARD_VARIANTS: readonly KeyboardVariant[] = Object.entries(definitions).map(([id, def]) => ({
  id,
  label: def.name,
  family: id.startsWith('charybdis-') ? 'Charybdis' : 'Dilemma',
  productId: Number(def.productId),
  handedness: id.endsWith('-left') ? 'left' : 'right',
  pointing: def.pointing?.kind ?? 'none',
  ec11: def.ec11Thumbs !== undefined,
}))

export function variantsFor(productId: number): KeyboardVariant[] {
  return KEYBOARD_VARIANTS.filter(variant => variant.productId === productId)
}

/** Display a physical variant within the selected keyboard model. */
export function variantLabel(variant: KeyboardVariant): string {
  if (variant.family === 'Charybdis') return `Trackball ${variant.handedness}`
  return { none: 'Standard', trackball: 'Trackball', cirque: 'Cirque trackpad', procyon: 'Procyon trackpad' }[variant.pointing]
}

/** Filter manual choices by the firmware probes and resolve any saved preference. */
export function resolveConnectedVariant(
  supported: readonly KeyboardVariant[],
  { encoders, handedness, pointing }: { encoders: boolean; handedness?: Handedness; pointing?: KeyboardVariant['pointing'] },
  preferredId?: string | null,
) {
  const hasEc11 = supported.some(variant => variant.ec11)
  const candidates = supported.filter(variant =>
    (!handedness || variant.handedness === handedness) && (!pointing || variant.pointing === pointing)
    && (!hasEc11 || handedness === 'left' || variant.ec11 === encoders),
  )
  // Before the variants split, the unsuffixed ID represented either right-handed layout.
  const preferred = preferredId ? candidates.find(variant =>
    variant.id === preferredId || (variant.ec11 && variant.id === `${preferredId}-ec11`),
  ) : undefined
  return { candidates, preferred }
}

export function definitionForVariant(id: string): KeyboardDefinition {
  if (!Object.hasOwn(definitions, id)) throw new Error(`Unknown keyboard variant: ${id}`)
  return definitions[id]!
}

export function definitionFor(productId: number, handedness: Handedness = 'right'): KeyboardDefinition | undefined {
  const variant = KEYBOARD_VARIANTS.find(variant => variant.productId === productId && variant.handedness === handedness)
  return variant ? definitions[variant.id] : undefined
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
  const p = def.pointing
  const pointing = p && { ...p, x: p.x - left, y: p.y - top }
  return { keys, pointing, ec11Thumbs: def.ec11Thumbs, width: right - left, height: bottom - top }
}
