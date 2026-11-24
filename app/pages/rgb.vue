<script setup lang="ts">
import KbKeyboard from '~/components/kb/KbKeyboard.vue'
import KbLayerList from '~/components/kb/KbLayerList.vue'
import RgbGlobal from '~/components/rgb/RgbGlobal.vue'
import RgbRange from '~/components/rgb/RgbRange.vue'
import { ledIndexAt } from '~/data/lighting/profiles'
import { layoutEncoderIndices } from '~/lib/keyboards'
import type { ArgosLed } from '~/lib/protocol/argos'

type Color = Pick<ArgosLed, 'r' | 'g' | 'b'>
type Mode = 'color' | 'passthrough' | 'off'
const tools = [
  { mode: 'color', key: 'Assign color to key', layer: 'Assign color to entire layer' },
  { mode: 'passthrough', key: 'Set key to passthrough', layer: 'Make layer passthrough' },
  { mode: 'off', key: 'Turn key off', layer: 'Turn layer off' },
] as const

const { layout, session, status } = useKeyboard()
const { layers, layerNames, loadLayer } = useKeymap()
const { confirm } = useConfirm()
const { notify } = useNotify()
const layer = ref(0)
const selected = ref<string | null>(null)
const leds = shallowRef(new Map<number, ArgosLed>())
const reading = ref(false)
const working = ref(false)
const progress = ref<number>()
const problem = ref('')
const inspected = ref(false)
const hue = ref(17)
const saturation = ref(255)
const value = ref(255)
const inspectedColor = shallowRef<Color>()

const productId = computed(() => session.value?.info.productId ?? 0)
const profile = computed(() => session.value?.info.profile)
const hasRgb = computed(() => profile.value?.matrixLedCount !== 0)
const ledCount = computed(() => profile.value?.ledCount ?? 0)
const rgbLayerCount = computed(() => session.value?.info.argos?.rgbLayerCount ?? 0)
const available = computed(() => Boolean(session.value?.argos && rgbLayerCount.value && ledCount.value))
const supportedLayer = computed(() => layer.value < rgbLayerCount.value)
const toolsDisabled = computed(() => !available.value || !supportedLayer.value || reading.value || working.value || status.value !== 'connected')
const keycodes = computed(() => layers.value.get(layer.value)?.keys ?? new Map<string, number>())
const encoderCodes = computed(() => layers.value.get(layer.value)?.encoders)
const keyIndices = computed(() => {
  const indices = new Map<string, number>()
  for (const { row, col } of layout.value?.keys ?? []) {
    const index = ledIndexAt(productId.value, ledCount.value, row, col)
    if (index !== undefined) indices.set(`${row},${col}`, index)
  }
  return indices
})
const selectedIndex = computed(() => selected.value === null ? undefined : keyIndices.value.get(selected.value))
const keyDisabled = computed(() => toolsDisabled.value || selectedIndex.value === undefined)
const disabledSlots = computed(() => new Set(layoutEncoderIndices(layout.value).flatMap(index => [`enc:${index}:ccw`, `enc:${index}:cw`])))
const keyColors = computed(() => {
  const colors = new Map<string, string>()
  for (const [id, index] of keyIndices.value) {
    const led = leds.value.get(index)
    if (led?.custom && !led.on) colors.set(id, '#000000')
    else if (led?.custom && !led.passthrough) colors.set(id, hexColor(led))
  }
  return colors
})
const color = computed(() => inspectedColor.value ?? toRgb(hue.value, saturation.value, value.value))
const swatch = computed(() => hexColor(color.value))
const inspectedMode = computed(() => {
  const led = selectedIndex.value === undefined ? undefined : leds.value.get(selectedIndex.value)
  if (!inspected.value || !led) return ''
  if (!led.custom) return 'This key follows the global effect.'
  if (!led.on) return 'This key is off.'
  return led.passthrough ? 'This key is set to passthrough.' : `Key color: ${hexColor(led)}`
})

let active = true
let action: Promise<void> | undefined
onBeforeRouteLeave(async () => { await action })
onScopeDispose(() => { active = false })

watch(session, () => { layer.value = 0; selected.value = null }, { flush: 'sync' })
watch([layer, selected], () => { inspected.value = false })
watch([session, status, layer], ([current, connection, index], _, onCleanup) => {
  if (!current || connection !== 'connected' || !hasRgb.value) return
  let cancelled = false
  onCleanup(() => { cancelled = true })
  void loadLayer(index).catch(error => {
    if (!cancelled) notify.error(`Could not read keymap: ${error instanceof Error ? error.message : String(error)}`)
  })
}, { immediate: true })

const refresh = ref(0)
watch([session, status, layer, refresh], async ([current, connection, targetLayer], _, onCleanup) => {
  leds.value = new Map()
  reading.value = false
  problem.value = ''
  inspected.value = false
  const count = ledCount.value
  if (!current?.argos || !count || targetLayer >= rgbLayerCount.value || connection !== 'connected') return
  let cancelled = false
  onCleanup(() => { cancelled = true })
  reading.value = true
  try {
    const next = new Map<number, ArgosLed>()
    for (let i = 0; i < count; i++) {
      const led = await current.argos.getLed(targetLayer, i)
      if (cancelled) return
      next.set(i, led)
    }
    leds.value = next
  } catch (error) {
    if (!cancelled) report('Could not read layer colors', error)
  } finally {
    if (!cancelled) reading.value = false
  }
}, { immediate: true })

function report(message: string, error: unknown) {
  problem.value = `${message}: ${error instanceof Error ? error.message : String(error)}`
  notify.error(problem.value)
}

function hexColor({ r, g, b }: Color) {
  return `#${((r << 16) | (g << 8) | b).toString(16).padStart(6, '0').toUpperCase()}`
}

function toRgb(hue: number, saturation: number, value: number): Color {
  const channel = (offset: number) => {
    const step = (offset + hue * 6 / 255) % 6
    return Math.round(value * (1 - saturation / 255 * Math.max(0, Math.min(step, 4 - step, 1))))
  }
  return { r: channel(5), g: channel(3), b: channel(1) }
}

function loadPicker({ r, g, b }: Color) {
  const max = Math.max(r, g, b)
  const delta = max - Math.min(r, g, b)
  const sector = !delta ? 0 : max === r ? (g - b) / delta : max === g ? 2 + (b - r) / delta : 4 + (r - g) / delta
  hue.value = Math.round(((sector + 6) % 6) * 255 / 6)
  saturation.value = max ? Math.round(delta * 255 / max) : 0
  value.value = max || 255
  inspectedColor.value = { r, g, b }
}

function setColor(field: 'hue' | 'saturation', next: number) {
  inspectedColor.value = undefined
  if (field === 'hue') hue.value = next
  else saturation.value = next
}

function override(mode: Mode): ArgosLed {
  return {
    ...(mode === 'color' ? color.value : { r: 0, g: 0, b: 0 }),
    custom: true,
    on: mode !== 'off',
    passthrough: mode === 'passthrough',
  }
}

function run(operation: () => Promise<void>) {
  problem.value = ''
  inspected.value = false
  working.value = true
  action = operation().finally(() => { working.value = false; action = undefined })
  return action
}

function editKey(mode: Mode | 'inspect') {
  const argos = session.value?.argos
  const index = selectedIndex.value
  const targetLayer = layer.value
  if (keyDisabled.value || !argos || index === undefined) return
  return run(async () => {
    try {
      if (mode === 'inspect') {
        const led = await argos.getLed(targetLayer, index)
        if (!active || session.value?.argos !== argos) return
        leds.value.set(index, led)
        triggerRef(leds)
        if (led.custom && led.on && !led.passthrough) loadPicker(led)
        inspected.value = true
      } else {
        const led = override(mode)
        await argos.setLed(targetLayer, index, led)
        if (!active || session.value?.argos !== argos) return
        leds.value.set(index, led)
        triggerRef(leds)
      }
    } catch (error) {
      if (active) report(mode === 'inspect' ? 'Could not inspect key color' : 'Could not update key color', error)
    }
  })
}

async function editLayer(tool: typeof tools[number]) {
  const argos = session.value?.argos
  const targetLayer = layer.value
  const count = ledCount.value
  if (!argos || toolsDisabled.value) return
  const led = override(tool.mode)
  working.value = true
  const accepted = await confirm({
    title: tool.layer,
    message: `This replaces all ${count} LED settings on layer ${targetLayer} (${layerNames.value[targetLayer]}).`,
    confirmLabel: 'Apply to layer',
    danger: true,
  })
  working.value = false
  if (!accepted || !active || argos !== session.value?.argos || targetLayer !== layer.value || toolsDisabled.value) return
  return run(async () => {
    let completed = 0
    progress.value = completed
    try {
      for (; completed < count; completed++) {
        if (argos !== session.value?.argos) return
        await argos.setLed(targetLayer, completed, led)
        if (argos !== session.value?.argos) return
        leds.value.set(completed, led)
        progress.value = completed + 1
      }
      notify.success(`Updated ${count} LEDs on layer ${targetLayer}`)
    } catch (error) {
      if (active) report(`Layer update stopped after ${completed} of ${count} LEDs`, error)
    } finally {
      triggerRef(leds)
      progress.value = undefined
    }
  })
}
</script>

<template>
  <section v-if="session && !hasRgb" class="alert alert-soft" role="status">
    <Icon name="lucide:info" class="size-5 shrink-0" aria-hidden="true" />
    <h1 class="font-semibold">This keyboard has no RGB lighting</h1>
  </section>
  <div v-else-if="session" class="@container space-y-4">
    <h1 class="sr-only">RGB configuration</h1>
    <div v-if="layout" class="flex items-start gap-4">
      <KbLayerList v-model="layer" class="shrink-0" :names="layerNames" :disabled="working" />
      <div class="min-w-0 flex-1 overflow-x-auto pb-2">
        <KbKeyboard
          class="min-w-[30rem]" :layout="layout" :keycodes="keycodes" :layer-names="layerNames" :encoder-codes="encoderCodes"
          :selected="selected" :disabled="disabledSlots" :key-colors="keyColors" @select="!working && (selected = $event)"
        />
      </div>
    </div>
    <div class="grid gap-4 @min-[30rem]:grid-cols-2 @min-[56rem]:grid-cols-4">
      <RgbGlobal />
      <section class="card bg-base-300">
        <div class="card-body gap-4 p-6">
          <h2 class="text-balance text-base font-semibold">RGB color picker</h2>
          <div class="grid gap-3">
            <RgbRange label="Hue" hue :value="hue" :disabled="working" @input="setColor('hue', $event)" />
            <RgbRange label="Saturation" :value="saturation" :disabled="working" @input="setColor('saturation', $event)" />
            <div class="flex items-center gap-3">
              <span class="size-10 rounded-field border border-base-content/25" :style="{ backgroundColor: swatch }" aria-hidden="true" />
              <output aria-label="RGB hex value" class="font-mono text-sm">{{ swatch }}</output>
            </div>
          </div>
        </div>
      </section>
      <section class="card bg-base-300">
        <div class="card-body gap-4 p-6">
          <h2 class="text-balance text-base font-semibold">Per key tools</h2>
          <div class="grid gap-2">
            <template v-for="tool in tools" :key="tool.mode">
              <button type="button" class="btn justify-start whitespace-normal" :disabled="keyDisabled" @click="editKey(tool.mode)">{{ tool.key }}</button>
              <button v-if="tool.mode === 'color'" type="button" class="btn justify-start" :disabled="keyDisabled" @click="editKey('inspect')">Inspect key color</button>
            </template>
          </div>
          <p v-if="inspectedMode" class="text-sm text-pretty" role="status">{{ inspectedMode }}</p>
          <p v-else-if="!available" class="text-sm text-pretty text-base-content/70">Per-key overrides require supported Argos firmware.</p>
          <p v-else-if="!supportedLayer" class="text-sm text-pretty text-base-content/70">Argos RGB overrides are available on layers 0–{{ rgbLayerCount - 1 }}.</p>
          <p v-else-if="reading" class="text-sm text-base-content/70" role="status">Reading layer colors…</p>
          <p v-else-if="selected === null" class="text-sm text-pretty text-base-content/70">Select a key to edit its color.</p>
          <p v-else-if="selectedIndex === undefined" class="text-sm text-pretty text-base-content/70">This key has no addressable LED.</p>
        </div>
      </section>
      <section class="card bg-base-300">
        <div class="card-body gap-4 p-6">
          <h2 class="text-balance text-base font-semibold">Layer tools</h2>
          <div class="grid gap-2">
            <button
              v-for="tool in tools" :key="tool.mode" type="button" class="btn h-auto min-h-10 justify-start whitespace-normal"
              :disabled="toolsDisabled" @click="editLayer(tool)"
            >{{ tool.layer }}</button>
          </div>
          <div v-if="progress !== undefined" class="space-y-2">
            <p class="text-sm tabular-nums" aria-live="polite">{{ progress }} / {{ ledCount }} LEDs updated</p>
            <progress class="progress progress-primary w-full" :value="progress" :max="ledCount" aria-label="Layer update progress" />
          </div>
        </div>
      </section>
    </div>
    <div v-if="problem" class="alert alert-error alert-soft">
      <p role="alert">{{ problem }}</p>
      <button v-if="available && status === 'connected'" class="btn btn-sm" type="button" :disabled="working || reading" @click="refresh++">Read layer colors</button>
    </div>
  </div>
</template>
