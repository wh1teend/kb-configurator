import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

// Build ec11 for bastardkb/charybdis/{3x5,3x6}/splinktegrated_rev1 with QMK first.
// Run from configurator: node scripts/gen-ec11-defaults.mjs 3x6 > app/lib/sim/defaults/charybdis_3x6.json
// Objects come from the userspace build dir that `moon run qmk:build` writes
// (override with QMK_BUILD_DIR); set OBJCOPY to override arm-none-eabi-objcopy.
const target = process.argv[2]
if (target !== '3x5' && target !== '3x6') throw new Error('Usage: node scripts/gen-ec11-defaults.mjs <3x5|3x6>')
const cols = target === '3x5' ? 5 : 6
const rows = 8
const qmkBuild = process.env.QMK_BUILD_DIR ?? fileURLToPath(new URL('../../../firmware/qmk/.build/', import.meta.url))
const board = `bastardkb_charybdis_${target}_splinktegrated_rev1_ec11`
const input = resolve(qmkBuild, `obj_${board}/quantum/keymap_introspection.o`)
const temp = mkdtempSync(join(tmpdir(), 'ec11-defaults-'))

try {
  // QMK applies the actual C preprocessor, layout macro, and keycode definitions
  // before emitting this section. In an RP2040 object each keycode is a LE uint16.
  const dataPath = join(temp, 'keymaps.bin')
  execFileSync(process.env.OBJCOPY ?? 'arm-none-eabi-objcopy', [
    '-O', 'binary', '--only-section=.rodata.keymaps', input, dataPath,
  ])
  const data = readFileSync(dataPath)
  const rowBytes = cols * 2
  const layerBytes = rows * rowBytes
  if (data.length === 0 || data.length % layerBytes !== 0) {
    throw new Error(`Unexpected ${target} keymaps section size: ${data.length} bytes`)
  }

  const layers = []
  for (let base = 0; base < data.length; base += layerBytes) {
    const lines = []
    for (let row = 0; row < rows; row++) {
      const keys = Array.from({ length: cols }, (_, col) => data.readUInt16LE(base + row * rowBytes + 2 * col))
      lines.push(`    ${JSON.stringify(keys)}`)
    }
    layers.push(`  [\n${lines.join(',\n')}\n  ]`)
  }
  process.stdout.write(`[\n${layers.join(',\n')}\n]\n`)
} finally {
  rmSync(temp, { recursive: true, force: true })
}
