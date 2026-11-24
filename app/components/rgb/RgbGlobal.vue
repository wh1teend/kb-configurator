<script setup lang="ts">
import { Save } from '@lucide/vue'
import { Alert, AlertDescription } from '~/components/ui/alert'
import { Button } from '~/components/ui/button'
import { Card, CardContent, CardFooter, CardHeader, CardTitle } from '~/components/ui/card'
import { Field, FieldGroup, FieldLabel } from '~/components/ui/field'
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from '~/components/ui/select'
import { Skeleton } from '~/components/ui/skeleton'
import { Spinner } from '~/components/ui/spinner'
import RgbRange from './RgbRange.vue'
import { rgbEffects } from '~/data/lighting/profiles'
import type { ViaRgbColor } from '~/lib/protocol/via'

type Settings = { effect: number; brightness: number; color: ViaRgbColor; speed: number }
const { session, status } = useKeyboard()
const { notify } = useNotify()
const { t } = useI18n()
const { register } = useCommands()
const settings = ref<Settings>()
const loading = ref(false)
const saving = ref(false)
const errorState = shallowRef<{ key: string; error: string }>()
const problem = computed(() => errorState.value ? t(errorState.value.key, { error: errorState.value.error }) : '')
const disabled = computed(() => status.value !== 'connected' || saving.value)
const colorDisabled = computed(() => disabled.value || settings.value?.effect === 0)
const effectCount = computed(() => session.value?.info.profile ? rgbEffects.length : 1)
const hasUnknownEffect = computed(() => (settings.value?.effect ?? 0) >= effectCount.value)
let previousEffect: number | undefined
register(() => [{
  id: 'rgb.toggle',
  group: 'actions',
  label: t('rgb.toggleLightingCommand'),
  disabled: disabled.value || !settings.value || (settings.value.effect === 0 && previousEffect === undefined && effectCount.value < 2),
  run: () => {
    if (!settings.value) return
    const next = settings.value.effect === 0 ? previousEffect ?? (effectCount.value > 1 ? 1 : 0) : 0
    if (next !== settings.value.effect) preview('effect', next)
  },
}])

let timer: ReturnType<typeof setTimeout> | undefined
let pending: Partial<Settings> = {}
let writes = Promise.resolve()
let active = true

function discardPending() {
  clearTimeout(timer)
  pending = {}
}

function report(key: string, error: unknown) {
  errorState.value = { key, error: error instanceof Error ? error.message : String(error) }
  notify.error(problem.value)
}

async function read() {
  const via = session.value?.via
  if (!via || status.value !== 'connected') return
  loading.value = true
  errorState.value = undefined
  settings.value = undefined
  try {
    const effect = await via.getRgbEffect()
    const brightness = await via.getRgbBrightness()
    const color = await via.getRgbColor()
    const speed = await via.getRgbSpeed()
    if (active && session.value?.via === via) {
      if (effect > 0) previousEffect = effect
      settings.value = { effect, brightness, color, speed }
    }
  } catch (error) {
    if (active && session.value?.via === via) report('rgb.errors.readGlobal', error)
  } finally {
    if (active && session.value?.via === via) loading.value = false
  }
}

watch([session, status], ([current, connection], [previous]) => {
  if (current !== previous) {
    previousEffect = undefined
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
  if (field === 'effect' && typeof value === 'number' && value > 0) previousEffect = value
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
      report('rgb.errors.preview', error)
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
      if (active && session.value?.via === via) notify.success(t('rgb.globalSaved'))
    } catch (error) {
      if (active && session.value?.via === via) report('rgb.errors.saveGlobal', error)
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
  <Card class="min-w-0">
    <CardHeader>
      <CardTitle class="text-balance"><h2>{{ t('rgb.globalEffects') }}</h2></CardTitle>
    </CardHeader>
    <CardContent class="flex flex-col gap-3">
      <Alert v-if="problem" variant="destructive">
        <AlertDescription class="wrap-break-word">{{ problem }}</AlertDescription>
      </Alert>
      <div v-if="loading" class="flex flex-col gap-3" role="status" :aria-label="t('rgb.readingGlobal')">
        <Skeleton v-for="index in 5" :key="index" class="h-8 w-full" />
      </div>
      <FieldGroup v-else-if="settings" class="gap-4">
        <RgbRange :label="t('rgb.brightness')" :value="settings.brightness" :disabled="colorDisabled" @input="preview('brightness', $event)" />
        <Field class="gap-2" :data-disabled="disabled">
          <FieldLabel id="rgb-effect-label" for="rgb-effect">{{ t('rgb.effectType') }}</FieldLabel>
          <Select
            :model-value="settings.effect" :disabled="disabled"
            @update:model-value="typeof $event === 'number' && preview('effect', $event)"
          >
            <SelectTrigger
              id="rgb-effect" aria-labelledby="rgb-effect-label"
              class="min-h-8 w-full whitespace-normal data-[size=default]:h-auto *:data-[slot=select-value]:line-clamp-none"
            >
              <SelectValue>
                {{ hasUnknownEffect ? t('rgb.unknownEffect', { id: settings.effect }) : t(`rgb.effects.${settings.effect}`) }}
              </SelectValue>
            </SelectTrigger>
            <SelectContent position="popper" class="max-w-[min(24rem,var(--reka-select-content-available-width))]">
              <SelectGroup>
                <SelectItem v-for="id in effectCount" :key="id" :value="id - 1">{{ t(`rgb.effects.${id - 1}`) }}</SelectItem>
                <SelectItem v-if="hasUnknownEffect" :value="settings.effect">{{ t('rgb.unknownEffect', { id: settings.effect }) }}</SelectItem>
              </SelectGroup>
            </SelectContent>
          </Select>
        </Field>
        <RgbRange :label="t('rgb.effectHue')" hue :value="settings.color.hue" :disabled="colorDisabled" @input="previewColor('hue', $event)" />
        <RgbRange :label="t('rgb.effectSaturation')" :value="settings.color.saturation" :disabled="colorDisabled" @input="previewColor('saturation', $event)" />
        <RgbRange :label="t('rgb.effectSpeed')" :value="settings.speed" :disabled="disabled" @input="preview('speed', $event)" />
      </FieldGroup>
    </CardContent>
    <CardFooter v-if="!loading && settings" class="mt-auto flex-col items-stretch gap-2">
      <Button type="button" class="h-auto min-h-8 py-1.5 whitespace-normal" :disabled="disabled" @click="save">
        <Spinner v-if="saving" data-icon="inline-start" aria-hidden="true" />
        <Save v-else data-icon="inline-start" aria-hidden="true" />
        {{ t('rgb.saveToKeyboard') }}
      </Button>
      <p class="text-xs text-pretty text-muted-foreground">
        {{ settings.effect === 0 ? t('rgb.adjustEffectHint') : t('rgb.saveEffectHint') }}
      </p>
    </CardFooter>
    <CardFooter v-else-if="!loading && status === 'connected'" class="mt-auto">
      <Button variant="outline" type="button" class="h-auto min-h-8 w-full py-1.5 whitespace-normal" @click="read">
        {{ t('rgb.readFromKeyboard') }}
      </Button>
    </CardFooter>
  </Card>
</template>
