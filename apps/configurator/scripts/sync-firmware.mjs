import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { pathToFileURL } from 'node:url'

// This branch builds signed bkboot apps (.bin), not standalone UF2s. The bundled images are legacy
// recovery builds, so only an explicit directory of verified legacy UF2s may replace them.
if (!process.env.FIRMWARE_DIR) throw new Error('Set FIRMWARE_DIR to a directory of verified legacy (unsigned) EC11 UF2s')
const source = pathToFileURL(`${process.env.FIRMWARE_DIR}/`)
// Not public/firmware: a directory there shadows the /firmware page on static hosts.
const output = new URL('../public/uf2/', import.meta.url)
const builds = [
  { model: 'Charybdis Nano (3×5)', matrix: '3x5' },
  { model: 'Charybdis Mini (3×6)', matrix: '3x6' },
]
const files = await Promise.all(builds.map(async ({ model, matrix }) => {
  const file = `bastardkb_charybdis_${matrix}_splinktegrated_rev1_ec11.uf2`
  const bytes = await readFile(new URL(file, source))
  // modelId matches the configurator's ModelId so the connected keyboard can pick its build.
  return { bytes, manifest: { file, model, modelId: `charybdis-${matrix}`, label: `${model} · Splinktegrated rev1 · EC11`, size: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') } }
}))
await mkdir(output, { recursive: true })
await Promise.all(files.map(({ bytes, manifest }) => writeFile(new URL(manifest.file, output), bytes)))
await writeFile(new URL('manifest.json', output), `${JSON.stringify(files.map(({ manifest }) => manifest), null, 2)}\n`)
console.log(`Synced ${files.length} EC11 firmware builds`)
