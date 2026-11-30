import { basicKeycode, decodeKeycode, hex, keycodeDescription, lookup, MOD, type KeycodeTranslate } from './keycodes'
import { TEXT_SLOT_COUNT, TEXT_SLOT_KEYCODE_BASE } from './protocol/textSlots'

interface Characters {
  base?: string
  shift?: string
  altGr?: string
  shiftAltGr?: string
}

interface KeyboardLanguage {
  name: string
  keys: Readonly<Record<number, Characters>>
}

const languageFiles = import.meta.glob<KeyboardLanguage>('../data/languages/*.json', { eager: true, import: 'default' })
export const keyboardLanguages = Object.entries(languageFiles)
  .map(([path, language]) => ({ id: path.split('/').at(-1)!.slice(0, -5), ...language }))
  .sort((a, b) => Number(b.id === 'us') - Number(a.id === 'us') || a.name.localeCompare(b.name, 'en'))

export interface KeyLegend {
  label: string
  title: string
  icon?: string
  shift?: string
  badge?: string
  secondary?: string
  short?: string
}

const special: Partial<Record<number, [string, string]>> = {
  0x28: ['Enter', 'corner-down-left'], 0x2a: ['Backspace', 'delete'],
  0x2b: ['Tab', 'arrow-right-to-line'], 0x2c: ['Space', 'space'], 0x39: ['Caps Lock', 'case-upper'],
  0x4c: ['Delete', 'delete'], 0x4f: ['Right', 'arrow-right'], 0x50: ['Left', 'arrow-left'],
  0x51: ['Down', 'arrow-down'], 0x52: ['Up', 'arrow-up'],
  0xa8: ['Mute', 'volume-x'], 0xa9: ['Volume Up', 'volume-2'], 0xaa: ['Volume Down', 'volume-1'],
  0xe0: ['L Ctrl', 'ship-wheel'], 0xe1: ['L Shift', 'square-arrow-up'], 0xe2: ['L Alt', 'option'], 0xe3: ['L Gui', 'command'],
  0xe4: ['R Ctrl', 'ship-wheel'], 0xe5: ['R Shift', 'square-arrow-up'], 0xe6: ['R Alt', 'option'], 0xe7: ['R Gui', 'command'],
}

const shortLabels: Partial<Record<number, string>> = {
  0xa9: 'Vol +', 0xaa: 'Vol −',
  0xd9: 'Wheel ↑', 0xda: 'Wheel ↓', 0xdb: 'Wheel ←', 0xdc: 'Wheel →',
}

function modsBadge(mask: number): string {
  const side = mask & MOD.RIGHT ? 'R' : 'L'
  const parts: string[] = []
  if (mask & MOD.CTL) parts.push('Ctrl')
  if (mask & MOD.SFT) parts.push('Shift')
  if (mask & MOD.ALT) parts.push('Alt')
  if (mask & MOD.GUI) parts.push('Gui')
  return `${side}.${parts.join('+')}`
}

export function textSlotIndex(code: number): number | undefined {
  const index = code - TEXT_SLOT_KEYCODE_BASE
  return index >= 0 && index < TEXT_SLOT_COUNT ? index : undefined
}

const graphemes = new Intl.Segmenter()

export function textSlotPreview(text: string, limit = 8): string {
  const compact = text.trim().replace(/\s+/g, ' ')
  if (!compact) return text ? 'Whitespace' : ''
  let count = 0
  for (const { index } of graphemes.segment(compact)) {
    if (count++ === limit) return `${compact.slice(0, index)}…`
  }
  return compact
}

export function keyLegend(
  code: number, language?: KeyboardLanguage, layerNames: readonly string[] = [], slotTexts?: ReadonlyMap<number, string>,
  t?: KeycodeTranslate,
): KeyLegend {
  const slot = textSlotIndex(code)
  if (slot !== undefined) {
    const text = slotTexts?.get(slot)
    const id = `TS_${slot}`
    const description = t ? keycodeDescription(decodeKeycode(code), t) : undefined
    return { label: text ? textSlotPreview(text) : `TS ${slot}`, title: [description, id, text].filter(Boolean).join(' · ') }
  }
  const decoded = decodeKeycode(code)
  const basic = basicKeycode(code)
  const chars = basic === undefined ? undefined : (language ?? keyboardLanguages[0])?.keys[basic]
  const named = lookup(code)
  const specialLegend = basic === undefined ? undefined : special[basic]
  let [label, icon] = specialLegend ?? []
  let shift = chars?.shift
  let badge: string | undefined
  let secondary: string | undefined
  label ??= chars?.base ?? decoded.label
  if (basic === 1) label = '▽'
  if (basic === 0 && decoded.kind !== 'basic') label = ''

  switch (decoded.kind) {
    case 'mods': {
      const mods = (code >> 8) & 0x1f
      const applied = mods === MOD.SFT || mods === (MOD.RIGHT | MOD.SFT) ? chars?.shift
        : mods === (MOD.RIGHT | MOD.ALT) ? chars?.altGr : undefined
      if (applied) {
        label = applied
        shift = undefined
      } else {
        badge = modsBadge(mods)
        // Shortcuts (⌘−, Ctrl+Z) name the key by its Latin legend, as apps resolve them, not the local layout's.
        if (!specialLegend && basic !== undefined) label = keyboardLanguages[0]?.keys[basic]?.base ?? decoded.label
        shift = undefined
      }
      break
    }
    case 'mod-tap': badge = modsBadge((code >> 8) & 0x1f); break
    case 'layer-tap': {
      const layer = (code >> 8) & 0xf
      badge = layerNames[layer] || (t ? t('keymap.layerNumber', { index: layer }) : `Layer ${layer}`)
      break
    }
    case 'layer': {
      const layer = code & 0x1f
      label = layerNames[layer] || (t ? t('keymap.layerNumber', { index: layer }) : `Layer ${layer}`)
      secondary = `${decoded.text.slice(0, decoded.text.indexOf('('))} ${layer}`
      break
    }
    case 'layer-mod': {
      const layer = (code >> 5) & 0xf
      label = `LM ${layer}`
      badge = modsBadge(code & 0x1f)
      break
    }
    case 'one-shot-mod': badge = modsBadge(code & 0x1f); break
    case 'tap-dance': badge = 'Tap Dance'; break
    case 'macro': badge = 'Macro'; break
    case 'named':
      if (named?.group === 'macro') {
        label = `M${code & 0x7f}`
        badge = 'Macro'
      }
      break
  }
  const alternatives = [shift && `Shift: ${shift}`, chars?.altGr && `AltGr: ${chars.altGr}`, chars?.shiftAltGr && `Shift+AltGr: ${chars.shiftAltGr}`]
  const description = t ? keycodeDescription(decoded, t, label) : undefined
  const title = [description ?? (label || decoded.label), !t && badge, ...alternatives, decoded.text].filter(Boolean).join(' · ')
  return { label, title, icon: icon && `lucide:${icon}`, shift, badge, secondary, short: shortLabels[code] }
}

export function pickerLabel(code: number, language?: KeyboardLanguage): string {
  const { label } = keyLegend(code, language)
  if (code >= 0x54 && code <= 0x63 || code === 0x67 || code === 0x85) return `Keypad ${label}`
  if (code === 0x32) return `NUHS Non-US ${label}`
  if (code === 0x64) return `NUBS Non-US ${label}`
  if (code >= 0xd1 && code <= 0xd3) return ['Left click', 'Right click', 'Middle click'][code - 0xd1]!
  if (code >= 0xe0 && code <= 0xe7 || code >= 0x7700 && code <= 0x771f) return lookup(code)?.label ?? label
  if (code >= 0x782b && code <= 0x7834) return hex(code)
  return label
}
