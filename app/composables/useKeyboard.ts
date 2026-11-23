import type { HidDeviceLike } from '~/lib/hid/types'
import { BASTARDKB_VENDOR_ID, getGrantedKeyboards, requestKeyboard } from '~/lib/hid/webhid'
import { openSession, type KeyboardSession } from '~/lib/protocol/session'
import { createSimulatedDevice, type SimulatedDevice } from '~/lib/sim/device'
import { definitionKey } from '~/lib/customDefinitions'
import { definitionFor, parseLayout, type Handedness, type KeyboardDefinition, type Layout } from '~/lib/keyboards'

export type ConnectionStatus = 'disconnected' | 'connecting' | 'connected' | 'desynced' | 'error'

// One keyboard per tab: module-level state shared by every page.
const session = shallowRef<KeyboardSession | null>(null)
const definition = shallowRef<KeyboardDefinition | null>(null)
const layout = shallowRef<Layout | null>(null)
const status = ref<ConnectionStatus>('disconnected')
const error = ref<string | null>(null)
const needsCustomDefinition = ref(false)
const definitionSource = ref<'builtin' | 'custom'>('builtin')
const modelName = computed(() => {
  const name = definition.value?.name
  return name && definitionSource.value === 'builtin' && session.value?.info.encoders ? `${name} · EC11` : name
})
const handednessKnown = computed(() => session.value?.info.argos !== undefined)
const handedness = computed<Handedness>(() => session.value?.info.argos?.pointingSide ?? 'right')
const demo = ref(false)
// The in-memory firmware behind demo mode, for demo-only controls (test page).
const simulator = shallowRef<SimulatedDevice | null>(null)
let device: HidDeviceLike | null = null

async function attach(dev: HidDeviceLike, isDemo: boolean, custom?: KeyboardDefinition) {
  await detach()
  status.value = 'connecting'
  error.value = null
  let opened: KeyboardSession | undefined
  try {
    const builtIn = dev.vendorId === BASTARDKB_VENDOR_ID
    if (!custom && !(builtIn && definitionFor(dev.productId))) {
      needsCustomDefinition.value = true
      throw new Error(`No keyboard definition found for ${definitionKey(dev.vendorId, dev.productId)}.`)
    }
    const s = opened = await openSession(dev)
    const def = (custom ?? definitionFor(dev.productId, s.info.argos?.pointingSide))!
    const { rows, cols } = def.matrix
    if (s.info.matrix && (s.info.matrix.rows !== rows || s.info.matrix.cols !== cols)) {
      throw new Error(`The ${rows} × ${cols} custom matrix does not match the keyboard's ${s.info.matrix.rows} × ${s.info.matrix.cols} matrix.`)
    }
    if (2 * rows * cols * s.info.layerCount > 0x10000) {
      throw new Error('The definition’s matrix and firmware layer count exceed the VIA keymap buffer limit.')
    }
    s.info.matrix ??= def.matrix
    const parsedLayout = parseLayout(def)
    s.transport.onStateChange((state) => {
      if (state === 'desynced') status.value = 'desynced'
      if (state === 'closed' && session.value === s) status.value = 'disconnected'
    })
    device = dev
    demo.value = isDemo
    simulator.value = isDemo ? (dev as SimulatedDevice) : null
    definition.value = def
    layout.value = parsedLayout
    definitionSource.value = custom ? 'custom' : 'builtin'
    session.value = s
    status.value = 'connected'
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

export function useKeyboard() {
  const custom = useCustomDefinitions()
  const attachDevice = (dev: HidDeviceLike, isDemo: boolean) => attach(dev, isDemo, custom.find(dev.vendorId, dev.productId))

  return {
    // shallowReadonly: a deep readonly proxy would wrap the protocol clients
    // and swallow the transport's internal state writes.
    session: shallowReadonly(session),
    definition: shallowReadonly(definition),
    modelName,
    layout: shallowReadonly(layout),
    handedness,
    handednessKnown,
    definitionSource: readonly(definitionSource),
    status: readonly(status),
    error: readonly(error),
    needsCustomDefinition: readonly(needsCustomDefinition),
    demo: readonly(demo),
    simulator: shallowReadonly(simulator),
    webHidAvailable: import.meta.client && 'hid' in navigator,

    /** Closes and reopens the current device; the only way out of `desynced`. */
    async recover() {
      const dev = device
      const wasDemo = demo.value
      if (!dev) return
      await detach()
      await dev.close().catch(() => {})
      await attachDevice(dev, wasDemo)
    },
    /** Shows the browser device picker, then opens the chosen keyboard. */
    async connect() {
      const dev = await requestKeyboard()
      if (dev) await attachDevice(dev, false)
    },
    /** Reopens a keyboard this site was already granted, without a picker. */
    async reconnect() {
      const [dev] = await getGrantedKeyboards()
      if (dev) await attachDevice(dev, false)
    },
    /** Offline mode against the in-memory firmware simulator. */
    async connectDemo(productId: 0x1834 | 0x1832, argos = true) {
      await attachDevice(createSimulatedDevice({ productId, argos }), true)
    },
    disconnect: detach,
  }
}
