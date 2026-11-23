import type { HidDeviceLike } from '~/lib/hid/types'
import { BASTARDKB_VENDOR_ID, getGrantedKeyboards, requestKeyboard } from '~/lib/hid/webhid'
import { openSession, type KeyboardSession } from '~/lib/protocol/session'
import { createSimulatedDevice, type SimulatedDevice } from '~/lib/sim/device'
import { definitionKey } from '~/lib/customDefinitions'
import { definitionForVariant, parseLayout, variantsFor, type Handedness, type KeyboardDefinition, type KeyboardVariant, type Layout } from '~/lib/keyboards'

export type ConnectionStatus = 'disconnected' | 'connecting' | 'connected' | 'desynced' | 'error'

// One keyboard per tab: module-level state shared by every page.
const session = shallowRef<KeyboardSession | null>(null)
const definition = shallowRef<KeyboardDefinition | null>(null)
const layout = shallowRef<Layout | null>(null)
const status = ref<ConnectionStatus>('disconnected')
const error = ref<string | null>(null)
const needsCustomDefinition = ref(false)
const definitionSource = ref<'builtin' | 'custom'>('builtin')
const variant = shallowRef<KeyboardVariant>()
const variantOptions = shallowRef<readonly KeyboardVariant[]>([])
const modelName = computed(() => {
  const selected = variant.value
  if (!selected || definitionSource.value === 'custom') return definition.value?.name
  const ec11 = selected.family === 'Charybdis' && (selected.productId === 0x1832 || selected.productId === 0x1834)
  return ec11 && session.value?.info.encoders ? `${selected.label} · EC11` : selected.label
})
const handednessKnown = computed(() => session.value?.info.argos !== undefined)
const handedness = computed<Handedness>(() => session.value?.info.argos?.pointingSide ?? variant.value?.handedness ?? 'right')
const demo = ref(false)
// The in-memory firmware behind demo mode, for demo-only controls (test page).
const simulator = shallowRef<SimulatedDevice | null>(null)
let device: HidDeviceLike | null = null

const pointingTypes: Partial<Record<number, KeyboardVariant['pointing']>> = { 1: 'procyon', 2: 'trackball', 3: 'cirque' }
const variantNeedsConfirmation = computed(() => {
  const info = session.value?.info
  return info?.vendorId === BASTARDKB_VENDOR_ID && info.productId === 0x1837 && info.profile?.ledCount === undefined
})

function applySelectedProfile(s: KeyboardSession, selected: KeyboardVariant) {
  if (selected.productId !== 0x1837) return
  if (selected.pointing === 'procyon') s.applyVariantProfile(1)
  if (selected.pointing === 'cirque') s.applyVariantProfile(3)
}

function variantStorageKey(dev: HidDeviceLike) {
  return `charybdis.variant:${definitionKey(dev.vendorId, dev.productId)}`
}

function preferredVariant(dev: HidDeviceLike) {
  try { return localStorage.getItem(variantStorageKey(dev)) } catch { return null }
}

function setVariant(id: string) {
  const s = session.value
  const dev = device
  const selected = variantOptions.value.find(item => item.id === id)
  if (!s || !dev || !selected || status.value !== 'connected') return
  if (selected === variant.value && !variantNeedsConfirmation.value) return
  const next = { ...s, info: { ...s.info } }
  applySelectedProfile(next, selected)
  if (definitionSource.value === 'builtin') {
    const def = definitionForVariant(id)
    definition.value = def
    layout.value = parseLayout(def)
  }
  variant.value = selected
  // Session-keyed consumers must discard selections and keymaps projected through the old layout.
  session.value = next
  try { localStorage.setItem(variantStorageKey(dev), id) } catch { /* Keep the in-memory choice. */ }
}

async function attach(dev: HidDeviceLike, custom?: KeyboardDefinition, demoVariantId?: string) {
  await detach()
  status.value = 'connecting'
  error.value = null
  let opened: KeyboardSession | undefined
  try {
    const supported = dev.vendorId === BASTARDKB_VENDOR_ID ? variantsFor(dev.productId) : []
    if (!custom && !supported.length) {
      needsCustomDefinition.value = true
      throw new Error(`No keyboard definition found for ${definitionKey(dev.vendorId, dev.productId)}.`)
    }
    const s = opened = await openSession(dev)
    const detectedSide = s.info.argos?.pointingSide
    const unresolvedMax = dev.productId === 0x1837 && s.info.profile?.ledCount === undefined
    const pointer = unresolvedMax ? undefined : pointingTypes[s.info.pointerType ?? 0]
    const candidates = supported.filter(item =>
      (!detectedSide || item.handedness === detectedSide) && (!pointer || item.pointing === pointer),
    )
    const preferredId = !demoVariantId && candidates.length > 1 ? preferredVariant(dev) : null
    const explicit = demoVariantId
      ? supported.find(item => item.id === demoVariantId)
      : candidates.find(item => item.id === preferredId)
    const selected = explicit ?? candidates[0]
    const def = custom ?? (selected && definitionForVariant(selected.id))
    if (!def) {
      needsCustomDefinition.value = true
      throw new Error(`No built-in definition matches ${definitionKey(dev.vendorId, dev.productId)} and the firmware's reported hardware.`)
    }
    const { rows, cols } = def.matrix
    if (s.info.matrix && (s.info.matrix.rows !== rows || s.info.matrix.cols !== cols)) {
      throw new Error(`The ${rows} × ${cols} custom matrix does not match the keyboard's ${s.info.matrix.rows} × ${s.info.matrix.cols} matrix.`)
    }
    if (2 * rows * cols * s.info.layerCount > 0x10000) {
      throw new Error('The definition’s matrix and firmware layer count exceed the VIA keymap buffer limit.')
    }
    s.info.matrix ??= def.matrix
    if (explicit) applySelectedProfile(s, explicit)
    const parsedLayout = parseLayout(def)
    s.transport.onStateChange((state) => {
      if (session.value?.transport !== s.transport) return
      if (state === 'desynced') status.value = 'desynced'
      if (state === 'closed') status.value = 'disconnected'
    })
    device = dev
    demo.value = demoVariantId !== undefined
    simulator.value = demoVariantId ? (dev as SimulatedDevice) : null
    variant.value = selected
    variantOptions.value = demoVariantId || (custom && dev.productId !== 0x1837) || candidates.length < 2 ? [] : candidates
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
  variant.value = undefined
  variantOptions.value = []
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
  const attachDevice = (dev: HidDeviceLike, demoId?: string) =>
    attach(dev, demoId ? undefined : custom.find(dev.vendorId, dev.productId), demoId)

  return {
    // shallowReadonly: a deep readonly proxy would wrap the protocol clients
    // and swallow the transport's internal state writes.
    session: shallowReadonly(session),
    definition: shallowReadonly(definition),
    modelName,
    variantId: computed(() => variant.value?.id),
    variantOptions: shallowReadonly(variantOptions),
    variantNeedsConfirmation,
    setVariant,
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
      const demoId = demo.value ? variant.value?.id : undefined
      if (!dev) return
      await detach()
      await dev.close().catch(() => {})
      await attachDevice(dev, demoId)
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
    async connectDemo(variantId: string, options: { argos?: boolean } = {}) {
      await attachDevice(createSimulatedDevice({ variant: variantId, argos: options.argos ?? true }), variantId)
    },
    disconnect: detach,
  }
}
