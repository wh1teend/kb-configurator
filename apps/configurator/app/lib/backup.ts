import {
  hardwareKey, layoutEncoderIndices, normalizeHardware, parseCanonicalHardwareKey, parseHardwareKey,
  type Handedness, type HardwareConfig, type Layout,
} from './keyboards'
import type { ArgosComboDefinition, ArgosLed, ArgosTapDance } from './protocol/argos'
import { HidUnsupportedError } from './protocol/bytes'
import { HostOs, type OsProfile } from './protocol/osProfile'
import type { PointerCustomKeys, PointerDeviceInfo, PointerModeInfo } from './protocol/pointer'
import type { KeyboardSession } from './protocol/session'
import { TapHoldFeature, type TapHoldGlobal, type TapHoldKey, type TapHoldOverride } from './protocol/tapHold'
import { TEXT_SLOT_COUNT, TEXT_SLOT_MAX_LEN } from './protocol/textSlots'
import type { ViaRgbColor, ViaClient } from './protocol/via'

const VERSION = 8
const LEGACY_LED_LAYERS = 10
const MAX_LAYERS = 32
const MAX_MACROS = 128
const MODES = 14
const WORD = 0xffff
const BYTE = 0xff
const textEncoder = new TextEncoder()

type Encoder = { ccw: number; cw: number }
type PointerMode = Pick<PointerModeInfo, 'dpi' | 'invertX' | 'invertY' | 'activateOnLayer' | 'customKeys'>
type RgbSettings = ViaRgbColor & { brightness: number; effect: number; speed: number }
type MacroBackup = { count: number; bytes: number[] }
type TermSettings = { tapping: number; combo: number; flow: number; quick: number }
type ArgosBackup = {
  themeId: number
  welcomeShown: boolean
  terms: TermSettings
  combos: ArgosComboDefinition[]
  tapDances: ArgosTapDance[]
}
type TapHoldBackup = {
  rows: number
  cols: number
  supported: number
  global: TapHoldGlobal
  keys: TapHoldKey[][]
}
type Backup = {
  version: typeof VERSION
  vendorId: number
  productId: number
  hardwareKey: string | null
  pointerType: number | null
  ledCount: number | null
  handedness: Handedness | 'unknown'
  definitionSource: 'builtin' | 'custom'
  layoutFingerprint: string
  layerCount: number
  matrix: { rows: number; cols: number }
  layers: number[][]
  layerMeta?: { visibleCount: number; names: string[] }
  textSlots?: { slotCount: number; maxLen: number; slots: string[] }
  tapHold?: TapHoldBackup
  osProfiles?: OsProfile[]
  encoderIndices?: number[]
  encoders?: Encoder[][]
  macros?: MacroBackup
  argos?: ArgosBackup
  pointer?: PointerDeviceInfo & { timeout: number; modes: PointerMode[] }
  rgb?: RgbSettings
  leds?: ArgosLed[][]
}

type ImportProgress = { completed: number; total: number; section: string }
type ImportSummary = { written: string[]; skipped: string[] }

async function readEach<T>(count: number, read: (index: number) => Promise<T>): Promise<T[]> {
  const items: T[] = []
  for (let i = 0; i < count; i++) items.push(await read(i))
  return items
}

async function optional<T>(read: () => Promise<T>): Promise<T | undefined> {
  try {
    return await read()
  } catch (error) {
    if (!(error instanceof HidUnsupportedError)) throw error
  }
}

async function readRgb(via: ViaClient): Promise<RgbSettings> {
  return {
    effect: await via.getRgbEffect(),
    brightness: await via.getRgbBrightness(),
    speed: await via.getRgbSpeed(),
    ...await via.getRgbColor(),
  }
}

function layoutFingerprint(layout: Layout): string {
  return layout.keys.map(({ row, col }) => `${row},${col}`).sort().join(';')
}

async function planTextSlotWrites(
  client: NonNullable<KeyboardSession['textSlots']>,
  slots: readonly { text: string; byteLength: number }[],
  heapFree: number,
) {
  const writes = []
  for (const [slot, { text, byteLength }] of slots.entries()) {
    const old = await client.read(slot)
    if (old !== text) writes.push({ slot, text, byteLength, oldLength: textEncoder.encode(old).length })
  }
  // Each replacement must coexist with the old record until commit. Reclaim space
  // first, then stage growing records with the largest reclaimable old records first.
  writes.sort((a, b) => {
    const growingA = a.byteLength > a.oldLength
    const growingB = b.byteLength > b.oldLength
    if (growingA !== growingB) return Number(growingA) - Number(growingB)
    return growingA ? b.oldLength - a.oldLength : a.byteLength - b.byteLength
  })
  for (const { byteLength, oldLength } of writes) {
    if (byteLength > heapFree) invalid('text slots do not fit this keyboard’s shared heap without clearing existing text')
    heapFree += oldLength - byteLength
  }
  return writes
}

function backupEncoderIndices(info: KeyboardSession['info'], layout: Layout): number[] {
  if (info.encoderCount !== undefined) return Array.from({ length: info.encoderCount }, (_, index) => index)
  return info.encoders ? layoutEncoderIndices(layout) : []
}

export async function exportConfig(
  { info, via, argos, pointer, textSlots, layerMeta, tapHold, osProfile }: KeyboardSession,
  layout: Layout,
  definitionSource: Backup['definitionSource'],
  hardwareId?: string,
): Promise<string> {
  const { vendorId, productId, layerCount, matrix } = info
  const ledCount = info.profile?.ledCount
  const composition = hardwareId ? parseHardwareKey(hardwareId) : undefined
  const encoderIndices = backupEncoderIndices(info, layout)
  if (!matrix) throw new Error('The keyboard matrix size is unknown.')
  const { rows, cols } = matrix
  const data: Backup = {
    version: VERSION, vendorId, productId, layerCount, matrix,
    hardwareKey: composition ? hardwareKey(composition.model, composition.hardware) : null,
    pointerType: info.pointerType ?? null,
    ledCount: ledCount ?? null,
    handedness: info.argos?.pointingSide ?? 'unknown',
    definitionSource,
    layoutFingerprint: layoutFingerprint(layout),
    layers: await readEach(layerCount, async layer => Array.from(await via.getLayer(layer, rows, cols))),
  }
  if (layerMeta) {
    const { maxLayers, visibleCount } = await layerMeta.info()
    data.layerMeta = { visibleCount, names: await readEach(maxLayers, layer => layerMeta.getName(layer)) }
  }
  if (textSlots) {
    const { slotCount, maxLen } = await textSlots.info()
    data.textSlots = { slotCount, maxLen, slots: await readEach(slotCount, slot => textSlots.read(slot)) }
  }
  if (tapHold) {
    const { rows, cols, supported } = await tapHold.info()
    data.tapHold = {
      rows, cols, supported, global: await tapHold.getGlobal(),
      keys: await readEach(rows, row => readEach(cols, col => tapHold.getKey(row, col))),
    }
  }
  if (osProfile) data.osProfiles = await readEach(HostOs.IOS + 1, os => osProfile.getProfile(os))
  if (encoderIndices.length) {
    data.encoderIndices = encoderIndices
    data.encoders = await readEach(layerCount, async layer => {
      const slots: Encoder[] = []
      for (const index of encoderIndices) slots.push({
        ccw: await via.getEncoder(layer, index, false), cw: await via.getEncoder(layer, index, true),
      })
      return slots
    })
  }
  const macros = await optional(async () => {
    const count = await via.getMacroCount()
    const size = await via.getMacroBufferSize()
    return size ? { count, bytes: Array.from(await via.getMacroBuffer(0, size)) } : undefined
  })
  if (macros) {
    if (macros.bytes.at(-1) !== 0) throw new Error('The macro buffer has an unfinished write. Save or reset macros before exporting.')
    data.macros = macros
  }
  if (argos) {
    const { themeId, welcomeShown, tappingTerm, comboTerm, comboCount, tapDanceCount, rgbLayerCount } = await argos.getKbInfo()
    data.argos = {
      themeId, welcomeShown,
      terms: { tapping: tappingTerm, combo: comboTerm, flow: await argos.getFlowTapTerm(), quick: await argos.getQuickTapTerm() },
      combos: await readEach(comboCount, async index => {
        // The enabled flag is runtime-only; the protocol can restore only the stored definition.
        const { result, keys } = await argos.getCombo(index)
        return { result, keys }
      }),
      tapDances: await readEach(tapDanceCount, index => argos.getTapDance(index)),
    }
    if (ledCount) data.leds = await readEach(rgbLayerCount, layer => readEach(ledCount, index => argos.getLed(layer, index)))
  }
  if (pointer) {
    data.pointer = {
      ...await pointer.getDeviceInfo(),
      timeout: await pointer.getAutoMouseTime(),
      modes: await readEach(MODES, async mode => {
        const { dpi, invertX, invertY, activateOnLayer, customKeys } = await pointer.getModeInfo(mode)
        return { dpi, invertX, invertY, activateOnLayer, customKeys }
      }),
    }
  }
  const rgb = await optional(() => readRgb(via))
  if (rgb) data.rgb = rgb
  return JSON.stringify(data, null, 2)
}

function invalid(field: string): never {
  throw new Error(`Invalid configuration: ${field}.`)
}

function record(value: unknown, field: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) invalid(field)
  return value as Record<string, unknown>
}

function size(value: unknown, length: number, field: string): unknown[] {
  if (!Array.isArray(value) || value.length !== length) invalid(`${field} must contain ${length} entries`)
  return value
}

function int(value: unknown, max: number, field: string): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0 || value > max) invalid(field)
  return value
}

function bool(value: unknown, field: string): boolean {
  if (typeof value !== 'boolean') invalid(field)
  return value
}

function numbers<K extends string>(value: unknown, keys: readonly K[], max: number, field: string): Record<K, number> {
  const fields = record(value, field)
  return Object.fromEntries(keys.map(key => [key, int(fields[key], max, `${field}: ${key}`)])) as Record<K, number>
}

function tapHoldOverride(value: unknown, field: string): TapHoldOverride {
  if (value !== 'inherit' && value !== 'on' && value !== 'off') invalid(field)
  return value
}

function parseTapHold(value: unknown, rows: number, cols: number): TapHoldBackup {
  const backup = record(value, 'tap-hold')
  if (backup.rows !== rows || backup.cols !== cols) invalid('tap-hold matrix dimensions do not match this keyboard')
  const supported = int(backup.supported, 0x3f, 'tap-hold supported features')
  const fields = record(backup.global, 'global tap-hold')
  function feature<T>(bit: TapHoldFeature, value: T, inactive: T, field: string): T {
    if (value !== inactive && !(supported & bit)) invalid(`tap-hold feature ${field} is not supported by the backup`)
    return value
  }
  const global = {
    chordalHold: feature(TapHoldFeature.ChordalHold, bool(fields.chordalHold, 'chordal hold'), false, 'chordal hold'),
    permissiveHold: feature(TapHoldFeature.PermissiveHold, bool(fields.permissiveHold, 'permissive hold'), false, 'permissive hold'),
    holdOnOtherKeyPress: feature(TapHoldFeature.HoldOnOtherKeyPress, bool(fields.holdOnOtherKeyPress, 'hold on other key press'), false, 'hold on other key press'),
    flowTap: feature(TapHoldFeature.FlowTap, bool(fields.flowTap, 'flow tap'), false, 'flow tap'),
    tappingTerm: feature(TapHoldFeature.TappingTerm, int(fields.tappingTerm, WORD, 'tapping term'), 0, 'tapping term'),
    quickTapTerm: feature(TapHoldFeature.QuickTapTerm, int(fields.quickTapTerm, WORD, 'quick tap term'), 0, 'quick tap term'),
    flowTapTerm: feature(TapHoldFeature.FlowTap, int(fields.flowTapTerm, WORD, 'flow tap term'), 0, 'flow tap term'),
  }
  const keys = size(backup.keys, rows, 'tap-hold rows').map(row =>
    size(row, cols, 'tap-hold columns').map((key): TapHoldKey => {
      const fields = record(key, 'per-key tap-hold override')
      return {
        permissiveHold: feature(TapHoldFeature.PermissiveHold, tapHoldOverride(fields.permissiveHold, 'permissive hold override'), 'inherit', 'permissive hold'),
        holdOnOtherKeyPress: feature(TapHoldFeature.HoldOnOtherKeyPress, tapHoldOverride(fields.holdOnOtherKeyPress, 'hold on other key press override'), 'inherit', 'hold on other key press'),
        chordalHold: feature(TapHoldFeature.ChordalHold, tapHoldOverride(fields.chordalHold, 'chordal hold override'), 'inherit', 'chordal hold'),
        tappingTerm: feature(TapHoldFeature.TappingTerm, int(fields.tappingTerm, WORD, 'per-key tapping term'), 0, 'tapping term'),
      }
    }),
  )
  return { rows, cols, supported, global, keys }
}

function sameSettings<T extends object>(a: T, b: T) {
  return (Object.keys(a) as (keyof T)[]).every(key => a[key] === b[key])
}

function sameKeys(a: readonly number[], b: readonly number[]) {
  return a.length === b.length && a.every((key, i) => key === b[i])
}

export async function importConfig(
  { info, via, argos, pointer, textSlots, layerMeta, tapHold, osProfile }: KeyboardSession,
  layout: Layout,
  json: string,
  onProgress?: (progress: ImportProgress) => void,
  activeHardwareKey?: string,
): Promise<ImportSummary> {
  let parsed: unknown
  try { parsed = JSON.parse(json) } catch { invalid('not valid JSON') }
  const data = record(parsed, 'expected a JSON object')
  if (data.version === 1) invalid('backup version 1 does not record handedness or layout; export a new backup from the source keyboard')
  if (data.version === 2) invalid('backup version 2 does not record the vendor ID; export a new backup from the source keyboard')
  const version = int(data.version, VERSION, 'unsupported backup version')
  if (version < 3) invalid('unsupported backup version')
  const currentHardware = activeHardwareKey ? parseHardwareKey(activeHardwareKey)?.hardware : undefined
  let savedHardware: HardwareConfig | undefined
  let migratedEncoderIndices: (number | undefined)[] | undefined
  if (version >= 7 && data.hardwareKey !== null) {
    const saved = typeof data.hardwareKey === 'string' ? parseCanonicalHardwareKey(data.hardwareKey) : undefined
    if (!saved) invalid('hardware key')
    savedHardware = normalizeHardware(saved.model, saved.hardware)
    if (savedHardware !== saved.hardware) {
      // The old composition numbered encoders left to right, including conflicts.
      migratedEncoderIndices = []
      let targetIndex = 0
      for (const side of ['left', 'right'] as const) {
        if (saved.hardware[side].encoder) {
          migratedEncoderIndices.push(savedHardware[side].encoder ? targetIndex++ : undefined)
        }
      }
    }
  } else if (version === 6 && data.variantId !== null) {
    if (typeof data.variantId !== 'string' || !data.variantId) invalid('keyboard variant ID')
    // Older backups used the bare right-handed ID for stock and EC11 firmware.
    const id = (data.variantId === 'charybdis-3x5' || data.variantId === 'charybdis-3x6') && data.encoders !== undefined
      ? `${data.variantId}-ec11` : data.variantId
    savedHardware = parseHardwareKey(id)?.hardware
  }
  const backedUpPointerType = version >= 6 && data.pointerType !== null
    ? int(data.pointerType, BYTE, 'pointing device type')
    : null
  const backedUpLedCount = version >= 6 && data.ledCount !== null
    ? int(data.ledCount, WORD, 'LED count')
    : null
  if (data.vendorId !== info.vendorId) invalid('vendor ID does not match this keyboard')
  if (data.productId !== info.productId) invalid('product ID does not match this keyboard')
  const savedLayerCount = int(data.layerCount, info.layerCount, 'layer count exceeds this keyboard’s capacity')
  if (!savedLayerCount) invalid('layer count')
  const matrix = record(data.matrix, 'matrix dimensions')
  const { rows, cols } = info.matrix ?? invalid('keyboard matrix size is unknown')
  if (matrix.rows !== rows || matrix.cols !== cols) invalid('matrix dimensions do not match this keyboard')
  const { handedness, definitionSource } = data
  if (handedness !== 'left' && handedness !== 'right' && handedness !== 'unknown') invalid('backup handedness')
  if (definitionSource !== 'builtin' && definitionSource !== 'custom') invalid('backup definition source')
  const pointingSide = info.argos?.pointingSide
  if (pointingSide && handedness !== 'unknown' && handedness !== pointingSide && (!savedHardware || !currentHardware)) {
    invalid('handedness does not match this keyboard')
  }
  if (data.layoutFingerprint !== layoutFingerprint(layout)) invalid('layout fingerprint does not match this keyboard')
  const layers = size(data.layers, savedLayerCount, 'keymap layers').map((layer, index) =>
    size(layer, rows * cols, `layer ${index}`).map(key => int(key, WORD, `layer ${index} keycode`)),
  )
  const savedTapHold = version >= 8 && data.tapHold !== undefined ? parseTapHold(data.tapHold, rows, cols) : undefined

  // Stage every write only after its data and the receiver's capacities have been checked.
  const jobs: { section: string; write: () => Promise<void> }[] = []
  const summary: ImportSummary = { written: [], skipped: [] }
  jobs.push({ section: 'Keymap', write: async () => {
    for (const [layer, keys] of layers.entries()) await via.setLayer(layer, rows, cols, keys)
  } })

  if (version >= 4 && data.textSlots !== undefined) {
    const backup = record(data.textSlots, 'text slots')
    const slotCount = int(backup.slotCount, TEXT_SLOT_COUNT, 'text slot count')
    const maxLen = int(backup.maxLen, TEXT_SLOT_MAX_LEN, 'text slot byte limit')
    if (!slotCount || !maxLen) invalid('text slot capacity')
    const target = textSlots ? await textSlots.info() : undefined
    if (target && slotCount > target.slotCount) invalid(`text slot count exceeds this keyboard’s ${target.slotCount} slots`)
    const slots = size(backup.slots, slotCount, 'text slots').map((text, slot) => {
      if (typeof text !== 'string') invalid(`TS_${slot} must be a string`)
      const bytes = textEncoder.encode(text).length
      if (bytes > maxLen) invalid(`TS_${slot} exceeds the backup’s ${maxLen} UTF-8 byte limit`)
      if (target && bytes > target.maxLen) invalid(`TS_${slot} exceeds this keyboard’s ${target.maxLen} UTF-8 byte limit`)
      return { text, byteLength: bytes }
    })
    if (textSlots && target) {
      // Validate the entire heap restore before staging any writes.
      const writes = target.heapFree === undefined
        ? slots.map(({ text }, slot) => ({ slot, text }))
        : await planTextSlotWrites(textSlots, slots, target.heapFree)
      jobs.push({ section: 'Text slots', write: async () => {
        for (const { slot, text } of writes) await textSlots.write(slot, text)
      } })
    } else if (slots.some(({ text }) => Boolean(text))) {
      summary.skipped.push('Text slots (not supported by this firmware)')
    }
  }

  if (version >= 5 && data.layerMeta !== undefined) {
    const backup = record(data.layerMeta, 'layer metadata')
    const { names } = backup
    if (!Array.isArray(names) || !names.length || names.length > MAX_LAYERS) invalid('layer names')
    const visibleCount = int(backup.visibleCount, names.length, 'visible layer count')
    if (!visibleCount) invalid('visible layer count')
    if (layerMeta) {
      const { maxLayers, nameMax } = await layerMeta.info()
      if (names.length > maxLayers) invalid('layer names exceed this keyboard’s layer metadata capacity')
      const validated = names.map((name, layer) => {
        if (typeof name !== 'string') invalid(`layer ${layer} name must be a string`)
        if (textEncoder.encode(name).length > nameMax) invalid(`layer ${layer} name exceeds this keyboard’s ${nameMax} UTF-8 byte limit`)
        return name
      })
      jobs.push({ section: 'Layer metadata', write: async () => {
        for (const [layer, name] of validated.entries()) await layerMeta.setName(layer, name)
        await layerMeta.setVisibleCount(visibleCount)
      } })
    } else {
      summary.skipped.push('Layer metadata (not supported by this firmware)')
    }
  }

  if (version >= 8 && data.osProfiles !== undefined) {
    const profiles = size(data.osProfiles, HostOs.IOS + 1, 'OS profiles').map((item): OsProfile => {
      const entry = record(item, 'OS profile')
      return {
        enabled: bool(entry.enabled, 'OS profile enabled'),
        swapCtrlGui: bool(entry.swapCtrlGui, 'OS profile Ctrl/GUI swap'),
        defaultLayer: entry.defaultLayer === null ? null : int(entry.defaultLayer, savedLayerCount - 1, 'OS profile default layer'),
      }
    })
    if (osProfile) {
      jobs.push({ section: 'OS profiles', write: async () => {
        for (const [os, profile] of profiles.entries()) {
          if (!sameSettings(profile, await osProfile.getProfile(os))) await osProfile.setProfile(os, profile)
        }
      } })
    } else summary.skipped.push('OS profiles (not supported by this firmware)')
  }

  const encoderIndices = new Set(backupEncoderIndices(info, layout))
  if (migratedEncoderIndices) summary.skipped.push('Encoders sharing a pointing-device mount')
  const encoderPlacementDiffers = savedHardware && currentHardware
    && (savedHardware.left.encoder !== currentHardware.left.encoder || savedHardware.right.encoder !== currentHardware.right.encoder)
  if (data.encoders !== undefined && encoderIndices.size && !encoderPlacementDiffers) {
    const layers = size(data.encoders, savedLayerCount, 'encoder layers')
    const saved = version < 7 ? [0, 1] : data.encoderIndices
    if (!Array.isArray(saved) || !saved.length || saved.length > 256) invalid('encoder indices')
    const indices = saved.map(value => int(value, BYTE, 'encoder index'))
    if (new Set(indices).size !== indices.length) invalid('duplicate encoder index')
    const encoders = layers.map(layer =>
      size(layer, indices.length, 'encoder slots').map(encoder => numbers(encoder, ['ccw', 'cw'], WORD, 'encoder')),
    )
    // A probe that found one physical encoder already saved it in slot zero.
    const compactLegacySlots = indices.length === 1 && indices[0] === 0 && migratedEncoderIndices?.includes(0)
    const writable = indices.flatMap((index, column) => {
      const targetIndex = migratedEncoderIndices && !compactLegacySlots ? migratedEncoderIndices[index] : index
      return targetIndex !== undefined && encoderIndices.has(targetIndex) ? [{ index: targetIndex, column }] : []
    })
    if (writable.length) jobs.push({ section: 'Encoders', write: async () => {
      for (const [layer, slots] of encoders.entries()) {
        for (const { index, column } of writable) {
          const { ccw, cw } = slots[column]!
          await via.setEncoder(layer, index, false, ccw)
          await via.setEncoder(layer, index, true, cw)
        }
      }
    } })
    else summary.skipped.push('Encoders (no matching encoder indices)')
  } else if (encoderPlacementDiffers) summary.skipped.push('Encoders (encoder placement differs)')
  else if (!migratedEncoderIndices) summary.skipped.push('Encoders')

  const macroSize = data.macros === undefined ? undefined : await optional(() => via.getMacroBufferSize())
  if (macroSize) {
    const macros = record(data.macros, 'macros')
    const count = await via.getMacroCount()
    const savedCount = int(macros.count, MAX_MACROS, 'macro count')
    if (!savedCount || savedCount > count) invalid('macro count exceeds this keyboard’s capacity')
    const values = macros.bytes
    if (!Array.isArray(values) || values.length > WORD) invalid('macro buffer')
    if (values.at(-1) !== 0) invalid('macro buffer has an unfinished write')
    const marker = macroSize - 1
    const bytes = new Uint8Array(marker)
    // Each macro slot needs a NUL before the separate write marker.
    let terminators = marker
    for (let index = 0; index < values.length - 1; index++) {
      const byte = int(values[index], BYTE, 'macro byte')
      if (!byte) continue
      if (index >= marker) invalid('macro data does not fit this keyboard’s macro buffer')
      bytes[index] = byte
      terminators--
    }
    if (terminators < count) invalid('macro data does not fit this keyboard’s macro buffer')
    jobs.push({ section: 'Macros', write: async () => {
      await via.setMacroBuffer(marker, Uint8Array.of(BYTE))
      await via.setMacroBuffer(0, bytes)
      await via.setMacroBuffer(marker, Uint8Array.of(0))
    } })
  } else summary.skipped.push('Macros')

  if (data.argos !== undefined && argos && info.argos) {
    const settings = record(data.argos, 'Argos settings')
    const { comboCount, comboKeyCount, tapDanceCount } = info.argos
    const theme = int(settings.themeId, BYTE, 'Argos theme')
    const welcome = bool(settings.welcomeShown, 'Argos welcome flag')
    const terms = numbers(settings.terms, ['tapping', 'combo', 'flow', 'quick'], WORD, 'terms')
    const combos = size(settings.combos, comboCount, 'combos').map((value, index) => {
      const combo = record(value, `combo ${index}`)
      const result = int(combo.result, WORD, `combo ${index} result`)
      const keys = size(combo.keys, comboKeyCount, `combo ${index} inputs`).map(key => int(key, WORD, `combo ${index} keycode`))
      const nonzero = keys.filter(Boolean)
      if (new Set(nonzero).size !== nonzero.length || nonzero.some((key, i) => keys[i] !== key)) invalid(`combo ${index} keys must be unique and contiguous`)
      return { result, keys }
    })
    const savedDances = settings.tapDances
    if (!Array.isArray(savedDances) || savedDances.length > tapDanceCount) invalid('tap dances exceed this keyboard’s capacity')
    const dances = savedDances.map(dance =>
      numbers(dance, ['onTap', 'onHold', 'onDoubleTap', 'onTapHold', 'tappingTerm'], WORD, 'tap dance'),
    )
    jobs.push({ section: 'Combos', write: async () => {
      for (const [index, combo] of combos.entries()) {
        let current = await argos.getCombo(index)
        if (sameKeys(current.keys, combo.keys) && current.result === combo.result) continue
        if (!sameKeys(current.keys, combo.keys)) {
          // The firmware rejects codes already in the slot and compacts on each zero.
          for (let n = 0; n < comboKeyCount && current.keys.some(Boolean); n++) {
            await argos.setCombo(index, { result: 0, keys: [] })
            current = await argos.getCombo(index)
          }
          if (current.keys.some(Boolean)) throw new Error(`Could not clear combo ${index}.`)
        }
        await argos.setCombo(index, combo)
        const stored = await argos.getCombo(index)
        if (stored.result !== combo.result || !sameKeys(stored.keys, combo.keys)) throw new Error(`Combo ${index} did not read back correctly.`)
      }
    } })
    jobs.push({ section: 'Tap dances', write: async () => {
      for (const [index, dance] of dances.entries()) await argos.setTapDance(index, dance)
    } })
    jobs.push({ section: 'Terms and Argos preferences', write: async () => {
      await argos.setGlobalTappingTerm(terms.tapping)
      await argos.setGlobalComboTerm(terms.combo)
      await argos.setFlowTapTerm(terms.flow)
      await argos.setQuickTapTerm(terms.quick)
      await argos.setTheme(theme)
      await argos.setWelcomeMessageDisplayed(welcome)
    } })
  } else summary.skipped.push('Combos', 'Tap dances', 'Terms and Argos preferences')

  // Compare global tuning after restoring Argos terms, which can supply its inherited values.
  if (savedTapHold) {
    if (tapHold) {
      const target = await tapHold.info()
      if (target.rows !== rows || target.cols !== cols) invalid('tap-hold matrix dimensions do not match this keyboard')
      if ((savedTapHold.supported & target.supported) !== savedTapHold.supported) invalid('tap-hold feature set exceeds this keyboard’s capabilities')
      jobs.push({ section: 'Tap-hold', write: async () => {
        if (!sameSettings(savedTapHold.global, await tapHold.getGlobal())) await tapHold.setGlobal(savedTapHold.global)
        for (const [row, keys] of savedTapHold.keys.entries()) for (const [col, key] of keys.entries()) {
          if (!sameSettings(key, await tapHold.getKey(row, col))) await tapHold.setKey(row, col, key)
        }
      } })
    } else summary.skipped.push('Tap-hold (not supported by this firmware)')
  }

  const pointing = data.pointer === undefined ? undefined : record(data.pointer, 'pointing settings')
  const pointingType = pointing && int(pointing.type, BYTE, 'pointing device type')
  if (pointing && version >= 6 && pointingType !== backedUpPointerType) {
    invalid('pointing device type does not match the backup metadata')
  }
  const pointerKindsDiffer = savedHardware && currentHardware
    && (savedHardware.left.pointer !== currentHardware.left.pointer || savedHardware.right.pointer !== currentHardware.right.pointer)
  if (pointing && (pointerKindsDiffer || pointingType !== info.pointerType)) {
    summary.skipped.push('Pointing settings (pointing device type differs)')
  } else if (pointing && pointer) {
    const autoMouse = bool(pointing.autoMouseLayerEnabled, 'auto mouse layer')
    const autoPrecision = bool(pointing.autoPrecisionEnabled, 'auto precision')
    const timeout = int(pointing.timeout, WORD, 'auto mouse timeout')
    const modes = size(pointing.modes, MODES, 'pointing modes')
    const validated = await readEach(MODES, async (index): Promise<PointerMode> => {
      const mode = record(modes[index], `pointing mode ${index}`)
      const { minDpi, maxDpi, dpiStep } = await pointer.getModeInfo(index)
      const dpi = int(mode.dpi, maxDpi, `mode ${index} DPI`)
      if (dpi < minDpi || !dpiStep || (dpi - minDpi) % dpiStep !== 0) invalid(`mode ${index} DPI is not supported`)
      return {
        dpi,
        invertX: bool(mode.invertX, `mode ${index} invert X`),
        invertY: bool(mode.invertY, `mode ${index} invert Y`),
        activateOnLayer: int(mode.activateOnLayer, info.layerCount - 1, `mode ${index} layer`),
        customKeys: index >= 9 ? numbers<keyof PointerCustomKeys>(mode.customKeys, ['left', 'right', 'up', 'down'], WORD, `mode ${index} keys`) : undefined,
      }
    })
    jobs.push({ section: 'Pointing settings', write: async () => {
      await pointer.setAutoMouseLayerEnabled(autoMouse)
      await pointer.setAutoPrecisionOnMouseLayerEnabled(autoPrecision)
      await pointer.setAutoMouseTime(timeout)
      for (const [index, mode] of validated.entries()) {
        await pointer.setDpi(index, mode.dpi)
        await pointer.setInvert(index, 0, mode.invertX)
        await pointer.setInvert(index, 1, mode.invertY)
        await pointer.setActivateOnLayer(index, mode.activateOnLayer)
        if (mode.customKeys) await pointer.setCustomMode(index, mode.customKeys)
      }
    } })
  } else summary.skipped.push('Pointing settings')

  const currentRgb = data.rgb === undefined ? undefined : await optional(() => readRgb(via))
  if (currentRgb) {
    const { effect, brightness, speed, hue, saturation } = numbers(data.rgb, ['effect', 'brightness', 'speed', 'hue', 'saturation'], BYTE, 'RGB settings')
    if (effect > 44) invalid('RGB effect is not supported by EC11 firmware')
    jobs.push({ section: 'Global RGB', write: async () => {
      // VIA ignores brightness and color writes while the matrix is off.
      if (effect) await via.setRgbEffect(effect)
      else if (!currentRgb.effect) await via.setRgbEffect(1)
      await via.setRgbBrightness(brightness)
      await via.setRgbSpeed(speed)
      await via.setRgbColor({ hue, saturation })
      if (!effect) await via.setRgbEffect(0)
      await via.saveRgb()
    } })
  } else summary.skipped.push('Global RGB')

  const { profile } = info
  const ledCount = profile?.ledCount
  const savedLeds = data.leds
  const firstLedLayer = Array.isArray(savedLeds) && savedLeds[0]
  const savedLedCount = version >= 6
    ? backedUpLedCount
    : Array.isArray(savedLeds) && savedLeds.length === LEGACY_LED_LAYERS && Array.isArray(firstLedLayer)
      && savedLeds.every(layer => Array.isArray(layer) && layer.length === firstLedLayer.length)
      ? firstLedLayer.length
      : null
  if (savedLeds !== undefined && profile && ledCount === undefined) {
    summary.skipped.push('Per-LED RGB (confirm the keyboard hardware)')
  } else if (savedLeds !== undefined && ledCount !== undefined && savedLedCount !== null && savedLedCount !== ledCount) {
    summary.skipped.push(`Per-LED RGB (LED count differs: backup ${savedLedCount}, keyboard ${ledCount})`)
  } else if (savedLeds !== undefined && argos && ledCount) {
    if (version >= 6 && savedLedCount === null) invalid('per-LED RGB requires a backup LED count')
    if (!Array.isArray(savedLeds) || !savedLeds.length || savedLeds.length > (info.argos?.rgbLayerCount ?? LEGACY_LED_LAYERS)) {
      invalid('RGB layers exceed this keyboard’s capacity')
    }
    const leds = savedLeds.map(layer =>
      size(layer, ledCount, 'layer LED colors').map((value): ArgosLed => {
        const led = record(value, 'LED color')
        return {
          ...numbers(led, ['r', 'g', 'b'], BYTE, 'LED color'),
          passthrough: bool(led.passthrough, 'LED passthrough'),
          on: bool(led.on, 'LED on'),
          custom: bool(led.custom, 'LED custom'),
        }
      }),
    )
    jobs.push({ section: 'Per-LED RGB', write: async () => {
      for (const [layer, colors] of leds.entries()) {
        for (const [index, led] of colors.entries()) {
          const current = await argos.getLed(layer, index)
          if (current.r !== led.r || current.g !== led.g || current.b !== led.b || current.passthrough !== led.passthrough || current.on !== led.on || current.custom !== led.custom) {
            await argos.setLed(layer, index, led)
          }
        }
      }
    } })
  } else summary.skipped.push(profile ? 'Per-LED RGB' : 'Per-LED RGB (unknown hardware profile)')

  for (const { section, write } of jobs) {
    onProgress?.({ completed: summary.written.length, total: jobs.length, section })
    try { await write() } catch (error) {
      throw new Error(`Import stopped while restoring ${section}. Earlier changes may already be on the keyboard.`, { cause: error })
    }
    summary.written.push(section)
    onProgress?.({ completed: summary.written.length, total: jobs.length, section })
  }
  return summary
}
