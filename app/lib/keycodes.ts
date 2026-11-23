// QMK keycode names (spec 0.0.8, the version the BastardKB firmware reports)
// plus decoding/encoding of the composite ranges QMK builds out of them.
// Encodings follow bastardkb-qmk/quantum/quantum_keycodes.h and keycodes.h.

import spec from '~/data/keycodes_0.0.8.json'

export interface KeycodeEntry {
  code: number
  /** Canonical QMK name, e.g. `KC_A`. */
  name: string
  /** Shortest alias QMK accepts, e.g. `KC_TRNS` for `KC_TRANSPARENT`. */
  short: string
  label: string
  group: string
}

interface SpecEntry {
  key: string
  label?: string
  group?: string
  aliases?: string[]
}

/** BastardKB pointing keycodes (modules/bastardkb/bk_pointing_device/introspection.h). */
const BKB_POINTER: ReadonlyArray<[string, string]> = [
  ['DPI_MOD', 'Default DPI +'],
  ['DPI_RMOD', 'Default DPI −'],
  ['S_D_MOD', 'Sniping DPI +'],
  ['S_D_RMOD', 'Sniping DPI −'],
  ['SNIPING', 'Sniping (hold)'],
  ['SNP_TOG', 'Sniping toggle'],
  ['DRGSCRL', 'Drag-scroll (hold)'],
  ['DRG_TOG', 'Drag-scroll toggle'],
  ['CURSOR', 'Cursor mode (hold)'],
  ['CUR_TOG', 'Cursor mode toggle'],
  ['PBRIGHT', 'Brightness mode (hold)'],
  ['PBRIGHT_TOG', 'Brightness mode toggle'],
  ['PZOOM', 'Zoom mode (hold)'],
  ['PZOOM_TOG', 'Zoom mode toggle'],
  ['PVOLUME', 'Volume mode (hold)'],
  ['PVOLUME_TOG', 'Volume mode toggle'],
  ['PTABS', 'Tab mode (hold)'],
  ['PTABS_TOG', 'Tab mode toggle'],
  ['PHIST', 'History mode (hold)'],
  ['PHIST_TOG', 'History mode toggle'],
  ['PCUSTOM1', 'Custom mode 1 (hold)'],
  ['PCUSTOM1_TOG', 'Custom mode 1 toggle'],
  ['PCUSTOM2', 'Custom mode 2 (hold)'],
  ['PCUSTOM2_TOG', 'Custom mode 2 toggle'],
  ['PCUSTOM3', 'Custom mode 3 (hold)'],
  ['PCUSTOM3_TOG', 'Custom mode 3 toggle'],
  ['PCUSTOM4', 'Custom mode 4 (hold)'],
  ['PCUSTOM4_TOG', 'Custom mode 4 toggle'],
  ['PCUSTOM5', 'Custom mode 5 (hold)'],
  ['PCUSTOM5_TOG', 'Custom mode 5 toggle'],
  ['INVX', 'Invert X'],
  ['INVY', 'Invert Y'],
]
export const QK_KB = 0x7e00

const byCode = new Map<number, KeycodeEntry>()
const byName = new Map<string, number>()

for (const [hex, raw] of Object.entries(spec.keycodes as Record<string, SpecEntry>)) {
  const code = Number.parseInt(hex, 16)
  const aliases = raw.aliases ?? []
  const short = [raw.key, ...aliases].reduce((a, b) => (b.length < a.length ? b : a))
  byCode.set(code, { code, name: raw.key, short, label: raw.label ?? raw.key, group: raw.group ?? 'other' })
  for (const n of [raw.key, ...aliases]) byName.set(n, code)
}
BKB_POINTER.forEach(([name, label], i) => {
  byCode.set(QK_KB + i, { code: QK_KB + i, name, short: name, label, group: 'pointer' })
  byName.set(name, QK_KB + i)
})

/** Every named keycode (basic, media, mouse, lighting, pointer, …). */
export const keycodeTable: readonly KeycodeEntry[] = [...byCode.values()].sort((a, b) => a.code - b.code)

export function lookup(code: number): KeycodeEntry | undefined {
  return byCode.get(code)
}

// ---- Modifiers -----------------------------------------------------------

/** 5-bit mod mask used by MT/LM/OSM: bit 4 selects the right-hand mods. */
export const MOD = { CTL: 0x01, SFT: 0x02, ALT: 0x04, GUI: 0x08, RIGHT: 0x10 } as const

const MOD_NAMES: Record<string, number> = {
  MOD_LCTL: 0x01, MOD_LSFT: 0x02, MOD_LALT: 0x04, MOD_LGUI: 0x08,
  MOD_RCTL: 0x11, MOD_RSFT: 0x12, MOD_RALT: 0x14, MOD_RGUI: 0x18,
  MOD_HYPR: 0x0f, MOD_MEH: 0x07,
}

/** `C(kc)`-style wrappers: they set the same 5-bit mask in bits 8..12. */
const MOD_WRAPPERS: Record<string, number> = {
  LCTL: 0x01, LSFT: 0x02, LALT: 0x04, LGUI: 0x08,
  C: 0x01, S: 0x02, A: 0x04, G: 0x08, LCMD: 0x08, LWIN: 0x08, LOPT: 0x04,
  RCTL: 0x11, RSFT: 0x12, RALT: 0x14, RGUI: 0x18, ALGR: 0x14, RCMD: 0x18, RWIN: 0x18, ROPT: 0x14,
  HYPR: 0x0f, MEH: 0x07,
}

export function formatMods(mask: number): string {
  const side = mask & MOD.RIGHT ? 'R' : 'L'
  const parts: string[] = []
  if (mask & MOD.CTL) parts.push(`MOD_${side}CTL`)
  if (mask & MOD.SFT) parts.push(`MOD_${side}SFT`)
  if (mask & MOD.ALT) parts.push(`MOD_${side}ALT`)
  if (mask & MOD.GUI) parts.push(`MOD_${side}GUI`)
  return parts.join(' | ') || '0'
}

function modsLabel(mask: number): string {
  const side = mask & MOD.RIGHT ? 'R' : ''
  const parts: string[] = []
  if (mask & MOD.CTL) parts.push('Ctrl')
  if (mask & MOD.SFT) parts.push('Shift')
  if (mask & MOD.ALT) parts.push('Alt')
  if (mask & MOD.GUI) parts.push('Gui')
  return side + parts.join('+')
}

// ---- Composite ranges ----------------------------------------------------

const LAYER_FNS: ReadonlyArray<[string, number]> = [
  ['TO', 0x5200], ['MO', 0x5220], ['DF', 0x5240], ['TG', 0x5260],
  ['OSL', 0x5280], ['TT', 0x52c0], ['PDF', 0x52e0],
]
const QK_MODS = 0x0100
const QK_MODS_MAX = 0x1fff
const QK_MOD_TAP = 0x2000
const QK_LAYER_TAP = 0x4000
const QK_LAYER_MOD = 0x5000
const QK_ONE_SHOT_MOD = 0x52a0
const QK_TAP_DANCE = 0x5700
const QK_MACRO = 0x7700

export interface DecodedKeycode {
  code: number
  /** QMK source form, accepted back by `parseKeycode`. */
  text: string
  /** Short human label for a keycap. */
  label: string
  /** Secondary label (hold action, layer, …) or empty. */
  sub: string
  kind: 'basic' | 'mods' | 'mod-tap' | 'layer-tap' | 'layer' | 'layer-mod' | 'one-shot-mod' | 'tap-dance' | 'macro' | 'named' | 'unknown'
}

function basicText(kc: number): string {
  return byCode.get(kc)?.short ?? hex(kc)
}
function basicLabel(kc: number): string {
  return byCode.get(kc)?.label ?? hex(kc)
}
export function hex(code: number): string {
  return `0x${code.toString(16).toUpperCase().padStart(4, '0')}`
}

export function decodeKeycode(code: number): DecodedKeycode {
  const named = byCode.get(code)
  if (named) {
    const kind = code <= 0xff ? 'basic' : 'named'
    return { code, text: named.short, label: named.label, sub: '', kind }
  }
  if (code >= QK_MODS && code <= QK_MODS_MAX) {
    const mods = (code >> 8) & 0x1f
    const kc = code & 0xff
    return { code, text: wrapMods(mods, basicText(kc)), label: basicLabel(kc), sub: modsLabel(mods), kind: 'mods' }
  }
  if (code >= QK_MOD_TAP && code < QK_LAYER_TAP) {
    const mods = (code >> 8) & 0x1f
    const kc = code & 0xff
    return { code, text: `MT(${formatMods(mods)}, ${basicText(kc)})`, label: basicLabel(kc), sub: modsLabel(mods), kind: 'mod-tap' }
  }
  if (code >= QK_LAYER_TAP && code < QK_LAYER_MOD) {
    const layer = (code >> 8) & 0xf
    const kc = code & 0xff
    return { code, text: `LT(${layer}, ${basicText(kc)})`, label: basicLabel(kc), sub: `L${layer}`, kind: 'layer-tap' }
  }
  if (code >= QK_LAYER_MOD && code < 0x5200) {
    const layer = (code >> 5) & 0xf
    const mods = code & 0x1f
    return { code, text: `LM(${layer}, ${formatMods(mods)})`, label: `LM${layer}`, sub: modsLabel(mods), kind: 'layer-mod' }
  }
  if (code >= QK_ONE_SHOT_MOD && code < QK_ONE_SHOT_MOD + 0x20) {
    const mods = code & 0x1f
    return { code, text: `OSM(${formatMods(mods)})`, label: 'OSM', sub: modsLabel(mods), kind: 'one-shot-mod' }
  }
  for (const [fn, base] of LAYER_FNS) {
    if (code >= base && code < base + 0x20) {
      const layer = code - base
      return { code, text: `${fn}(${layer})`, label: `${fn}(${layer})`, sub: '', kind: 'layer' }
    }
  }
  if (code >= QK_TAP_DANCE && code < QK_TAP_DANCE + 0x100) {
    const i = code - QK_TAP_DANCE
    return { code, text: `TD(${i})`, label: `TD ${i}`, sub: 'Tap dance', kind: 'tap-dance' }
  }
  if (code >= QK_MACRO && code < QK_MACRO + 0x80) {
    const i = code - QK_MACRO
    return { code, text: `QK_MACRO_${i}`, label: `M${i}`, sub: 'Macro', kind: 'macro' }
  }
  return { code, text: hex(code), label: hex(code), sub: '', kind: 'unknown' }
}

function wrapMods(mask: number, inner: string): string {
  if (mask === 0x0f) return `HYPR(${inner})`
  if (mask === 0x07) return `MEH(${inner})`
  const side = mask & MOD.RIGHT ? 'R' : 'L'
  let out = inner
  if (mask & MOD.GUI) out = `${side}GUI(${out})`
  if (mask & MOD.ALT) out = `${side}ALT(${out})`
  if (mask & MOD.SFT) out = `${side}SFT(${out})`
  if (mask & MOD.CTL) out = `${side}CTL(${out})`
  return out
}

// ---- Parsing -------------------------------------------------------------

export class KeycodeParseError extends Error {}

/**
 * Parses the QMK source form of a keycode: names and aliases, `0x1234`,
 * modifier wrappers (`C(S(KC_TAB))`), `MT`, `LT`, `LM`, `OSM`, layer
 * functions, `TD(n)`, `QK_MACRO_n` and the BastardKB pointer keycodes.
 */
export function parseKeycode(input: string): number {
  const src = input.trim()
  if (!src) throw new KeycodeParseError('Empty keycode')
  const pos = { i: 0 }
  const code = parseExpr(src.replace(/\s+/g, ''), pos)
  if (pos.i !== src.replace(/\s+/g, '').length) throw new KeycodeParseError(`Unexpected input in "${input}"`)
  if (code < 0 || code > 0xffff) throw new KeycodeParseError(`Out of range: ${input}`)
  return code
}

function parseExpr(s: string, pos: { i: number }): number {
  const m = /^[A-Za-z_][A-Za-z0-9_]*|^0[xX][0-9a-fA-F]+|^\d+/.exec(s.slice(pos.i))
  if (!m) throw new KeycodeParseError(`Expected a keycode at "${s.slice(pos.i)}"`)
  const tok = m[0]
  pos.i += tok.length
  if (s[pos.i] !== '(') return atom(tok)
  pos.i++
  const args: string[] = []
  let depth = 0
  let start = pos.i
  for (; pos.i < s.length; pos.i++) {
    const c = s[pos.i]
    if (c === '(') depth++
    else if (c === ')') {
      if (depth === 0) break
      depth--
    } else if (c === ',' && depth === 0) {
      args.push(s.slice(start, pos.i))
      start = pos.i + 1
    }
  }
  if (s[pos.i] !== ')') throw new KeycodeParseError(`Missing ")" after ${tok}(`)
  args.push(s.slice(start, pos.i))
  pos.i++
  return applyFn(tok.toUpperCase(), args)
}

function atom(tok: string): number {
  if (/^0x/i.test(tok)) return Number.parseInt(tok, 16)
  if (/^\d+$/.test(tok)) return Number.parseInt(tok, 10)
  const named = byName.get(tok) ?? byName.get(tok.toUpperCase())
  if (named !== undefined) return named
  const macro = /^QK_MACRO_(\d+)$/i.exec(tok)
  if (macro) return QK_MACRO + Number(macro[1])
  throw new KeycodeParseError(`Unknown keycode "${tok}"`)
}

function sub(arg: string): number {
  const pos = { i: 0 }
  const v = parseExpr(arg, pos)
  if (pos.i !== arg.length) throw new KeycodeParseError(`Unexpected input in "${arg}"`)
  return v
}

function modMask(arg: string): number {
  let mask = 0
  for (const part of arg.split('|')) {
    const v = MOD_NAMES[part.toUpperCase()]
    if (v === undefined) throw new KeycodeParseError(`Unknown modifier "${part}"`)
    mask |= v
  }
  return mask
}

function int(arg: string, max: number): number {
  if (!/^\d+$/.test(arg)) throw new KeycodeParseError(`Expected a number, got "${arg}"`)
  const n = Number(arg)
  if (n > max) throw new KeycodeParseError(`${n} is above ${max}`)
  return n
}

function basicArg(arg: string): number {
  const kc = sub(arg)
  if (kc > 0xff) throw new KeycodeParseError(`${arg} is not a basic keycode`)
  return kc
}

function applyFn(fn: string, args: string[]): number {
  const one = () => {
    if (args.length !== 1) throw new KeycodeParseError(`${fn} takes one argument`)
    return args[0]!
  }
  const two = () => {
    if (args.length !== 2) throw new KeycodeParseError(`${fn} takes two arguments`)
    return args as [string, string]
  }
  const wrapper = MOD_WRAPPERS[fn]
  if (wrapper !== undefined) {
    const inner = sub(one())
    // Nested wrappers OR their mods; the side bit must agree.
    const innerMods = inner >= QK_MODS && inner <= QK_MODS_MAX ? (inner >> 8) & 0x1f : 0
    const kc = innerMods ? inner & 0xff : inner
    if (kc > 0xff) throw new KeycodeParseError(`${fn}() needs a basic keycode`)
    if (innerMods && (innerMods & MOD.RIGHT) !== (wrapper & MOD.RIGHT)) {
      throw new KeycodeParseError('Cannot mix left and right modifiers')
    }
    return ((wrapper | innerMods) << 8) | kc
  }
  const layerFn = LAYER_FNS.find(([n]) => n === fn)
  if (layerFn) return layerFn[1] + int(one(), 31)
  switch (fn) {
    case 'LT': {
      const [l, kc] = two()
      return QK_LAYER_TAP | (int(l, 15) << 8) | basicArg(kc)
    }
    case 'MT': {
      const [m, kc] = two()
      return QK_MOD_TAP | (modMask(m) << 8) | basicArg(kc)
    }
    case 'LM': {
      const [l, m] = two()
      return QK_LAYER_MOD | (int(l, 15) << 5) | modMask(m)
    }
    case 'OSM':
      return QK_ONE_SHOT_MOD | modMask(one())
    case 'TD':
      return QK_TAP_DANCE | int(one(), 255)
  }
  throw new KeycodeParseError(`Unknown function ${fn}()`)
}
