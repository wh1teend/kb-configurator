<script setup lang="ts">
import KbPicker from '~/components/kb/KbPicker.vue'
import SettingsRange from '~/components/settings/SettingsRange.vue'
import { Alert, AlertDescription } from '~/components/ui/alert'
import { Button } from '~/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '~/components/ui/card'
import { Field, FieldError, FieldGroup, FieldLabel, FieldLegend, FieldSet } from '~/components/ui/field'
import { Input } from '~/components/ui/input'
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from '~/components/ui/select'
import { Skeleton } from '~/components/ui/skeleton'
import { Switch } from '~/components/ui/switch'
import { keyLegend } from '~/lib/legends'
import type { PointerClient, PointerCustomKeys, PointerDeviceInfo, PointerModeInfo } from '~/lib/protocol/pointer'

const props = defineProps<{ blocked?: boolean; modesId?: string }>()
const { session, status, layout } = useKeyboard()
const { layerNames, setAutoMouseEnabled } = useKeymap()
const { language } = useKeyboardLanguage()
const { notify } = useNotify()
const { t } = useI18n()
const heading = computed(() => {
  const device = layout.value?.pointers[0]
  return device && device.kind !== 'trackball' ? t('settings.pointer.trackpad') : t('settings.pointer.trackball')
})
const blocked = computed(() => props.blocked || status.value !== 'connected')
const { change, changeDpi, flushWrites, pending } = useSettingWrites(blocked)

// Position in this list is the firmware's mode ID.
const modes = [
  'normal', 'precision', 'dragscroll', 'cursor', 'brightness', 'zoom', 'volume', 'tabSwitch', 'history',
  'custom', 'custom', 'custom', 'custom', 'custom',
] as const
const directions = ['left', 'right', 'up', 'down'] as const
const autoOptions = [
  { key: 'autoMouseLayerEnabled', write: (p: PointerClient, checked: boolean) => p.setAutoMouseLayerEnabled(checked) },
  { key: 'autoPrecisionEnabled', write: (p: PointerClient, checked: boolean) => p.setAutoPrecisionOnMouseLayerEnabled(checked) },
] as const
const axes = [{ field: 'invertX', index: 0 }, { field: 'invertY', index: 1 }] as const

const device = ref<(PointerDeviceInfo & { timeout: number }) | null>(null)
const timeoutInput = ref<string | number>('')
const timeoutInvalid = ref(false)
watch(() => device.value?.timeout, value => {
  timeoutInput.value = value ?? ''
  timeoutInvalid.value = false
})
// The layer list notes the auto mouse layer only while it is on; this covers loads, edits and failed writes.
watch(() => device.value?.autoMouseLayerEnabled, enabled => { if (enabled !== undefined) setAutoMouseEnabled(enabled) })
const modeSettings = ref<PointerModeInfo[]>([])
const modeIndex = ref(0)
const mode = computed(() => modeSettings.value[modeIndex.value])
const direction = ref<keyof PointerCustomKeys | null>(null)
const pickerId = useId()
const controlId = useId()
const modeHeadingId = computed(() => props.modesId ?? `${controlId}-modes`)
const pointerError = ref('')
let revision = 0

const modeNames = computed(() => modes.map((key, index) => t(`settings.pointer.modes.${key}.label`, { number: index - 8 })))
const normalDpi = computed(() => modeSettings.value[0]?.dpi)
const customLegends = computed(() => {
  const keys = mode.value?.customKeys
  return keys && {
    left: keyLegend(keys.left, language.value, layerNames.value, undefined, t),
    right: keyLegend(keys.right, language.value, layerNames.value, undefined, t),
    up: keyLegend(keys.up, language.value, layerNames.value, undefined, t),
    down: keyLegend(keys.down, language.value, layerNames.value, undefined, t),
  }
})

async function load() {
  const pointer = session.value?.pointer
  const request = ++revision
  device.value = null
  modeSettings.value = []
  direction.value = null
  pointerError.value = ''
  if (!pointer || status.value !== 'connected') return
  try {
    const values = { ...await pointer.getDeviceInfo(), timeout: await pointer.getAutoMouseTime() }
    const details: PointerModeInfo[] = []
    for (let i = 0; i < modes.length; i++) {
      if (revision !== request) return
      details.push(await pointer.getModeInfo(i))
    }
    if (revision === request) {
      device.value = values
      modeSettings.value = details
    }
  } catch (error) {
    if (revision === request) {
      pointerError.value = error instanceof Error ? error.message : String(error)
      notify.error(t('settings.pointer.readError', { error: pointerError.value }))
    }
  }
}

watch([session, status], () => {
  modeIndex.value = 0
  void load()
}, { immediate: true })
watch(modeIndex, () => { direction.value = null })
onBeforeUnmount(() => { revision++; void flushWrites() })
defineExpose({ normalDpi, modeNames, load, flushWrites })

function changeAutoOption(option: typeof autoOptions[number], checked: boolean) {
  const pointer = session.value?.pointer
  const values = device.value
  if (pointer && values) change(option.key, values, option.key, checked, () => option.write(pointer, checked))
}

function changeLayer(layer: unknown) {
  if (typeof layer === 'number') changeMode('activateOnLayer', layer, (pointer, index) => pointer.setActivateOnLayer(index, layer))
}

function changeAxis(axis: typeof axes[number], checked: boolean) {
  changeMode(axis.field, checked, (pointer, index) => pointer.setInvert(index, axis.index, checked))
}

function changeMode<K extends keyof PointerModeInfo>(
  field: K, value: PointerModeInfo[K], write: (pointer: PointerClient, index: number) => Promise<void>,
) {
  const index = modeIndex.value
  const current = mode.value
  const pointer = session.value?.pointer
  if (current && pointer) change(`${index}:${field}`, current, field, value, () => write(pointer, index))
}

function changeCustomKey(code: number) {
  const keys = mode.value?.customKeys
  const slot = direction.value
  if (!keys || !slot || keys[slot] === code) return
  const next = { ...keys, [slot]: code }
  changeMode('customKeys', next, (pointer, index) => pointer.setCustomMode(index, next))
}

function changeTimeout(event: Event) {
  const input = event.target as HTMLInputElement
  const pointer = session.value?.pointer
  const values = device.value
  if (!pointer || !values) return
  if (!input.validity.valid) {
    timeoutInvalid.value = true
    timeoutInput.value = values.timeout
    input.value = String(values.timeout)
    return
  }
  const timeout = input.valueAsNumber
  change('timeout', values, 'timeout', timeout, () => pointer.setAutoMouseTime(timeout))
}
</script>

<template>
  <div v-if="session?.pointer" class="@container/pointing flex w-full min-w-0 flex-col gap-4 text-sm">
    <h2 v-if="!modesId" class="text-lg font-semibold text-balance">{{ heading }}</h2>
    <Alert v-if="pointerError" variant="destructive">
      <AlertDescription>{{ t('settings.pointer.readError', { error: pointerError }) }}</AlertDescription>
    </Alert>
    <div class="grid min-w-0 gap-4 @2xl/pointing:grid-cols-[minmax(20rem,1fr)_minmax(0,2fr)]">
      <div class="flex min-w-0 flex-col gap-4">
        <Card role="region" :aria-labelledby="`${controlId}-general`">
          <CardHeader>
            <CardTitle><h2 :id="`${controlId}-general`">{{ t('settings.pointer.general') }}</h2></CardTitle>
            <CardDescription>{{ t('settings.pointer.generalDescription') }}</CardDescription>
          </CardHeader>
          <CardContent v-if="!pointerError">
            <Skeleton v-if="!device" role="status" class="h-24" :aria-label="t('settings.pointer.loading')" />
            <FieldGroup v-else class="gap-3">
              <Field
                v-for="option in autoOptions" :key="option.key" orientation="horizontal" class="justify-between"
                :data-disabled="(blocked || pending.has(option.key)) || undefined"
              >
                <FieldLabel :for="`${controlId}-${option.key}`">{{ t(`settings.pointer.${option.key}`) }}</FieldLabel>
                <Switch
                  :id="`${controlId}-${option.key}`" :model-value="device[option.key]"
                  :disabled="blocked || pending.has(option.key)" @update:model-value="changeAutoOption(option, $event)"
                />
              </Field>
              <Field :data-invalid="timeoutInvalid || undefined" :data-disabled="(blocked || pending.has('timeout')) || undefined">
                <div class="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3">
                  <FieldLabel :for="`${controlId}-timeout`">{{ t('settings.pointer.timeout', { unit: t('settings.milliseconds') }) }}</FieldLabel>
                  <Input
                    :id="`${controlId}-timeout`" v-model="timeoutInput" type="number" min="0" max="65535" step="1" required
                    class="w-20 shrink-0 font-mono tabular-nums" :disabled="blocked || pending.has('timeout')"
                    :aria-invalid="timeoutInvalid || undefined"
                    :aria-describedby="timeoutInvalid ? `${controlId}-timeout-error` : undefined"
                    @input="timeoutInvalid = false" @change="changeTimeout"
                  />
                </div>
                <FieldError v-if="timeoutInvalid" :id="`${controlId}-timeout-error`">{{ t('settings.pointer.timeoutError') }}</FieldError>
              </Field>
            </FieldGroup>
          </CardContent>
        </Card>

        <Card class="flex-1" role="region" :aria-labelledby="modeHeadingId">
          <CardHeader>
            <CardTitle>
              <h2 :id="modeHeadingId" :tabindex="modesId ? -1 : undefined" class="scroll-mt-16 focus-visible:rounded-sm focus-visible:ring-2 focus-visible:ring-ring">
                {{ t('settings.pointer.modesTitle') }}
              </h2>
            </CardTitle>
            <CardDescription>{{ t('settings.pointer.modesDescription') }}</CardDescription>
          </CardHeader>
          <CardContent v-if="!pointerError">
            <Skeleton v-if="!device" class="h-44" />
            <ul v-else class="grid grid-cols-2 gap-1">
              <li v-for="(label, index) in modeNames" :key="index" class="min-w-0">
                <Button
                  type="button" variant="ghost"
                  class="h-full min-h-8 w-full justify-start py-1.5 text-start whitespace-normal wrap-anywhere aria-pressed:border-primary/30 aria-pressed:bg-primary/10 aria-pressed:text-primary"
                  :aria-pressed="index === modeIndex" :aria-controls="`${controlId}-mode-settings`" @click="modeIndex = index"
                >{{ label }}</Button>
              </li>
            </ul>
          </CardContent>
        </Card>
      </div>

      <Card :id="`${controlId}-mode-settings`" role="region" :aria-labelledby="`${controlId}-mode-heading`">
        <CardHeader>
          <CardTitle><h2 :id="`${controlId}-mode-heading`">{{ mode ? modeNames[modeIndex] : t('settings.pointer.modeSettings') }}</h2></CardTitle>
          <CardDescription v-if="mode">{{ t(`settings.pointer.modes.${modes[modeIndex]}.description`) }}</CardDescription>
        </CardHeader>
        <CardContent v-if="!pointerError" class="@container">
          <Skeleton v-if="!device" class="h-44" />
          <template v-else-if="mode">
            <FieldGroup class="gap-4">
              <Field class="gap-2" :data-disabled="(blocked || pending.has(`${modeIndex}:activateOnLayer`)) || undefined">
                <FieldLabel :id="`${controlId}-layer-label`" :for="`${controlId}-layer`">{{ t('settings.pointer.layer') }}</FieldLabel>
                <Select
                  :model-value="mode.activateOnLayer" :disabled="blocked || pending.has(`${modeIndex}:activateOnLayer`)"
                  @update:model-value="changeLayer"
                >
                  <SelectTrigger :id="`${controlId}-layer`" :aria-labelledby="`${controlId}-layer-label`" class="w-full min-w-0">
                    <SelectValue>
                      <template v-if="mode.activateOnLayer === 0">{{ t('settings.none') }}</template>
                      <template v-else-if="layerNames[mode.activateOnLayer] !== undefined">
                        <span class="font-mono">{{ mode.activateOnLayer }}</span> {{ layerNames[mode.activateOnLayer] }}
                      </template>
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    <SelectGroup>
                      <SelectItem :value="0">{{ t('settings.none') }}</SelectItem>
                      <SelectItem v-for="(name, index) in layerNames.slice(1)" :key="index" :value="index + 1">
                        <span class="font-mono">{{ index + 1 }}</span> {{ name }}
                      </SelectItem>
                    </SelectGroup>
                  </SelectContent>
                </Select>
              </Field>
              <SettingsRange
                :label="t('settings.pointer.dpi')" :value="mode.dpi" :min="mode.minDpi" :max="mode.maxDpi" :step="mode.dpiStep"
                :disabled="blocked || !mode.dpiStep || pending.has(`${modeIndex}:dpi`)"
                @change="value => mode && changeDpi(modeIndex, mode, value)"
              />
              <Field
                v-for="axis in axes" :key="axis.field" orientation="horizontal" class="justify-between"
                :data-disabled="(blocked || pending.has(`${modeIndex}:${axis.field}`)) || undefined"
              >
                <FieldLabel :for="`${controlId}-${axis.field}`">{{ t(`settings.pointer.${axis.field}`) }}</FieldLabel>
                <Switch
                  :id="`${controlId}-${axis.field}`" :model-value="mode[axis.field]"
                  :disabled="blocked || pending.has(`${modeIndex}:${axis.field}`)" @update:model-value="changeAxis(axis, $event)"
                />
              </Field>
              <FieldSet v-if="mode.customKeys && customLegends" class="gap-2" :disabled="blocked || pending.has(`${modeIndex}:customKeys`)">
                <FieldLegend variant="label">{{ t('settings.pointer.directionalKeys') }}</FieldLegend>
                <FieldGroup class="grid grid-cols-2 gap-2 @lg:grid-cols-4">
                  <Button
                    v-for="slot in directions" :key="slot" type="button"
                    :variant="direction === slot ? 'default' : 'outline'"
                    class="h-auto min-h-12 min-w-0 flex-col gap-0 px-1 py-1"
                    :aria-expanded="direction === slot" :aria-controls="direction === slot ? pickerId : undefined"
                    :title="customLegends[slot].title"
                    @click="direction = direction === slot ? null : slot"
                  >
                    <span>{{ t(`settings.pointer.directions.${slot}`) }}</span>
                    <span v-if="mode.customKeys[slot]" class="w-full truncate font-mono text-xs font-normal">{{ customLegends[slot].label }}</span>
                    <span v-else class="text-xs font-normal">{{ t('settings.none') }}</span>
                  </Button>
                </FieldGroup>
              </FieldSet>
            </FieldGroup>
          </template>
        </CardContent>
      </Card>
    </div>

    <Card v-if="direction && mode?.customKeys" :id="pickerId" role="region" :aria-labelledby="`${controlId}-key-picker`">
      <CardHeader>
        <CardTitle><h2 :id="`${controlId}-key-picker`">{{ t('settings.pointer.pickerTitle', {
          mode: modeNames[modeIndex], direction: t(`settings.pointer.directions.${direction}`),
        }) }}</h2></CardTitle>
      </CardHeader>
      <CardContent class="min-w-0">
        <KbPicker
          :layer-count="session.info.layerCount" :layer-names="layerNames" :current="mode.customKeys[direction]"
          :disabled="blocked || pending.has(`${modeIndex}:customKeys`)" @pick="changeCustomKey"
        />
      </CardContent>
    </Card>
  </div>
</template>
