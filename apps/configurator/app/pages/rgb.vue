<script setup lang="ts">
import { Info } from '@lucide/vue'
import KbKeyboard from '~/components/kb/KbKeyboard.vue'
import KbLayerList from '~/components/kb/KbLayerList.vue'
import RgbGlobal from '~/components/rgb/RgbGlobal.vue'
import RgbRange from '~/components/rgb/RgbRange.vue'
import { Alert, AlertDescription, AlertTitle } from '~/components/ui/alert'
import { Button } from '~/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '~/components/ui/card'
import { FieldGroup } from '~/components/ui/field'
import { Progress } from '~/components/ui/progress'
import { Spinner } from '~/components/ui/spinner'
import { ledIndexAt } from '~/data/lighting/profiles'
import { layoutEncoderIndices } from '~/lib/keyboards'
import type { ArgosLed } from '~/lib/protocol/argos'

type Color = Pick<ArgosLed, 'r' | 'g' | 'b'>
const modes = ['color', 'passthrough', 'off'] as const
type Mode = typeof modes[number]

const { layout, session, status } = useKeyboard()
const { layers, layerNames, loadLayer } = useKeymap()
const { confirm } = useConfirm()
const { notify } = useNotify()
const { t } = useI18n()
const { register } = useCommands()
const layer = ref(0)
const selected = ref<string | null>(null)
const leds = shallowRef(new Map<number, ArgosLed>())
const reading = ref(false)
const working = ref(false)
const progress = ref<number>()
const errorState = shallowRef<{ key: string; params: Record<string, string | number> }>()
const problem = computed(() => errorState.value ? t(errorState.value.key, errorState.value.params) : '')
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
  if (!led.custom) return t('rgb.keyGlobal')
  if (!led.on) return t('rgb.keyOff')
  return led.passthrough ? t('rgb.keyPassthrough') : t('rgb.keyColor', { color: hexColor(led) })
})

register(() => layerNames.value.map((name, index) => ({
  id: `rgb.layer.${index}`,
  group: 'layers',
  label: t('rgb.selectLayerCommand', { index, name }),
  disabled: working.value || !layout.value || !hasRgb.value,
  run: () => { layer.value = index },
})))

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
    if (!cancelled) notify.error(t('rgb.errors.readKeymap', { error: error instanceof Error ? error.message : String(error) }))
  })
}, { immediate: true })

const refresh = ref(0)
watch([session, status, layer, refresh], async ([current, connection, targetLayer], _, onCleanup) => {
  leds.value = new Map()
  reading.value = false
  errorState.value = undefined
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
    if (!cancelled) report('rgb.errors.readLayer', error)
  } finally {
    if (!cancelled) reading.value = false
  }
}, { immediate: true })

function report(key: string, error: unknown, params?: Record<string, number>) {
  errorState.value = { key, params: { ...params, error: error instanceof Error ? error.message : String(error) } }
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
  errorState.value = undefined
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
      if (active) report(mode === 'inspect' ? 'rgb.errors.inspectKey' : 'rgb.errors.updateKey', error)
    }
  })
}

async function editLayer(mode: Mode) {
  const argos = session.value?.argos
  const targetLayer = layer.value
  const count = ledCount.value
  if (!argos || toolsDisabled.value) return
  const led = override(mode)
  working.value = true
  const accepted = await confirm({
    title: t(`rgb.layerActions.${mode}`),
    message: t('rgb.replaceLayer', {
      count,
      layer: targetLayer,
      name: layerNames.value[targetLayer] ?? t('keymap.layerNumber', { index: targetLayer }),
    }, count),
    confirmLabel: t('rgb.applyToLayer'),
    danger: true,
    skipKey: `rgb.${mode}`,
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
      notify.success(t('rgb.layerUpdated', { count, layer: targetLayer }, count))
    } catch (error) {
      if (active) report('rgb.errors.updateLayer', error, { completed, count })
    } finally {
      triggerRef(leds)
      progress.value = undefined
    }
  })
}
</script>

<template>
  <Alert v-if="session && !hasRgb" role="status">
    <Info aria-hidden="true" />
    <AlertTitle><h1>{{ t('rgb.noLighting') }}</h1></AlertTitle>
  </Alert>
  <div v-else-if="session" class="@container flex min-w-0 flex-col gap-4">
    <header class="flex flex-col gap-1">
      <h1 class="text-balance text-2xl font-semibold">{{ t('rgb.title') }}</h1>
      <p class="text-sm text-pretty text-muted-foreground">{{ t('rgb.description') }}</p>
    </header>
    <Card v-if="layout" class="min-w-0 gap-3 bg-background">
      <CardHeader class="min-w-0">
        <KbLayerList v-model="layer" :names="layerNames" :disabled="working" />
      </CardHeader>
      <CardContent class="overflow-x-auto">
        <div class="mx-auto min-w-[30rem] max-w-3xl">
          <KbKeyboard
            :layout="layout" :keycodes="keycodes" :layer-names="layerNames" :encoder-codes="encoderCodes" :active-layer="layer"
            :selected="selected" :disabled="disabledSlots" :key-colors="keyColors" @select="!working && (selected = $event)"
          />
        </div>
      </CardContent>
    </Card>
    <div class="grid items-start gap-4 @min-[30rem]:grid-cols-2 @min-[56rem]:grid-cols-4">
      <RgbGlobal />
      <Card class="min-w-0">
        <CardHeader>
          <CardTitle class="text-balance"><h2>{{ t('rgb.colorPicker') }}</h2></CardTitle>
        </CardHeader>
        <CardContent>
          <FieldGroup class="gap-4">
            <RgbRange :label="t('rgb.hue')" hue :value="hue" :disabled="working" @input="setColor('hue', $event)" />
            <RgbRange :label="t('rgb.saturation')" :value="saturation" :disabled="working" @input="setColor('saturation', $event)" />
            <div class="flex items-center gap-3">
              <span class="size-10 rounded-md border border-border" :style="{ backgroundColor: swatch }" aria-hidden="true" />
              <output :aria-label="t('rgb.hexValue')" class="font-mono text-sm">{{ swatch }}</output>
            </div>
          </FieldGroup>
        </CardContent>
      </Card>
      <Card class="min-w-0">
        <CardHeader>
          <CardTitle class="text-balance"><h2>{{ t('rgb.keyTools') }}</h2></CardTitle>
        </CardHeader>
        <CardContent class="flex flex-col gap-3">
          <div class="grid gap-2">
            <template v-for="mode in modes" :key="mode">
              <Button variant="outline" type="button" class="h-auto min-h-8 justify-start py-1.5 whitespace-normal text-start" :disabled="keyDisabled" @click="editKey(mode)">
                {{ t(`rgb.keyActions.${mode}`) }}
              </Button>
              <Button v-if="mode === 'color'" variant="outline" type="button" class="h-auto min-h-8 justify-start py-1.5 whitespace-normal text-start" :disabled="keyDisabled" @click="editKey('inspect')">
                {{ t('rgb.inspectKeyColor') }}
              </Button>
            </template>
          </div>
          <p v-if="inspectedMode" class="text-sm text-pretty" role="status">{{ inspectedMode }}</p>
          <p v-else-if="!available" class="text-sm text-pretty text-muted-foreground">{{ t('rgb.requiresArgos') }}</p>
          <p v-else-if="!supportedLayer" class="text-sm text-pretty text-muted-foreground">{{ t('rgb.supportedLayers', { last: rgbLayerCount - 1 }) }}</p>
          <p v-else-if="reading" class="flex items-center gap-2 text-sm text-muted-foreground" role="status">
            <Spinner aria-hidden="true" /> {{ t('rgb.readingLayer') }}
          </p>
          <p v-else-if="selected === null" class="text-sm text-pretty text-muted-foreground">{{ t('rgb.selectKey') }}</p>
          <p v-else-if="selectedIndex === undefined" class="text-sm text-pretty text-muted-foreground">{{ t('rgb.noAddressableLed') }}</p>
        </CardContent>
      </Card>
      <Card class="min-w-0">
        <CardHeader>
          <CardTitle class="text-balance"><h2>{{ t('rgb.layerTools') }}</h2></CardTitle>
        </CardHeader>
        <CardContent class="flex flex-col gap-3">
          <div class="grid gap-2">
            <Button
              v-for="mode in modes" :key="mode" variant="outline" type="button"
              class="h-auto min-h-8 justify-start py-1.5 whitespace-normal text-start"
              :disabled="toolsDisabled" @click="editLayer(mode)"
            >{{ t(`rgb.layerActions.${mode}`) }}</Button>
          </div>
          <div v-if="progress !== undefined" class="flex flex-col gap-2">
            <i18n-t keypath="rgb.progress" scope="global" tag="p" class="text-sm tabular-nums" aria-live="polite">
              <template #completed><span class="font-mono">{{ progress }}</span></template>
              <template #count><span class="font-mono">{{ ledCount }}</span></template>
            </i18n-t>
            <Progress :model-value="100 * progress / ledCount" :aria-label="t('rgb.progressLabel')" />
          </div>
        </CardContent>
      </Card>
    </div>
    <Alert v-if="problem" variant="destructive">
      <AlertDescription class="flex flex-wrap items-center justify-between gap-2">
        <span class="min-w-0 wrap-break-word">{{ problem }}</span>
        <Button v-if="available && status === 'connected'" variant="outline" size="sm" type="button" :disabled="working || reading" @click="refresh++">
          {{ t('rgb.readLayer') }}
        </Button>
      </AlertDescription>
    </Alert>
  </div>
</template>
