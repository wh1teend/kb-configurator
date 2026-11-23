<script setup lang="ts">
import RgbRange from './RgbRange.vue'
import { lightingProfiles } from '~/data/lighting/profiles'
import type { ViaRgbColor } from '~/lib/protocol/via'

type Settings = { effect: number; brightness: number; color: ViaRgbColor; speed: number }
const { session, status } = useKeyboard()
const { notify } = useNotify()
const settings = ref<Settings>()
const loading = ref(false)
const saving = ref(false)
const problem = ref('')
const disabled = computed(() => status.value !== 'connected' || saving.value)
const colorDisabled = computed(() => disabled.value || settings.value?.effect === 0)
const effects = computed(() => lightingProfiles[session.value?.info.productId ?? 0]?.effects ?? ['Off'])
const hasUnknownEffect = computed(() => (settings.value?.effect ?? 0) >= effects.value.length)

let timer: ReturnType<typeof setTimeout> | undefined
let pending: Partial<Settings> = {}
let writes = Promise.resolve()
let active = true

function discardPending() {
  clearTimeout(timer)
  pending = {}
}

function report(message: string, error: unknown) {
  problem.value = `${message}: ${error instanceof Error ? error.message : String(error)}`
  notify.error(problem.value)
}

async function read() {
  const via = session.value?.via
  if (!via || status.value !== 'connected') return
  loading.value = true
  problem.value = ''
  settings.value = undefined
  try {
    const effect = await via.getRgbEffect()
    const brightness = await via.getRgbBrightness()
    const color = await via.getRgbColor()
    const speed = await via.getRgbSpeed()
    if (active && session.value?.via === via) settings.value = { effect, brightness, color, speed }
  } catch (error) {
    if (active && session.value?.via === via) report('Could not read global effects', error)
  } finally {
    if (active && session.value?.via === via) loading.value = false
  }
}

watch([session, status], ([current, connection], [previous]) => {
  if (current !== previous) {
    discardPending()
    writes = Promise.resolve()
    saving.value = false
    loading.value = false
    settings.value = undefined
  }
  if (connection === 'connected') void read()
}, { immediate: true })

function preview<K extends keyof Settings>(field: K, value: Settings[K]) {
  if (!settings.value || disabled.value) return
  settings.value[field] = value
  pending[field] = value
  clearTimeout(timer)
  timer = setTimeout(() => { void flush() }, 150)
}

function previewColor(field: keyof ViaRgbColor, value: number) {
  if (settings.value && !colorDisabled.value) preview('color', { ...settings.value.color, [field]: value })
}

function flush() {
  const via = session.value?.via
  const changes = pending
  discardPending()
  if (!via || Object.keys(changes).length === 0) return writes
  writes = writes.then(async () => {
    if (session.value?.via !== via || status.value !== 'connected' || !settings.value) return
    try {
      // VIA ignores brightness and color while the matrix effect is off.
      if (changes.effect) await via.setRgbEffect(changes.effect)
      if (changes.brightness !== undefined) await via.setRgbBrightness(changes.brightness)
      if (changes.color) await via.setRgbColor(changes.color)
      if (changes.speed !== undefined) await via.setRgbSpeed(changes.speed)
      if (changes.effect === 0) await via.setRgbEffect(0)
    } catch (error) {
      if (!active || session.value?.via !== via) return
      discardPending()
      settings.value = undefined
      report('Could not apply RGB preview', error)
    }
  })
  return writes
}

function save() {
  const via = session.value?.via
  if (!via || !settings.value || disabled.value) return
  saving.value = true
  writes = flush().then(async () => {
    if (session.value?.via !== via) return
    try {
      if (!settings.value || status.value !== 'connected') return
      await via.saveRgb()
      if (active && session.value?.via === via) notify.success('Global effects saved to keyboard')
    } catch (error) {
      if (active && session.value?.via === via) report('Could not save global effects', error)
    } finally {
      if (session.value?.via === via) saving.value = false
    }
  })
}

onBeforeRouteLeave(async () => { await flush() })
onScopeDispose(() => {
  active = false
  discardPending()
})
</script>

<template>
  <section class="card bg-base-300">
    <div class="card-body gap-4 p-6">
      <h2 class="text-balance text-base font-semibold">Global effects</h2>
      <p v-if="problem" class="text-pretty text-sm text-error" role="alert">{{ problem }}</p>
      <div v-if="loading" class="space-y-3" role="status" aria-label="Reading global effects">
        <div v-for="index in 5" :key="index" class="skeleton h-10 w-full" />
      </div>
      <div v-else-if="settings" class="grid gap-2">
        <RgbRange label="Brightness" :value="settings.brightness" :disabled="colorDisabled" @input="preview('brightness', $event)" />
        <label class="grid gap-1 text-sm">
          <span>Effect type</span>
          <select
            class="select w-full" :value="settings.effect" :disabled="disabled"
            @change="preview('effect', Number(($event.currentTarget as HTMLSelectElement).value))"
          >
            <option v-for="(name, index) in effects" :key="index" :value="index">{{ index === 0 ? 'All Off' : name }}</option>
            <option v-if="hasUnknownEffect" :value="settings.effect">Effect {{ settings.effect }} (unknown)</option>
          </select>
        </label>
        <RgbRange label="Effect hue" hue :value="settings.color.hue" :disabled="colorDisabled" @input="previewColor('hue', $event)" />
        <RgbRange label="Effect saturation" :value="settings.color.saturation" :disabled="colorDisabled" @input="previewColor('saturation', $event)" />
        <RgbRange label="Effect speed" :value="settings.speed" :disabled="disabled" @input="preview('speed', $event)" />
        <button type="button" class="btn mt-2" :disabled="disabled" @click="save">
          <span v-if="saving" class="loading loading-spinner loading-xs" aria-hidden="true" />
          <Icon v-else name="lucide:save" class="size-4" aria-hidden="true" />
          Save to keyboard
        </button>
        <p v-if="settings.effect === 0" class="text-pretty text-xs text-base-content/70">Select an effect to adjust brightness, hue and saturation.</p>
        <p v-else class="text-pretty text-xs text-base-content/70">Save to keep global effects after a power cycle.</p>
      </div>
      <button v-else-if="status === 'connected'" type="button" class="btn" @click="read">Read from keyboard</button>
    </div>
  </section>
</template>
