<script setup lang="ts">
import { Info, RotateCcw } from '@lucide/vue'
import KbKeyboard from '~/components/kb/KbKeyboard.vue'
import { Alert, AlertDescription } from '~/components/ui/alert'
import { Badge } from '~/components/ui/badge'
import { Button } from '~/components/ui/button'
import { Card, CardContent, CardFooter, CardHeader } from '~/components/ui/card'
import { Field, FieldGroup, FieldLabel } from '~/components/ui/field'
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from '~/components/ui/select'
import { Switch } from '~/components/ui/switch'
import { basicKeycode } from '~/lib/keycodes'
import { layoutEncoderIndices } from '~/lib/keyboards'
import { parseLayerStateEvent } from '~/lib/protocol/layerMeta'

type Highlight = 'primary' | 'secondary' | 'muted'

// USB HID keyboard usages shared by QMK basic keycodes and DOM physical key positions.
const keyboardUsages: Record<string, number> = {
  Enter: 0x28, Escape: 0x29, Backspace: 0x2a, Tab: 0x2b, Space: 0x2c,
  Minus: 0x2d, Equal: 0x2e, BracketLeft: 0x2f, BracketRight: 0x30, Backslash: 0x31,
  IntlHash: 0x32, Semicolon: 0x33, Quote: 0x34, Backquote: 0x35, Comma: 0x36, Period: 0x37, Slash: 0x38, CapsLock: 0x39,
  PrintScreen: 0x46, ScrollLock: 0x47, Pause: 0x48, Insert: 0x49, Home: 0x4a, PageUp: 0x4b,
  Delete: 0x4c, End: 0x4d, PageDown: 0x4e, ArrowRight: 0x4f, ArrowLeft: 0x50, ArrowDown: 0x51, ArrowUp: 0x52,
  NumLock: 0x53, NumpadDivide: 0x54, NumpadMultiply: 0x55, NumpadSubtract: 0x56, NumpadAdd: 0x57, NumpadEnter: 0x58,
  NumpadDecimal: 0x63, IntlBackslash: 0x64, ContextMenu: 0x65, NumpadEqual: 0x67, NumpadComma: 0x85,
  IntlRo: 0x87, KanaMode: 0x88, IntlYen: 0x89, Convert: 0x8a, NonConvert: 0x8b,
  Lang1: 0x90, Lang2: 0x91, Lang3: 0x92, Lang4: 0x93, Lang5: 0x94,
  AudioVolumeMute: 0xa8, AudioVolumeUp: 0xa9, AudioVolumeDown: 0xaa,
  MediaTrackNext: 0xab, MediaTrackPrevious: 0xac, MediaStop: 0xad, MediaPlayPause: 0xae,
  ControlLeft: 0xe0, ShiftLeft: 0xe1, AltLeft: 0xe2, MetaLeft: 0xe3,
  ControlRight: 0xe4, ShiftRight: 0xe5, AltRight: 0xe6, MetaRight: 0xe7,
}
for (let i = 0; i < 26; i++) keyboardUsages[`Key${String.fromCharCode(65 + i)}`] = 4 + i
for (let i = 0; i < 10; i++) {
  keyboardUsages[`Digit${(i + 1) % 10}`] = 0x1e + i
  keyboardUsages[`Numpad${(i + 1) % 10}`] = 0x59 + i
}
for (let i = 0; i < 12; i++) {
  keyboardUsages[`F${i + 1}`] = 0x3a + i
  keyboardUsages[`F${i + 13}`] = 0x68 + i
}

const { session, status, layout, simulator } = useKeyboard()
const { layers, layerNames, loadLayer } = useKeymap()
const { notify } = useNotify()
const { t } = useI18n()
const { register } = useCommands()
const layer = ref(0)
const visible = ref(false)
const simulatedUnlock = ref(false)
const matrixError = ref(false)
const matrixPressed = shallowRef(new Set<string>())
// VIA reports a locked and an idle matrix the same way. After the first physical press arrives, stay
// on matrix input: browser key events would also light every key sharing a keycode, from any keyboard.
const matrixSeen = ref(false)
const browserHeld = shallowRef(new Set<number>())
const covered = shallowRef(new Set<string>())

function reset() {
  covered.value = new Set()
}

register(() => [{
  id: 'test.reset',
  group: 'actions',
  label: t('test.resetCommand'),
  disabled: !layout.value,
  run: reset,
}])
const map = computed(() => layers.value.get(layer.value))
const keycodes = computed(() => map.value?.keys ?? new Map<string, number>())
const browserPressed = computed(() => {
  const result = new Set<string>()
  for (const [id, code] of keycodes.value) {
    const usage = basicKeycode(code)
    if (usage !== undefined && browserHeld.value.has(usage)) result.add(id)
  }
  return result
})
// The simulator knows its lock state; hardware only proves "unlocked" while a key is down.
const matrixActive = computed(() => !matrixError.value && Boolean(
  simulator.value ? simulatedUnlock.value : matrixPressed.value.size,
))
// Highlight source: hardware stays on matrix input after its first physical press.
const matrixInput = computed(() => matrixActive.value || (!matrixError.value && !simulator.value && matrixSeen.value))
const pressed = computed(() => matrixInput.value ? matrixPressed.value : browserPressed.value)
const matrixStatus = computed(() => {
  if (!session.value?.info.matrix || matrixError.value || status.value !== 'connected') return t('test.matrixUnavailable')
  if (matrixActive.value) return t('test.matrixActive')
  if (simulator.value) return t('test.matrixLocked')
  return t('test.matrixIdle')
})
const highlights = computed(() => {
  const active = new Map<string, Highlight>()
  for (const [id, code] of keycodes.value) {
    if (pressed.value.has(id)) active.set(id, 'primary')
    else if (covered.value.has(id)) active.set(id, 'secondary')
    else if (!matrixInput.value && code >= 0x5220 && code < 0x5240) active.set(id, 'muted') // QMK MO(layer)
  }
  // Matrix input is useful even before the selected layer's legend read finishes.
  for (const id of pressed.value) active.set(id, 'primary')
  return active
})
const canSimulate = computed(() => Boolean(simulator.value && simulatedUnlock.value && status.value === 'connected'))
const disabled = computed(() => {
  const ids = new Set<string>()
  if (!canSimulate.value) for (const { row, col } of layout.value?.keys ?? []) ids.add(`${row},${col}`)
  for (const index of layoutEncoderIndices(layout.value)) {
    ids.add(`enc:${index}:ccw`)
    ids.add(`enc:${index}:cw`)
  }
  return ids
})

watch(pressed, (keys) => {
  if ([...keys].some(id => !covered.value.has(id))) covered.value = new Set([...covered.value, ...keys])
})
watch(simulator, next => { simulatedUnlock.value = next?.secureUnlocked ?? false }, { immediate: true })
watch(session, () => {
  layer.value = 0
  covered.value = new Set()
}, { flush: 'sync' })
watch([session, status, layer], ([current, connection, index], _, onCleanup) => {
  browserHeld.value = new Set()
  if (!current || connection !== 'connected') return
  let cancelled = false
  onCleanup(() => { cancelled = true })
  void loadLayer(index).catch(error => {
    if (!cancelled) notify.error(t('test.readKeymapError', { error: error instanceof Error ? error.message : String(error) }))
  })
}, { immediate: true })

watch([visible, session, status], ([shown, current, connection], _, onCleanup) => {
  matrixPressed.value = new Set()
  matrixSeen.value = false
  matrixError.value = false
  const matrix = current?.info.matrix
  if (!shown || !current || !matrix || connection !== 'connected') return
  let active = true
  let timer: ReturnType<typeof setTimeout> | undefined
  onCleanup(() => { active = false; clearTimeout(timer) })
  async function poll() {
    if (!active || !current || !matrix) return
    const start = performance.now()
    try {
      const state = await current.via.getMatrixState(matrix.rows, matrix.cols)
      if (!active) return
      const next = new Set<string>()
      for (const { row, col } of layout.value?.keys ?? []) {
        if (state[row]?.[col]) next.add(`${row},${col}`)
      }
      if (next.size !== matrixPressed.value.size || [...next].some(id => !matrixPressed.value.has(id))) matrixPressed.value = next
      if (next.size) matrixSeen.value = true
      timer = setTimeout(() => { void poll() }, Math.max(0, 1000 / 30 - (performance.now() - start)))
    } catch (error) {
      if (!active) return
      matrixPressed.value = new Set()
      matrixError.value = true
      notify.error(t('test.readMatrixError', { error: error instanceof Error ? error.message : String(error) }))
    }
  }
  void poll()
}, { immediate: true })

// Follow the keyboard's highest active layer (Layer Metadata v4 events), e.g. while MO is held.
watch([visible, session, status], ([shown, current, connection], _, onCleanup) => {
  if (!shown || !current?.layerMeta || connection !== 'connected') return
  const stop = current.transport.onUnsolicited((data) => {
    const event = parseLayerStateEvent(data)
    if (event && event.highestLayer < layerNames.value.length) layer.value = event.highestLayer
  })
  onCleanup(stop)
  // Firmware sends a snapshot only when events turn on, so re-arm them to learn the current layer.
  // They stay on afterwards: bastard-agent may share the subscription (it gets the snapshot too).
  const { layerMeta } = current
  void layerMeta.setEvents(false).then(() => layerMeta.setEvents(true)).catch(() => {})
}, { immediate: true })

function browserUsage(event: KeyboardEvent) {
  return keyboardUsages[event.code] ?? keyboardUsages[event.key] ??
    (/^[a-z]$/i.test(event.key) ? keyboardUsages[`Key${event.key.toUpperCase()}`] :
      /^\d$/.test(event.key) ? keyboardUsages[`Digit${event.key}`] :
      event.key === ' ' ? keyboardUsages.Space : undefined)
}

function keydown(event: KeyboardEvent) {
  if (!visible.value || event.repeat || event.isComposing || event.defaultPrevented) return
  const node = event.target
  if (node instanceof HTMLElement && node.closest('input, select, textarea, [role="switch"], [role="combobox"], [role="listbox"], [role="dialog"], [contenteditable]:not([contenteditable="false"])')) return
  const usage = browserUsage(event)
  if (usage === undefined || browserHeld.value.has(usage)) return
  browserHeld.value = new Set([...browserHeld.value, usage])
}

function keyup(event: KeyboardEvent) {
  const usage = browserUsage(event)
  if (usage === undefined || !browserHeld.value.has(usage)) return
  const next = new Set(browserHeld.value)
  next.delete(usage)
  browserHeld.value = next
}

const pulses = new Map<string, () => void>()
function release() {
  browserHeld.value = new Set()
  for (const stop of pulses.values()) stop()
}

function visibility() {
  visible.value = !document.hidden
  if (!visible.value) release()
}

function toggleUnlock(unlocked: boolean) {
  const device = simulator.value
  if (!device) return
  release()
  device.setSecureUnlocked(unlocked)
  simulatedUnlock.value = unlocked
  matrixPressed.value = new Set()
}

function simulate(id: string) {
  const device = simulator.value
  const key = layout.value?.keys.find(({ row, col }) => id === `${row},${col}`)
  if (!device || !key || !canSimulate.value) return
  const { row, col } = key
  const releaseSwitch = () => device.pressKey(row, col, false)
  pulses.get(id)?.()
  device.pressKey(row, col, true)
  const timeout = setTimeout(stop, 180)
  function stop() {
    clearTimeout(timeout)
    releaseSwitch()
    pulses.delete(id)
  }
  pulses.set(id, stop)
}

onMounted(() => {
  visibility()
  document.addEventListener('visibilitychange', visibility)
  window.addEventListener('keydown', keydown)
  window.addEventListener('keyup', keyup)
  window.addEventListener('blur', release)
})
onBeforeUnmount(() => {
  document.removeEventListener('visibilitychange', visibility)
  window.removeEventListener('keydown', keydown)
  window.removeEventListener('keyup', keyup)
  window.removeEventListener('blur', release)
  release()
})
</script>

<template>
  <div v-if="layout" class="flex min-w-0 flex-col gap-4">
    <header class="flex flex-wrap items-center justify-between gap-2">
      <h1 class="text-balance text-2xl font-semibold">{{ t('test.title') }}</h1>
      <Badge :variant="matrixActive ? 'default' : 'secondary'">{{ matrixStatus }}</Badge>
    </header>
    <Card class="min-w-0 bg-background">
      <CardHeader>
        <FieldGroup class="flex-row flex-wrap items-center gap-x-4 gap-y-2">
          <Field orientation="horizontal" class="w-auto gap-2" :data-disabled="layerNames.length < 2">
            <FieldLabel id="test-layer-label" for="test-layer">{{ t('test.layer') }}</FieldLabel>
            <Select :model-value="layer" :disabled="layerNames.length < 2" @update:model-value="typeof $event === 'number' && (layer = $event)">
              <SelectTrigger id="test-layer" aria-labelledby="test-layer-label" size="sm" class="min-w-28 max-w-52">
                <SelectValue>
                  <template v-if="layerNames[layer]"><span class="font-mono">{{ layer }}</span> {{ layerNames[layer] }}</template>
                  <template v-else>{{ t('keymap.layerNumber', { index: layer }) }}</template>
                </SelectValue>
              </SelectTrigger>
              <SelectContent position="popper">
                <SelectGroup>
                  <SelectItem v-for="(name, index) in layerNames" :key="index" :value="index">
                    <template v-if="name"><span class="font-mono">{{ index }}</span> {{ name }}</template>
                    <template v-else>{{ t('keymap.layerNumber', { index }) }}</template>
                  </SelectItem>
                </SelectGroup>
              </SelectContent>
            </Select>
          </Field>
          <Field v-if="simulator" orientation="horizontal" class="w-auto gap-2">
            <Switch id="test-unlock" size="sm" :model-value="simulatedUnlock" @update:model-value="toggleUnlock" />
            <FieldLabel for="test-unlock">{{ t('test.simulateUnlock') }}</FieldLabel>
          </Field>
        </FieldGroup>
      </CardHeader>
      <CardContent class="overflow-x-auto">
        <KbKeyboard
          class="test-board mx-auto min-w-[30rem]" flash-pressed :layout="layout" :keycodes="keycodes" :layer-names="layerNames"
          :encoder-codes="map?.encoders" :active-layer="layer" :highlights="highlights" :disabled="disabled" @select="simulate"
        />
      </CardContent>
      <CardFooter class="flex-wrap justify-between gap-3 text-sm">
        <span v-if="canSimulate" class="text-pretty text-muted-foreground">{{ t('test.simulatePressHint') }}</span>
        <div class="ms-auto flex flex-wrap items-center gap-3">
          <i18n-t keypath="test.switchesTested" scope="global" tag="p" class="tabular-nums">
            <template #count><span class="font-mono">{{ covered.size }}</span></template>
            <template #total><span class="font-mono">{{ layout.keys.length }}</span></template>
          </i18n-t>
          <Button type="button" variant="outline" size="sm" @click="reset">
            <RotateCcw data-icon="inline-start" aria-hidden="true" />
            {{ t('test.reset') }}
          </Button>
        </div>
      </CardFooter>
    </Card>
    <Alert role="note">
      <Info aria-hidden="true" />
      <AlertDescription class="flex flex-col gap-1 text-pretty">
        <div>{{ matrixInput ? t('test.viaHint') : t('test.browserHint') }}</div>
        <div>{{ t('test.unlockHint') }}</div>
      </AlertDescription>
    </Alert>
  </div>
</template>

<style scoped>
.test-board :deep(.kb-cap:disabled:not([data-highlight='muted'])) { opacity: 1; }
.test-board :deep(.kb-cap[data-highlight='primary']) {
  background: var(--primary);
  color: var(--primary-foreground);
}
.test-board :deep(.kb-cap[data-highlight='secondary']) {
  background: color-mix(in oklab, var(--primary) 15%, var(--keycap-face));
  border-color: color-mix(in oklab, var(--primary) 44%, var(--keycap-border));
}
</style>
