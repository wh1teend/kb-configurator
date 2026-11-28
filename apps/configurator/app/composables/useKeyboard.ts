import type { HidDeviceLike } from '~/lib/hid/types'
import { BASTARDKB_VENDOR_ID, getGrantedKeyboards, requestKeyboard } from '~/lib/hid/webhid'
import { openSession, type KeyboardSession } from '~/lib/protocol/session'
import { createSimulatedDevice, type SimulatedDevice } from '~/lib/sim/device'
import type { SimulatedBkboot } from '~/lib/sim/bkboot'
import { definitionKey } from '~/lib/customDefinitions'
import { pointingConstraint, resolveHardware } from '~/lib/connectedHardware'
import {
  MODELS, allowedPointers, buildDefinition, hardwareKey, normalizeHardware, parseHardwareKey, parseLayout,
  type Handedness, type HardwareConfig, type KeyboardDefinition, type KeyboardModel, type Layout, type ModelId, type PointerKind,
} from '~/lib/keyboards'

export type ConnectionStatus = 'disconnected' | 'connecting' | 'connected' | 'desynced' | 'error'

export interface UpdaterTarget {
  simulated?: SimulatedBkboot
  enter(): Promise<void>
  findKeyboard(): Promise<HidDeviceLike | undefined>
  attach(device: HidDeviceLike): Promise<boolean>
}

// One keyboard per tab: module-level state shared by every page.
const session = shallowRef<KeyboardSession | null>(null)
const definition = shallowRef<KeyboardDefinition | null>(null)
const layout = shallowRef<Layout | null>(null)
const status = ref<ConnectionStatus>('disconnected')
const error = ref<string | null>(null)
const needsCustomDefinition = ref(false)
const definitionSource = ref<'builtin' | 'custom'>('builtin')
const model = shallowRef<KeyboardModel>()
const hardware = shallowRef<HardwareConfig>()
const activeHardwareKey = computed(() => model.value && hardware.value && hardwareKey(model.value, hardware.value))
const modelName = computed(() => definitionSource.value === 'custom' ? definition.value?.name : model.value?.label)
const handednessKnown = computed(() => session.value?.info.argos !== undefined)
const handedness = computed<Handedness>(() => session.value?.info.argos?.pointingSide
  ?? (hardware.value && primaryPointer(hardware.value)?.side) ?? 'right')
const demo = ref(false)
// The in-memory firmware behind demo mode, for demo-only controls (test page).
const simulator = shallowRef<SimulatedDevice | null>(null)
// Set while a page opens keyboards it may close right away; the workbench shell stays hidden meanwhile.
const probing = ref(false)
let device: HidDeviceLike | null = null

const pointerKinds: Partial<Record<number, Exclude<PointerKind, 'none'>>> = { 1: 'procyon', 2: 'trackball', 3: 'cirque' }
const sides = ['left', 'right'] as const

function primaryPointer(config: HardwareConfig) {
  for (const side of sides) {
    const kind = config[side].pointer
    if (kind !== 'none') return { side, kind }
  }
}

function detectedPointer(s?: KeyboardSession | null) {
  const side = s?.info.argos?.pointingSide
  const kind = pointerKinds[s?.info.pointerType ?? 0]
  return { side, kind }
}

const requiredPointer = computed(() => model.value && pointingConstraint(model.value.stock, detectedPointer(session.value)))
const hardwareNeedsConfirmation = computed(() =>
  model.value?.id === 'dilemma-4x6-4' && !!session.value?.argos && session.value.info.profile?.ledCount === undefined,
)

function applySelectedProfile(s: KeyboardSession, config: HardwareConfig) {
  const side = s.info.argos?.pointingSide
  const kind = detectedPointer(s).kind ?? (side && config[side].pointer !== 'none' ? config[side].pointer : primaryPointer(config)?.kind)
  s.applyVariantProfile(kind === 'procyon' ? 1 : kind === 'cirque' ? 3 : undefined)
}

function hardwareStorageKey(dev: HidDeviceLike) {
  return `charybdis.hardware:${definitionKey(dev.vendorId, dev.productId)}`
}

function savedHardware(dev: HidDeviceLike, id: ModelId) {
  try {
    const stored = localStorage.getItem(hardwareStorageKey(dev))
      ?? localStorage.getItem(`charybdis.variant:${definitionKey(dev.vendorId, dev.productId)}`)
    const parsed = stored ? parseHardwareKey(stored) : undefined
    if (parsed?.model === id) return parsed.hardware
  } catch { /* Use the stock hardware if storage is unavailable. */ }
}

function withDetectedHardware(s: KeyboardSession, board: KeyboardModel, saved?: HardwareConfig): HardwareConfig {
  const { encoderCount, encoders } = s.info
  return resolveHardware(board, { encoderCount, encoders, pointer: detectedPointer(s) }, saved)
}

function setHardware(config: HardwareConfig) {
  const s = session.value
  const dev = device
  const board = model.value
  if (!s || !dev || !board || demo.value || status.value !== 'connected') return
  if (sides.some(side => !allowedPointers(board).includes(config[side].pointer))) return
  const detected = withDetectedHardware(s, board, config)
  const key = hardwareKey(board, config)
  if (hardwareKey(board, detected) !== key) return
  if (key !== activeHardwareKey.value || hardwareNeedsConfirmation.value) {
    const next = { ...s, info: { ...s.info } }
    applySelectedProfile(next, detected)
    if (definitionSource.value === 'builtin') {
      const def = buildDefinition(board, detected)
      layout.value = parseLayout(def)
      definition.value = def
    }
    hardware.value = detected
    // Consumers discard keymaps and selections projected through the old layout.
    session.value = next
  }
  try { localStorage.setItem(hardwareStorageKey(dev), key) } catch { /* Keep the in-memory choice. */ }
}

async function attach(dev: HidDeviceLike, custom?: KeyboardDefinition, demoHardware?: HardwareConfig) {
  await detach()
  status.value = 'connecting'
  error.value = null
  let opened: KeyboardSession | undefined
  try {
    const board = dev.vendorId === BASTARDKB_VENDOR_ID ? MODELS.find(item => item.productId === dev.productId) : undefined
    if (!custom && !board) {
      needsCustomDefinition.value = true
      throw new Error(`No keyboard definition found for ${definitionKey(dev.vendorId, dev.productId)}.`)
    }
    const s = opened = await openSession(dev)
    const saved = board && !demoHardware ? savedHardware(dev, board.id) : undefined
    const config = demoHardware ?? (board && withDetectedHardware(s, board, saved))
    const def = custom ?? (board && config && buildDefinition(board, config))
    if (!def) {
      needsCustomDefinition.value = true
      throw new Error(`No built-in definition matches ${definitionKey(dev.vendorId, dev.productId)}.`)
    }
    const { rows, cols } = def.matrix
    if (s.info.matrix && (s.info.matrix.rows !== rows || s.info.matrix.cols !== cols)) {
      throw new Error(`The ${rows} × ${cols} custom matrix does not match the keyboard's ${s.info.matrix.rows} × ${s.info.matrix.cols} matrix.`)
    }
    if (2 * rows * cols * s.info.layerCount > 0x10000) {
      throw new Error('The definition’s matrix and firmware layer count exceed the VIA keymap buffer limit.')
    }
    s.info.matrix ??= def.matrix
    if (config && (saved || demoHardware)) applySelectedProfile(s, config)
    const parsedLayout = parseLayout(def)
    s.transport.onStateChange((state) => {
      if (session.value?.transport !== s.transport) return
      if (state === 'desynced') status.value = 'desynced'
      if (state === 'closed') status.value = 'disconnected'
    })
    device = dev
    demo.value = demoHardware !== undefined
    simulator.value = demoHardware ? (dev as SimulatedDevice) : null
    model.value = board
    hardware.value = config
    definition.value = def
    layout.value = parsedLayout
    definitionSource.value = custom ? 'custom' : 'builtin'
    session.value = s
    status.value = 'connected'
    if (!demoHardware) rememberDemo()
  } catch (e) {
    status.value = 'error'
    error.value = e instanceof Error ? e.message : String(e)
    await (opened ? opened.close() : dev.close()).catch(() => {})
  }
}

async function detach() {
  const s = session.value
  session.value = null
  definition.value = null
  layout.value = null
  needsCustomDefinition.value = false
  definitionSource.value = 'builtin'
  model.value = undefined
  hardware.value = undefined
  demo.value = false
  device = null
  simulator.value = null
  if (s) await s.close().catch(() => {})
  status.value = 'disconnected'
}

if (import.meta.client && 'hid' in navigator) {
  navigator.hid.addEventListener('disconnect', (e) => {
    if (e.device === (device as unknown)) void detach()
  })
}

// The demo survives a reload of this tab (not its edits: the simulator starts from the example again).
const demoStorageKey = 'bastardkb.demo'
type DemoSetup = { hardware: string; argos: boolean }

function rememberDemo(setup?: DemoSetup) {
  try {
    if (setup) sessionStorage.setItem(demoStorageKey, JSON.stringify(setup))
    else sessionStorage.removeItem(demoStorageKey)
  } catch { /* Without storage a reload returns to the connect page. */ }
}

async function openDemo(model: ModelId, hardware: HardwareConfig, argos: boolean) {
  const config = normalizeHardware(model, hardware)
  await attach(createSimulatedDevice({ model, hardware: config, argos, bkboot: argos }), undefined, config)
  rememberDemo(status.value === 'connected' ? { hardware: hardwareKey(model, config), argos } : undefined)
}

if (import.meta.client) {
  let stored: Partial<DemoSetup> | null = null
  try { stored = JSON.parse(sessionStorage.getItem(demoStorageKey) ?? 'null') } catch { /* Corrupt entry: start normally. */ }
  const setup = typeof stored?.hardware === 'string' ? parseHardwareKey(stored.hardware) : undefined
  if (setup) void openDemo(setup.model, setup.hardware, stored?.argos !== false)
  else rememberDemo()
}

export function useKeyboard() {
  const custom = useCustomDefinitions()
  const attachDevice = (dev: HidDeviceLike, demoHardware?: HardwareConfig) =>
    attach(dev, demoHardware ? undefined : custom.find(dev.vendorId, dev.productId), demoHardware)

  return {
    // shallowReadonly: a deep readonly proxy would wrap the protocol clients
    // and swallow the transport's internal state writes.
    session: shallowReadonly(session),
    definition: shallowReadonly(definition),
    modelName,
    model: shallowReadonly(model),
    hardware: shallowReadonly(hardware),
    hardwareKey: activeHardwareKey,
    requiredPointer,
    hardwareNeedsConfirmation,
    setHardware,
    layout: shallowReadonly(layout),
    handedness,
    handednessKnown,
    definitionSource: readonly(definitionSource),
    status: readonly(status),
    error: readonly(error),
    needsCustomDefinition: readonly(needsCustomDefinition),
    demo: readonly(demo),
    probing: readonly(probing),
    /** Runs `attempt` with the workbench shell hidden, for keyboards opened only to check what they support. */
    async quietly<T>(attempt: () => Promise<T>) {
      probing.value = true
      try {
        return await attempt()
      } finally {
        probing.value = false
      }
    },
    simulator: shallowReadonly(simulator),
    webHidAvailable: import.meta.client && 'hid' in navigator,

    /** Preserve the target and demo state across the keyboard's USB disconnect. */
    updaterTarget(): UpdaterTarget | undefined {
      const original = device
      const current = session.value
      const simulated = simulator.value?.updater
      const demoHardware = demo.value ? hardware.value : undefined
      if (!original || !current?.info.bkboot || status.value !== 'connected') return
      let otherKeyboards: HidDeviceLike[] = []
      return {
        simulated,
        async enter() {
          if (!simulated) otherKeyboards = (await getGrantedKeyboards()).filter(dev => dev !== original)
          if (session.value !== current || status.value !== 'connected') throw new Error('Keyboard connection changed')
          await current.via.rebootToBootloader()
          if (session.value === current) await detach()
        },
        async findKeyboard() {
          if (simulated) return simulated.active ? undefined : original
          const candidates = (await getGrantedKeyboards()).filter(dev =>
            dev.vendorId === original.vendorId && dev.productId === original.productId && !otherKeyboards.includes(dev),
          )
          return candidates.find(dev => dev === original) ?? (candidates.length === 1 ? candidates[0] : undefined)
        },
        async attach(dev: HidDeviceLike) {
          await attachDevice(dev, demoHardware)
          return status.value === 'connected'
        },
      }
    },
    async attachGranted(dev: HidDeviceLike) {
      await attachDevice(dev)
      return status.value === 'connected'
    },

    /** Closes and reopens the current device; the only way out of `desynced`. */
    async recover() {
      const dev = device
      const demoHardware = demo.value ? hardware.value : undefined
      if (!dev) return
      await detach()
      await dev.close().catch(() => {})
      await attachDevice(dev, demoHardware)
    },
    /** Shows the browser device picker, then opens the chosen keyboard. */
    async connect() {
      const dev = await requestKeyboard()
      if (dev) await attachDevice(dev)
    },
    /** Reopens a keyboard this site was already granted, without a picker. */
    async reconnect() {
      const [dev] = await getGrantedKeyboards()
      if (dev) await attachDevice(dev)
    },
    /** Offline mode against the in-memory firmware simulator. */
    connectDemo(model: ModelId, hardware: HardwareConfig, options: { argos?: boolean } = {}) {
      return openDemo(model, hardware, options.argos ?? true)
    },
    async disconnect() {
      rememberDemo()
      await detach()
    },
  }
}
