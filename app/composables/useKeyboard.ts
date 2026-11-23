import type { HidDeviceLike } from '~/lib/hid/types'
import { getGrantedKeyboards, requestKeyboard } from '~/lib/hid/webhid'
import { openSession, type KeyboardSession } from '~/lib/protocol/session'
import { createSimulatedDevice, type SimulatedDevice } from '~/lib/sim/device'
import { definitionFor, parseLayout, type KeyboardDefinition, type Layout } from '~/lib/keyboards'

export type ConnectionStatus = 'disconnected' | 'connecting' | 'connected' | 'desynced' | 'error'

// One keyboard per tab: module-level state shared by every page.
const session = shallowRef<KeyboardSession | null>(null)
const definition = shallowRef<KeyboardDefinition | null>(null)
const layout = shallowRef<Layout | null>(null)
const status = ref<ConnectionStatus>('disconnected')
const error = ref<string | null>(null)
const demo = ref(false)
// The in-memory firmware behind demo mode, for demo-only controls (test page).
const simulator = shallowRef<SimulatedDevice | null>(null)
let device: HidDeviceLike | null = null

async function attach(dev: HidDeviceLike, isDemo: boolean) {
  await detach()
  status.value = 'connecting'
  error.value = null
  try {
    const def = definitionFor(dev.productId)
    if (!def) throw new Error(`Unsupported keyboard (product id 0x${dev.productId.toString(16)})`)
    if (!dev.opened) await dev.open()
    const s = await openSession(dev)
    s.transport.onStateChange((state) => {
      if (state === 'desynced') status.value = 'desynced'
      if (state === 'closed' && session.value === s) status.value = 'disconnected'
    })
    device = dev
    demo.value = isDemo
    simulator.value = isDemo ? (dev as SimulatedDevice) : null
    definition.value = def
    layout.value = parseLayout(def)
    session.value = s
    status.value = 'connected'
  } catch (e) {
    status.value = 'error'
    error.value = e instanceof Error ? e.message : String(e)
    await dev.close().catch(() => {})
  }
}

async function detach() {
  const s = session.value
  session.value = null
  definition.value = null
  layout.value = null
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
  return {
    // shallowReadonly: a deep readonly proxy would wrap the protocol clients
    // and swallow the transport's internal state writes.
    session: shallowReadonly(session),
    definition: shallowReadonly(definition),
    layout: shallowReadonly(layout),
    status: readonly(status),
    error: readonly(error),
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
      await attach(dev, wasDemo)
    },
    /** Shows the browser device picker, then opens the chosen keyboard. */
    async connect() {
      const dev = await requestKeyboard()
      if (dev) await attach(dev, false)
    },
    /** Reopens a keyboard this site was already granted, without a picker. */
    async reconnect() {
      const [dev] = await getGrantedKeyboards()
      if (dev) await attach(dev, false)
    },
    /** Offline mode against the in-memory firmware simulator. */
    async connectDemo(productId: 0x1834 | 0x1832) {
      await attach(createSimulatedDevice({ productId, encoder: true, pointer: true, argos: true }), true)
    },
    disconnect: detach,
  }
}
