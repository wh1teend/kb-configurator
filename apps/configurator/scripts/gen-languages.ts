// From configurator/: bun scripts/gen-languages.ts [path/to/quantum/keymap_extras]
// Layout mappings are generated from QMK keymap_extras (GPL-2.0-or-later).
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import spec from '../app/data/keycodes_0.0.8.json'

// Default: QMK_HOME, else the monorepo's pinned firmware/qmk_firmware submodule.
const qmkRoot = process.env.QMK_HOME ?? fileURLToPath(new URL('../../../firmware/qmk_firmware/', import.meta.url))
const source = process.argv[2] ?? resolve(qmkRoot, 'quantum/keymap_extras')
const output = fileURLToPath(new URL('../app/data/languages/', import.meta.url))
const names: Record<string, string> = {
  belgian: 'Belgian', bepo: 'Bépo', brazilian_abnt2: 'Português (Brazilian ABNT2)',
  canadian_french: 'Français (Canadian French)', canadian_multilingual: 'Canadian Multilingual', colemak: 'Colemak',
  croatian: 'Hrvatski (Croatian)', czech: 'Čeština (Czech)', czech_mac_ansi: 'Čeština (Czech Mac ANSI)',
  czech_mac_iso: 'Čeština (Czech Mac ISO)', danish: 'Dansk (Danish)', dvorak: 'Dvorak', dvorak_fr: 'Dvorak FR',
  dvorak_programmer: 'Dvorak Programmer', estonian: 'Eesti (Estonian)', eurkey: 'EurKEY', farsi: 'فارسی (Farsi)',
  finnish: 'Suomi (Finnish)', french: 'Français (French)', french_afnor: 'Français (French AFNOR)',
  french_mac_iso: 'Français (French Mac ISO)', german: 'Deutsch (German)', german_mac_iso: 'Deutsch (German Mac ISO)',
  greek: 'Ελληνικά (Greek)', hebrew: 'עברית (Hebrew)', hungarian: 'Magyar (Hungarian)', icelandic: 'Íslenska (Icelandic)',
  irish: 'Gaeilge (Irish)', italian: 'Italiano (Italian)', italian_mac_ansi: 'Italiano (Italian Mac ANSI)',
  italian_mac_iso: 'Italiano (Italian Mac ISO)', japanese: '日本語 (Japanese)', korean: '한국어 (Korean)',
  latvian: 'Latviešu (Latvian)', lithuanian_azerty: 'Lietuvių (Lithuanian AZERTY)', lithuanian_qwerty: 'Lietuvių (Lithuanian QWERTY)',
  neo2: 'Neo 2', nordic: 'Nordic', norman: 'Norman', norwegian: 'Norsk (Norwegian)', plover: 'Plover',
  plover_dvorak: 'Plover Dvorak', polish: 'Polski (Polish)', portuguese: 'Português (Portuguese)',
  portuguese_mac_iso: 'Português (Portuguese Mac ISO)', romanian: 'Română (Romanian)', russian: 'Русский (Russian)',
  russian_typewriter: 'Русский (Russian Typewriter)', serbian: 'Српски (Serbian)', serbian_latin: 'Srpski (Serbian Latin)',
  slovak: 'Slovenčina (Slovak)', slovenian: 'Slovenščina (Slovenian)', spanish: 'Español (Spanish)',
  spanish_dvorak: 'Español (Spanish Dvorak)', spanish_latin_america: 'Español (Spanish Latin America)',
  swedish: 'Svenska (Swedish)', swedish_mac_ansi: 'Svenska (Swedish Mac ANSI)', swedish_mac_iso: 'Svenska (Swedish Mac ISO)',
  swedish_pro_mac_ansi: 'Svenska (Swedish Pro Mac ANSI)', swedish_pro_mac_iso: 'Svenska (Swedish Pro Mac ISO)',
  swiss_de: 'Deutsch (Swiss DE)', swiss_fr: 'Français (Swiss FR)', turkish_f: 'Türkçe (Turkish F)', turkish_q: 'Türkçe (Turkish Q)',
  uk: 'English (UK)', ukrainian: 'Українська (Ukrainian)', us: 'English (US)', us_extended: 'English (US Extended)',
  us_international: 'English (US International)', us_international_linux: 'English (US International Linux)',
  workman: 'Workman', workman_zxcvm: 'Workman (ZXCVm)',
}
const basic = new Map<string, number>()
for (const [hex, key] of Object.entries(spec.keycodes)) {
  const code = Number(hex)
  if (code > 0xff) continue
  for (const name of [key.key, ...('aliases' in key ? key.aliases : [])]) basic.set(name, code)
}

const headers = new Map<string, string>()
for (const file of (await readdir(source)).sort()) {
  if (/^keymap_\w+\.h$/.test(file)) headers.set(file, await readFile(resolve(source, file), 'utf8'))
}
if (!headers.has('keymap_us.h')) throw new Error('Expected QMK keymap_extras containing keymap_us.h')
await mkdir(output, { recursive: true })

const slots = ['base', 'shift', 'altGr', 'shiftAltGr'] as const
type Slot = typeof slots[number]
for (const [file, text] of headers) {
  const id = file.slice(7, -2)
  const definitions = new Map<string, string>()
  const entries: Partial<Record<number, Partial<Record<Slot, string>>>> = {}

  function resolveExpression(value: string, seen = new Set<string>()): { code: number; level: number } | undefined {
    const wrapped = /^(S|LSFT|RSFT|ALGR|RALT|A|LALT)\((.+)\)$/.exec(value)
    if (wrapped) {
      const inner = resolveExpression(wrapped[2]!, seen)
      if (inner) return { code: inner.code, level: inner.level | (wrapped[1]!.endsWith('SFT') || wrapped[1] === 'S' ? 1 : 2) }
      return
    }
    const code = basic.get(value)
    if (code !== undefined) return { code, level: 0 }
    const alias = definitions.get(value)
    if (!alias || seen.has(value)) return
    seen.add(value)
    return resolveExpression(alias, seen)
  }

  function load(header: string, include: boolean, seen = new Set<string>()) {
    if (seen.has(header)) return
    seen.add(header)
    for (const match of header.matchAll(/^#include "(keymap_\w+\.h)"/gm)) {
      const dependency = headers.get(match[1]!)
      if (dependency) load(dependency, true, seen)
    }
    const macros = [...header.matchAll(/^#define[ \t]+(\w+)[ \t]+(\w+(?:\([^/\r\n]*\))?)[ \t]*(?:\/\/[ \t]*(.*))?$/gm)]
    for (const [, name, expr] of macros) definitions.set(name!, expr!.replace(/\s/g, ''))
    if (include) return

    for (const [, name, expr, comment] of macros) {
      const resolved = resolveExpression(expr!.replace(/\s/g, ''))
      if (!resolved) continue
      const label = (/^\(backslash(?:,.*)?\)$/.test(comment?.trim() ?? '') ? '\\' : comment?.trim().replace(/\s+\(.*\)$/, ''))
        || (id.startsWith('plover') ? name!.slice(3).replace(/^STAR$/, '*').replace(/^NUM$/, '#').replace(/^L(.)$/, '$1-').replace(/^R(.)$/, '-$1') : '')
      if (!label) continue
      const { code, level } = resolved
      const legend = entries[code] ??= {}
      legend[slots[level]!] ??= label
    }
  }

  // Plover Dvorak uses the optional Dvorak aliases without including their header.
  const dvorak = id === 'plover_dvorak' ? headers.get('keymap_dvorak.h') : undefined
  if (dvorak) load(dvorak, true)
  load(text, false)
  if (!Object.keys(entries).length) continue // keymap_steno.h defines QMK actions, not basic legends.
  const name = names[id] ?? id.replaceAll('_', ' ')
  const rows = Object.entries(entries).map(([code, legend]) => `    ${JSON.stringify(code)}: ${JSON.stringify(legend)}`)
  await writeFile(resolve(output, `${id}.json`), `{
  "name": ${JSON.stringify(name)},
  "keys": {
${rows.join(',\n')}
  }
}\n`)
}
