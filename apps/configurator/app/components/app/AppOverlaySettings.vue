<script setup lang="ts">
import { TriangleAlertIcon } from '@lucide/vue'
import { Alert, AlertDescription } from '~/components/ui/alert'
import { Button } from '~/components/ui/button'
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '~/components/ui/card'
import { Checkbox } from '~/components/ui/checkbox'
import { Field, FieldDescription, FieldGroup, FieldLabel, FieldLegend, FieldSet } from '~/components/ui/field'
import { Input } from '~/components/ui/input'
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from '~/components/ui/select'
import { Skeleton } from '~/components/ui/skeleton'
import { Spinner } from '~/components/ui/spinner'
import { Switch } from '~/components/ui/switch'
import { HUD_MAX_DELAY, hudPositions, type HudSettings } from '~/composables/useHelper'
import { HUD_LAYER_COUNT } from '~/lib/hudLayout'

const props = defineProps<{ layerNames: readonly string[] }>()
const { t } = useI18n()
const { hud, hudError, hudLayoutError, putHudSettings, formatError } = useHelper()
const { notify } = useNotify()
const settings = computed(() => hud.value?.settings)
const enabled = ref<boolean>()
const position = ref<HudSettings['position']>()
const delay = ref<string | number>()
const excluded = ref<number[]>()
const saving = ref(false)
const saveError = ref('')
const delayMs = computed(() => delay.value === '' ? NaN : Number(delay.value ?? settings.value?.delayMs))
const validDelay = computed(() => Number.isInteger(delayMs.value) && delayMs.value >= 0 && delayMs.value <= HUD_MAX_DELAY)
const exclusions = computed(() => excluded.value ?? settings.value?.excludedLayers ?? [])
const layerIndices = computed(() => Array.from(new Set([
  ...Array.from({ length: Math.min(props.layerNames.length || HUD_LAYER_COUNT, HUD_LAYER_COUNT) }, (_, index) => index),
  ...exclusions.value,
])).sort((a, b) => a - b))
const changes = computed((): Partial<HudSettings> => {
  const current = settings.value
  if (!current) return {}
  const patch: Partial<HudSettings> = {}
  if (enabled.value !== undefined && enabled.value !== current.enabled) patch.enabled = enabled.value
  if (position.value !== undefined && position.value !== current.position) patch.position = position.value
  if (validDelay.value && delayMs.value !== current.delayMs) patch.delayMs = delayMs.value
  if (excluded.value && (excluded.value.length !== current.excludedLayers.length || excluded.value.some(index => !current.excludedLayers.includes(index)))) {
    patch.excludedLayers = excluded.value
  }
  return patch
})

function setPosition(value: unknown) {
  position.value = hudPositions.find(option => option === value)
}

function setExcluded(index: number, checked: boolean | 'indeterminate') {
  if (checked === 'indeterminate') return
  excluded.value = checked ? [...new Set([...exclusions.value, index])].sort((a, b) => a - b) : exclusions.value.filter(layer => layer !== index)
}

async function save() {
  const patch = changes.value
  if (!settings.value || !validDelay.value || saving.value || !Object.keys(patch).length) return
  saving.value = true
  saveError.value = ''
  try {
    await putHudSettings(patch)
    enabled.value = position.value = delay.value = excluded.value = undefined
    notify.success(t('apps.overlay.saved'))
  } catch (error) {
    saveError.value = formatError(error)
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <Card id="overlay">
    <CardHeader>
      <CardTitle><h2 class="text-balance">{{ t('apps.overlay.title') }}</h2></CardTitle>
      <CardDescription class="text-pretty">{{ t('apps.overlay.description') }}</CardDescription>
    </CardHeader>
    <CardContent v-if="!settings" aria-live="polite">
      <Alert v-if="hudError" variant="destructive">
        <TriangleAlertIcon aria-hidden="true" />
        <AlertDescription>{{ t('apps.overlay.loadError', { detail: hudError }) }}</AlertDescription>
      </Alert>
      <p v-else-if="hud === null" class="text-sm text-muted-foreground">{{ t('apps.overlay.update') }}</p>
      <Skeleton v-else class="h-20 w-full" :aria-label="t('apps.overlay.loading')" />
    </CardContent>
    <form v-else class="flex flex-col gap-4" @submit.prevent="save">
      <CardContent class="flex flex-col gap-4">
        <FieldGroup class="gap-4">
          <Field orientation="horizontal">
            <Switch id="overlay-enabled" :model-value="enabled ?? settings.enabled" :disabled="saving" @update:model-value="enabled = $event" />
            <FieldLabel for="overlay-enabled">{{ t('apps.overlay.enabled') }}</FieldLabel>
          </Field>
          <FieldGroup class="gap-4 sm:grid sm:grid-cols-2">
            <Field>
              <FieldLabel for="overlay-position">{{ t('apps.overlay.position') }}</FieldLabel>
              <Select :model-value="position ?? settings.position" :disabled="saving" @update:model-value="setPosition">
                <SelectTrigger id="overlay-position" class="w-full">
                  <SelectValue>{{ t(`apps.overlay.positions.${position ?? settings.position}`) }}</SelectValue>
                </SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    <SelectItem v-for="option in hudPositions" :key="option" :value="option">{{ t(`apps.overlay.positions.${option}`) }}</SelectItem>
                  </SelectGroup>
                </SelectContent>
              </Select>
            </Field>
            <Field :data-invalid="!validDelay || undefined">
              <FieldLabel for="overlay-delay">{{ t('apps.overlay.delay') }}</FieldLabel>
              <Input
                id="overlay-delay" class="font-mono" type="number" min="0" :max="HUD_MAX_DELAY" step="1" required
                aria-describedby="overlay-delay-hint" :aria-invalid="!validDelay || undefined"
                :model-value="delay ?? settings.delayMs" :disabled="saving" @update:model-value="delay = $event"
              />
              <FieldDescription id="overlay-delay-hint">{{ t('apps.overlay.delayHint', { max: HUD_MAX_DELAY }) }}</FieldDescription>
            </Field>
          </FieldGroup>
          <FieldSet class="gap-2">
            <FieldLegend variant="label">{{ t('apps.overlay.excludedLayers') }}</FieldLegend>
            <FieldDescription class="text-pretty">{{ t('apps.overlay.excludedHint') }}</FieldDescription>
            <FieldGroup class="grid max-h-48 grid-cols-2 gap-x-4 gap-y-2 overflow-y-auto px-1 py-1 sm:grid-cols-3 lg:grid-cols-4">
              <Field v-for="index in layerIndices" :key="index" orientation="horizontal" class="items-start gap-2">
                <Checkbox
                  :id="`overlay-layer-${index}`" :model-value="exclusions.includes(index)" :disabled="saving"
                  @update:model-value="setExcluded(index, $event)"
                />
                <FieldLabel :for="`overlay-layer-${index}`" class="min-w-0 wrap-anywhere">
                  {{ layerNames[index] ?? t('keymap.layerNumber', { index }) }}
                </FieldLabel>
              </Field>
            </FieldGroup>
          </FieldSet>
        </FieldGroup>
        <Alert v-if="saveError || hudError || hudLayoutError" variant="destructive" role="alert">
          <TriangleAlertIcon aria-hidden="true" />
          <AlertDescription class="text-pretty">
            <p v-if="saveError">{{ t('apps.overlay.saveError', { detail: saveError }) }}</p>
            <p v-if="hudError">{{ t('apps.overlay.loadError', { detail: hudError }) }}</p>
            <p v-if="hudLayoutError">{{ t('apps.overlay.layoutError', { detail: hudLayoutError }) }}</p>
          </AlertDescription>
        </Alert>
      </CardContent>
      <CardFooter>
        <Button type="submit" :disabled="saving || !validDelay || !Object.keys(changes).length">
          <Spinner v-if="saving" data-icon="inline-start" aria-hidden="true" />
          {{ t(saving ? 'apps.saving' : 'apps.overlay.save') }}
        </Button>
      </CardFooter>
    </form>
  </Card>
</template>
