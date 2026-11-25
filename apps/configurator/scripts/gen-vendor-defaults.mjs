import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

// Compile the two right-handed Mini/Nano targets with `-km default` and the rest with `-km vendor`.
// From configurator: node scripts/gen-vendor-defaults.mjs > app/lib/sim/defaults/vendor.json
// QMK_HOME defaults to the pinned firmware/qmk_firmware submodule (stock builds land in its .build);
// set QMK_BUILD_DIR or OBJCOPY to override the build dir or arm-none-eabi-objcopy.
const stockTargets = [
  'charybdis/3x5/splinktegrated_rev1',
  'charybdis/3x6/splinktegrated_rev1',
]
const targets = [
  ...stockTargets,
  'charybdis/3x5_left/splinktegrated_rev1',
  'charybdis/3x6_left/splinktegrated_rev1',
  'charybdis/4x6/splinktegrated_rev1',
  'charybdis/4x6_left/splinktegrated_rev1',
  'dilemma/3x5_2',
  'dilemma/3x5_3',
  'dilemma/3x5_3_procyon',
  'dilemma/3x5_3_trackball',
  'dilemma/4x6_4',
  'dilemma/4x6_4_procyon',
]
const qmkRoot = process.env.QMK_HOME ?? fileURLToPath(new URL('../../../firmware/qmk_firmware/', import.meta.url))
const qmkBuild = process.env.QMK_BUILD_DIR ?? resolve(qmkRoot, '.build')
const temp = mkdtempSync(join(tmpdir(), 'vendor-defaults-'))

try {
  const variants = []
  for (const target of targets) {
    const stock = stockTargets.includes(target)
    const build = resolve(qmkBuild, `obj_bastardkb_${target.replaceAll('/', '_')}_${stock ? 'default' : 'vendor'}`)
    const config = readFileSync(join(build, 'src', 'info_config.h'), 'utf8')
    const rows = Number(config.match(/^#\s*define MATRIX_ROWS (\d+)/m)?.[1])
    const cols = Number(config.match(/^#\s*define MATRIX_COLS (\d+)/m)?.[1])
    const input = join(build, 'quantum', 'keymap_introspection.o')

    // QMK expands C keycodes and matrix layout macros before emitting these RP2040 tables.
    const readSection = (name) => {
      const output = join(temp, `${name}.bin`)
      execFileSync(process.env.OBJCOPY ?? 'arm-none-eabi-objcopy', ['-O', 'binary', `--only-section=.rodata.${name}`, input, output])
      const data = readFileSync(output)
      if (data.length % 2 !== 0) throw new Error(`Odd byte count in ${target}/${name}`)
      return Array.from({ length: data.length / 2 }, (_, i) => data.readUInt16LE(i * 2))
    }
    const keys = readSection('keymaps')
    const encoders = readSection('encoder_map')
    const layerSize = rows * cols
    const layers = keys.length / layerSize
    if (!(layers > 0 && Number.isInteger(layers)) || encoders.length % (layers * 2) !== 0) {
      throw new Error(`Unexpected layer or encoder map size on ${target}`)
    }
    const encoderStride = encoders.length / layers
    const keymap = Array.from({ length: layers }, (_, i) => `      ${JSON.stringify(keys.slice(i * layerSize, (i + 1) * layerSize))}`)
    const encoderMap = encoderStride === 0 ? '[]' : `[\n${Array.from({ length: layers }, (_, i) =>
      `      ${JSON.stringify(encoders.slice(i * encoderStride, (i + 1) * encoderStride))}`).join(',\n')}\n    ]`
    const id = target.split('/').slice(0, 2).join('-').replaceAll('_', '-')
    variants.push(`  ${JSON.stringify(id)}: {\n    "keymap": [\n${keymap.join(',\n')}\n    ],\n    "encoders": ${encoderMap}\n  }`)
  }
  process.stdout.write(`{\n${variants.join(',\n')}\n}\n`)
} finally {
  rmSync(temp, { recursive: true, force: true })
}
