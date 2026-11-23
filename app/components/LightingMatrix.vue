<script setup lang="ts">
import { lightingProfiles } from '~/data/lighting/profiles'
import type { ViaRgbColor } from '~/lib/protocol/via'

type MatrixSettings = {
  effect: number
  brightness: number
  speed: number
  color: ViaRgbColor
}

const { session, status } = useKeyboard()
const toast = useToast()
const settings = ref<MatrixSettings>()
const loading = ref(false)
const saving = ref(false)
const problem = ref('')
const connected = computed(() => status.value === 'connected')
const locked = computed(() => !connected.value || saving.value)
const colorLocked = computed(() => locked.value || settings.value?.effect === 0)
const effectItems = computed(() => {
  const names = lightingProfiles[session.value?.info.productId ?? 0]?.effects ?? ['Off']
  const items = names.map((label, value) => ({ label, value }))
  const effect = settings.value?.effect
  if (effect !== undefined && effect >= names.length) {
    items.push({ label: `Effect ${effect} (unknown)`, value: effect })
  }
  return items
})

let timer: ReturnType<typeof setTimeout> | undefined
let pending: Partial<MatrixSettings> = {}
let writes = Promise.resolve()
let active = true

function discardPending() {
  clearTimeout(timer)
  pending = {}
}

function report(title: string, error: unknown) {
  problem.value = error instanceof Error ? error.message : String(error)
  toast.add({ title, description: problem.value, color: 'error' })
}

async function read() {
  const via = session.value?.via
  if (!via) return
  loading.value = true
  problem.value = ''
  settings.value = undefined
  try {
    const effect = await via.getRgbEffect()
    const brightness = await via.getRgbBrightness()
    const speed = await via.getRgbSpeed()
    const color = await via.getRgbColor()
    if (active && session.value?.via === via) settings.value = { effect, brightness, speed, color }
  } catch (error) {
    if (active && session.value?.via === via) report('Could not read RGB matrix', error)
  } finally {
    if (active && session.value?.via === via) loading.value = false
  }
}

watch(session, () => {
  discardPending()
  writes = Promise.resolve()
  saving.value = false
  void read()
}, { immediate: true, flush: 'sync' })

function preview<K extends keyof MatrixSettings>(field: K, value: MatrixSettings[K] | undefined) {
  if (value === undefined || !settings.value || locked.value) return
  settings.value[field] = value
  pending[field] = value
  clearTimeout(timer)
  timer = setTimeout(() => { void flush() }, 180)
}

function previewColor(field: keyof ViaRgbColor, value: number | undefined) {
  if (value === undefined || !settings.value || colorLocked.value) return
  preview('color', { ...settings.value.color, [field]: value })
}

function flush() {
  const via = session.value?.via
  const changes = pending
  discardPending()
  if (!via || Object.keys(changes).length === 0) return writes

  writes = writes.then(async () => {
    if (session.value?.via !== via || !connected.value || problem.value) return
    try {
      // Brightness and color writes only work while the effect is enabled.
      if (changes.effect) await via.setRgbEffect(changes.effect)
      if (changes.brightness !== undefined) await via.setRgbBrightness(changes.brightness)
      if (changes.speed !== undefined) await via.setRgbSpeed(changes.speed)
      if (changes.color) await via.setRgbColor(changes.color)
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

async function save() {
  const via = session.value?.via
  if (!via || !settings.value || locked.value) return
  saving.value = true
  try {
    await flush()
    if (session.value?.via !== via || !connected.value || !settings.value) return
    await via.saveRgb()
    if (active && session.value?.via === via) toast.add({ title: 'RGB matrix saved to keyboard', color: 'success' })
  } catch (error) {
    if (active && session.value?.via === via) {
      settings.value = undefined
      report('Could not save RGB matrix', error)
    }
  } finally {
    if (session.value?.via === via) saving.value = false
  }
}

onBeforeRouteLeave(async () => { await flush() })
onScopeDispose(() => {
  active = false
  discardPending()
})
</script>

<template>
  <UCard>
    <template #header>
      <div class="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 class="text-balance font-semibold">RGB matrix</h2>
          <p class="mt-1 text-sm text-muted">Changes preview immediately. Save to keep them after a power cycle.</p>
        </div>
        <UButton icon="i-lucide-save" :loading="saving" :disabled="locked || !settings" @click="save">
          Save to keyboard
        </UButton>
      </div>
    </template>

    <UAlert v-if="problem" color="error" title="RGB matrix error" :description="problem" class="mb-4" />
    <div v-if="loading" class="space-y-2" role="status" aria-label="Reading RGB matrix">
      <USkeleton class="h-4 w-32" />
      <USkeleton class="h-8 w-full" />
    </div>
    <div v-else-if="settings" class="grid gap-x-8 gap-y-5 sm:grid-cols-2 lg:grid-cols-4">
      <UFormField label="Effect" class="sm:col-span-2 lg:col-span-4">
        <USelect :model-value="settings.effect" :items="effectItems" :disabled="locked" aria-label="Effect" class="w-full sm:w-72"
          @update:model-value="preview('effect', $event)" />
      </UFormField>
      <UFormField label="Brightness" :hint="String(settings.brightness)" class="tabular-nums">
        <USlider :model-value="settings.brightness" :max="255" :disabled="colorLocked" aria-label="Brightness"
          @update:model-value="preview('brightness', $event)" />
      </UFormField>
      <UFormField label="Speed" :hint="String(settings.speed)" class="tabular-nums">
        <USlider :model-value="settings.speed" :max="255" :disabled="locked" aria-label="Speed"
          @update:model-value="preview('speed', $event)" />
      </UFormField>
      <UFormField label="Hue" :hint="String(settings.color.hue)" class="tabular-nums">
        <USlider :model-value="settings.color.hue" :max="255" :disabled="colorLocked" aria-label="Hue"
          @update:model-value="previewColor('hue', $event)" />
      </UFormField>
      <UFormField label="Saturation" :hint="String(settings.color.saturation)" class="tabular-nums">
        <USlider :model-value="settings.color.saturation" :max="255" :disabled="colorLocked" aria-label="Saturation"
          @update:model-value="previewColor('saturation', $event)" />
      </UFormField>
      <p v-if="settings.effect === 0" class="text-sm text-muted sm:col-span-2 lg:col-span-4">
        Select an effect to adjust brightness, hue, and saturation.
      </p>
    </div>
    <UButton v-else-if="connected" variant="outline" color="neutral" @click="read">Read from keyboard</UButton>
  </UCard>
</template>
