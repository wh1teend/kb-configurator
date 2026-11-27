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
import dilemmaMax from '~/data/keyboards/dilemma_4x6_4.json'

export interface CustomKeycode {
  name: string
  title: string
  shortName: string
}

export type Handedness = 'right' | 'left'

export type PointerKind = 'none' | 'trackball' | 'cirque' | 'procyon'
export interface HalfHardware { pointer: PointerKind; encoder: boolean }
export interface HardwareConfig { left: HalfHardware; right: HalfHardware }
export type ModelId = 'charybdis-3x5' | 'charybdis-3x6' | 'charybdis-4x6'
  | 'dilemma-3x5-2' | 'dilemma-3x5-3' | 'dilemma-4x6-4'

export interface KeyboardModel {
  id: ModelId
  label: string
  family: 'Charybdis' | 'Dilemma'
  productId: number
  stock: HardwareConfig
}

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
  kind: Exclude<PointerKind, 'none'>
  /** Center and dimensions in key units. */
  x: number
  y: number
  w: number
  h: number
}

interface HalfPointer extends PointingDevice {
  side: Handedness
}

interface RotaryKnob {
  index: number
  x: number
  y: number
  size: number
}

export interface KeyboardDefinition {
  name: string
  vendorId: string
  productId: string
  matrix: { rows: number; cols: number }
  pointing?: PointingDevice
  pointers?: HalfPointer[]
  rotary?: RotaryKnob[]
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
  pointers: HalfPointer[]
  rotary: RotaryKnob[]
  width: number
  height: number
}

/** VIA encoder indices for push-key encoders and standalone rotary knobs. */
export function layoutEncoderIndices(layout: Layout | null | undefined): number[] {
  if (!layout) return []
  const indices = new Set<number>()
  for (const { encoder } of layout.keys) if (encoder !== undefined) indices.add(encoder)
  for (const { index } of layout.rotary) indices.add(index)
  return [...indices].sort((a, b) => a - b)
}

const definitions = {
  'charybdis-4x6': charybdis,
  'charybdis-4x6-left': charybdisLeft,
  'charybdis-3x6': mini,
  'charybdis-3x6-ec11': mini,
  'charybdis-3x6-left': miniLeft,
  'charybdis-3x5': nano,
  'charybdis-3x5-ec11': nano,
  'charybdis-3x5-left': nanoLeft,
  'dilemma-3x5-2': dilemma2,
  'dilemma-3x5-3': dilemma3,
  'dilemma-3x5-3-procyon': { ...dilemma3, name: `${dilemma3.name} Procyon`, pointing: { ...dilemma3.pointing, kind: 'procyon' } },
  'dilemma-3x5-3-trackball': { ...dilemma3, name: `${dilemma3.name} Trackball`, pointing: { ...dilemma3.pointing, kind: 'trackball' } },
  'dilemma-4x6-4': dilemmaMax,
  'dilemma-4x6-4-procyon': { ...dilemmaMax, name: `${dilemmaMax.name} Procyon`, pointing: { ...dilemmaMax.pointing, kind: 'procyon' } },
} as Record<string, KeyboardDefinition>

const sides = ['left', 'right'] as const
const pointerKinds: readonly PointerKind[] = ['none', 'trackball', 'cirque', 'procyon']

export const MODELS: readonly KeyboardModel[] = ([
  'charybdis-3x5', 'charybdis-3x6', 'charybdis-4x6', 'dilemma-3x5-2', 'dilemma-3x5-3', 'dilemma-4x6-4',
] as const).map(id => {
  const def = definitions[id]!
  const family = id.startsWith('charybdis-') ? 'Charybdis' : 'Dilemma'
  const encoder = id === 'dilemma-3x5-3' || id === 'dilemma-4x6-4'
  return {
    id, family, label: def.name, productId: Number(def.productId),
    stock: { left: { pointer: 'none', encoder }, right: { pointer: def.pointing!.kind, encoder } },
  }
})

export function allowedPointers(_model: KeyboardModel | ModelId): readonly PointerKind[] {
  return pointerKinds
}

export function encoderSharesPointerSpot(model: KeyboardModel | ModelId): boolean {
  return typeof model === 'string' ? model.startsWith('charybdis-') : model.family === 'Charybdis'
}

export function halfOptions(model: KeyboardModel | ModelId): Array<PointerKind | 'encoder'> {
  return encoderSharesPointerSpot(model) ? [...pointerKinds, 'encoder'] : [...pointerKinds]
}

export function normalizeHardware(model: KeyboardModel | ModelId, hardware: HardwareConfig): HardwareConfig {
  if (!encoderSharesPointerSpot(model)) return hardware
  const { left, right } = hardware
  const leftConflict = left.encoder && left.pointer !== 'none'
  const rightConflict = right.encoder && right.pointer !== 'none'
  if (!leftConflict && !rightConflict) return hardware
  return {
    left: leftConflict ? { ...left, encoder: false } : left,
    right: rightConflict ? { ...right, encoder: false } : right,
  }
}

export function hardwareKey(model: KeyboardModel | ModelId, hardware: HardwareConfig): string {
  const id = typeof model === 'string' ? model : model.id
  const { left, right } = normalizeHardware(model, hardware)
  return `${id}:L-${left.pointer}${left.encoder ? '+enc' : ''}/R-${right.pointer}${right.encoder ? '+enc' : ''}`
}

// Backup migration also needs the original encoder placement to map VIA indices.
export function parseCanonicalHardwareKey(key: string): { model: ModelId; hardware: HardwareConfig } | undefined {
  const model = MODELS.find(model => key.startsWith(`${model.id}:`))
  if (!model) return
  const match = /^L-(none|trackball|cirque|procyon)(\+enc)?\/R-(none|trackball|cirque|procyon)(\+enc)?$/.exec(key.slice(model.id.length + 1))
  if (!match || /\s$/.test(key)) return
  return { model: model.id, hardware: {
    left: { pointer: match[1] as PointerKind, encoder: !!match[2] },
    right: { pointer: match[3] as PointerKind, encoder: !!match[4] },
  } }
}

export function parseHardwareKey(key: string): { model: ModelId; hardware: HardwareConfig } | undefined {
  const canonical = parseCanonicalHardwareKey(key)
  if (canonical) return { model: canonical.model, hardware: normalizeHardware(canonical.model, canonical.hardware) }
  const legacy = KEYBOARD_VARIANTS.find(variant => variant.id === key)
  if (!legacy) return
  const model = MODELS.find(model => key === model.id || key.startsWith(`${model.id}-`))
  if (!model) return
  return { model: model.id, hardware: normalizeHardware(model, {
    left: { pointer: legacy.handedness === 'left' ? legacy.pointing : 'none', encoder: legacy.ec11 || model.stock.left.encoder },
    right: { pointer: legacy.handedness === 'right' ? legacy.pointing : 'none', encoder: model.stock.right.encoder },
  }) }
}

export function buildDefinition(model: KeyboardModel | ModelId, hardware: HardwareConfig): KeyboardDefinition {
  const selected = typeof model === 'string' ? MODELS.find(item => item.id === model) : model
  if (!selected) throw new Error(`Unknown keyboard model: ${model}`)
  const composition = normalizeHardware(selected, hardware)
  const base = definitions[selected.id]!
  const leftDefinition = definitions[`${selected.id}-left`]
  const rightLayout = parseLayout(base)
  const leftLayout = leftDefinition ? parseLayout(leftDefinition) : rightLayout
  const halfRows = base.matrix.rows / 2
  const isCharybdis = encoderSharesPointerSpot(selected)
  // Two large pads need a little extra room in the Max's narrower split gap.
  const splitSpace = selected.id === 'dilemma-4x6-4' && composition.left.pointer !== 'none' && composition.right.pointer !== 'none' ? 1.2 : 0
  const pointers: HalfPointer[] = []
  const rotary: RotaryKnob[] = []
  const keymap: unknown[][] = []
  let encoderIndex = 0
  for (const side of sides) {
    const { pointer, encoder } = composition[side]
    const left = side === 'left'
    const shift = left ? 0 : splitSpace
    const hasPointer = pointer !== 'none'
    const source = isCharybdis && left === hasPointer ? leftLayout : rightLayout
    const keys = source.keys.filter(key => (key.row < halfRows) === left)
    const thumbRow = left ? halfRows - 1 : base.matrix.rows - 1
    const anchor = (left ? leftLayout : rightLayout).pointers.find(p => p.side === side)
      ?? rightLayout.pointers[0]!
    const anchorX = left && anchor.side !== side ? rightLayout.width - anchor.x : anchor.x
    const knobSize = 1.15
    const axis = left ? -1 : 1
    if (hasPointer) {
      const w = pointer === 'trackball' ? (isCharybdis ? 1.15 : 1.8) : 2.05
      const h = pointer === 'procyon' ? 2.52 : w
      pointers.push({
        side, kind: pointer, w, h,
        x: anchorX + shift + (isCharybdis ? axis * (w - knobSize) / 2 : 0),
        y: anchor.y + (isCharybdis ? (h - knobSize) / 2 : 0),
      })
    }
    const index = encoder ? encoderIndex++ : undefined
    const middleCol = base.matrix.cols - 2
    const push = encoder && (isCharybdis
      ? keys.find(key => key.row === thumbRow && key.col === middleCol)
      : keys.find(key => key.encoder !== undefined))
    if (!isCharybdis && index !== undefined && !push) {
      const x = (left ? 3.1 : rightLayout.width - 3.1) + shift
      rotary.push({ index, x, y: 3.95, size: knobSize })
    }
    // The surviving upper thumb switches mirror the pointing half. On 4x6
    // the two lower switches are still present and keep their original positions.
    const upperThumb = (key: LayoutKey, row: number) => key.row === row && (halfRows === 4 || layoutKeyCenter(key).y < 5.5)
    const mirrors = isCharybdis && push
      ? (left ? rightLayout : leftLayout).keys.filter(key => upperThumb(key, left ? base.matrix.rows - 1 : halfRows - 1))
        .sort((a, b) => axis * (layoutKeyCenter(a).x - layoutKeyCenter(b).x))
      : []
    // Checked on a Mini EC11: next to the knob sits [3,1], nearest the split [3,3] (Nano [3,0], [3,2]).
    // The 4x6 and right-half boards are unverified and keep the stock order.
    const order = isCharybdis && left && halfRows === 4 ? axis : -axis
    const remaining = mirrors.length
      ? keys.filter(key => key !== push && upperThumb(key, thumbRow))
        .sort((a, b) => order * (layoutKeyCenter(a).x - layoutKeyCenter(b).x))
      : []
    for (const key of keys) {
      const mirror = mirrors[remaining.indexOf(key)]
      const center = layoutKeyCenter(mirror ?? key)
      const moved = key === push && isCharybdis
      const x = shift + (moved ? anchorX : mirror ? rightLayout.width - center.x : center.x)
      const y = moved ? anchor.y : center.y
      const w = moved ? knobSize : key.w
      const h = moved ? knobSize : key.h
      const r = key === push ? 0 : mirror ? -mirror.r : key.r
      const label = `${key.row},${key.col}${key === push ? `\n\n\n\n\n\n\n\n\ne${index}` : ''}`
      keymap.push([{ rx: x, ry: y, r, x: -w / 2, y: -h / 2, w, h }, label])
    }
  }
  return {
    name: selected.label, vendorId: base.vendorId, productId: base.productId, matrix: base.matrix,
    customKeycodes: base.customKeycodes, pointers, rotary, layouts: { keymap },
  }
}

export const KEYBOARD_VARIANTS: readonly KeyboardVariant[] = Object.entries(definitions).map(([id, def]) => ({
  id,
  label: def.name,
  family: id.startsWith('charybdis-') ? 'Charybdis' : 'Dilemma',
  productId: Number(def.productId),
  handedness: id.endsWith('-left') ? 'left' : 'right',
  pointing: def.pointing?.kind ?? 'none',
  ec11: id.endsWith('-ec11'),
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
  const parsed = parseHardwareKey(id)!
  const built = buildDefinition(parsed.model, parsed.hardware)
  return { ...built, name: definitions[id]!.name }
}

export function definitionFor(productId: number, handedness: Handedness = 'right'): KeyboardDefinition | undefined {
  const variant = KEYBOARD_VARIANTS.find(variant => variant.productId === productId && variant.handedness === handedness)
  return variant && definitionForVariant(variant.id)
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

/**
 * Matrix ids (`row,col`) in reading order on the drawn board. Each matrix row is one half's row
 * segment; segments whose average height matches form one visual row (left half, then right),
 * and keys within it run left to right. Grouping whole segments keeps staggered columns in their
 * row whatever the stagger between neighbours.
 */
export function layoutReadingOrder(layout: Layout): string[] {
  const segments = new Map<number, { id: string; x: number; y: number }[]>()
  for (const key of layout.keys) {
    const segment = segments.get(key.row) ?? []
    segment.push({ id: `${key.row},${key.col}`, ...layoutKeyCenter(key) })
    segments.set(key.row, segment)
  }
  const rows: { y: number; keys: { id: string; x: number }[] }[] = []
  const byHeight = [...segments.values()]
    .map(keys => ({ keys, y: keys.reduce((sum, key) => sum + key.y, 0) / keys.length }))
    .sort((a, b) => a.y - b.y)
  for (const segment of byHeight) {
    const row = rows.at(-1)
    if (row && segment.y - row.y < 0.5) row.keys.push(...segment.keys)
    else rows.push({ y: segment.y, keys: [...segment.keys] })
  }
  return rows.flatMap(row => row.keys.sort((a, b) => a.x - b.x).map(key => key.id))
}

/** The key after `id` in layoutReadingOrder; undefined after the last key or for an unknown id. */
export function nextLayoutKey(layout: Layout, id: string): string | undefined {
  const order = layoutReadingOrder(layout)
  const index = order.indexOf(id)
  return index < 0 ? undefined : order[index + 1]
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
  const p = def.pointing
  const pointers: HalfPointer[] = def.pointers ?? (p ? [{ ...p, side: p.x < (left + right) / 2 ? 'left' : 'right' }] : [])
  const rotary = def.rotary ?? []
  for (const { x, y, w, h } of pointers) {
    left = Math.min(left, x - w / 2)
    top = Math.min(top, y - h / 2)
    right = Math.max(right, x + w / 2)
    bottom = Math.max(bottom, y + h / 2)
  }
  for (const { x, y, size } of rotary) {
    left = Math.min(left, x - size / 2)
    top = Math.min(top, y - size / 2)
    right = Math.max(right, x + size / 2)
    bottom = Math.max(bottom, y + size / 2)
  }
  if (left || top) {
    for (const k of keys) {
      k.x -= left
      k.rx -= left
      k.y -= top
      k.ry -= top
    }
  }
  return {
    keys, width: right - left, height: bottom - top,
    pointers: pointers.map(p => ({ ...p, x: p.x - left, y: p.y - top })),
    rotary: rotary.map(knob => ({ ...knob, x: knob.x - left, y: knob.y - top })),
  }
}
