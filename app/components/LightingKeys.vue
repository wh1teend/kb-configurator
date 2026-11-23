<script setup lang="ts">
import { ledIndexAt } from '~/data/lighting/profiles'
import type { Layout, LayoutKey } from '~/lib/keyboards'
import type { DecodedKeycode } from '~/lib/keycodes'
import type { ArgosLed } from '~/lib/protocol/argos'

const props = defineProps<{ layout: Layout }>()
const { session, status } = useKeyboard()
const toast = useToast()
const layer = ref(0)
const key = shallowRef<LayoutKey>()
const led = shallowRef<ArgosLed>()
const colorDraft = ref('')
const colorError = ref('')
const problem = ref('')
const reading = ref(false)
const writing = ref(false)
const layers = computed(() => Array.from({ length: Math.min(session.value?.info.layerCount ?? 0, 10) }, (_, value) => ({ label: `Layer ${value}`, value })))
const productId = computed(() => session.value?.info.productId ?? 0)
const isMini = computed(() => productId.value === 0x1834)
const selected = computed(() => key.value ? `${key.value.row},${key.value.col}` : null)
const index = computed(() => key.value ? ledIndexAt(productId.value, key.value.row, key.value.col) : undefined)
const target = computed(() => {
  const argos = session.value?.argos
  if (argos && index.value !== undefined) return { argos, layer: layer.value, index: index.value }
})
const connected = computed(() => status.value === 'connected')
const disabled = computed(() => !connected.value || writing.value)
const color = computed(() => led.value ? `#${[led.value.r, led.value.g, led.value.b].map(c => c.toString(16).padStart(2, '0')).join('')}` : '')
const mode = computed(() => {
  const value = led.value
  if (!value?.custom) return 'Base effect'
  if (!value.on) return 'Off'
  return value.passthrough ? 'Base effect' : 'Custom color'
})
const legends = computed(() => {
  const map = new Map<string, DecodedKeycode>()
  for (const { row, col } of props.layout.keys) {
    const index = ledIndexAt(productId.value, row, col)
    const label = index === undefined ? 'No LED' : `LED ${index}`
    map.set(`${row},${col}`, { code: 0, text: `${label} (row ${row}, column ${col})`, label, sub: '', kind: 'unknown' })
  }
  return map
})

watch(session, () => {
  key.value = undefined
  layer.value = 0
}, { flush: 'sync' })

watch(color, (value) => { colorDraft.value = value }, { flush: 'sync' })

function report(title: string, error: unknown) {
  problem.value = error instanceof Error ? error.message : String(error)
  toast.add({ title, description: problem.value, color: 'error' })
}

watch(target, async (next, _, onCleanup) => {
  let current = true
  onCleanup(() => { current = false })
  led.value = undefined
  colorError.value = ''
  problem.value = ''
  reading.value = false
  if (!next || !connected.value) return
  reading.value = true
  try {
    const value = await next.argos.getLed(next.layer, next.index)
    if (current) led.value = value
  } catch (error) {
    if (current) report('Could not read key LED', error)
  } finally {
    if (current) reading.value = false
  }
}, { flush: 'sync' })

function selectLayer(value: number | undefined) {
  if (value !== undefined) layer.value = value
}

let active = true
onScopeDispose(() => { active = false })

async function updateLed(patch: Partial<ArgosLed>) {
  const current = target.value
  if (!current || !led.value || disabled.value) return
  const value = { ...led.value, ...patch }
  writing.value = true
  problem.value = ''
  try {
    await current.argos.setLed(current.layer, current.index, value)
    if (active && target.value === current) led.value = value
  } catch (error) {
    if (active && target.value === current) {
      colorDraft.value = color.value
      report('Could not write key LED', error)
    }
  } finally {
    writing.value = false
  }
}

function commitColor(input: string) {
  const hex = input.trim().replace(/^#/, '').toLowerCase()
  if (!/^[0-9a-f]{6}$/.test(hex)) {
    colorError.value = 'Enter six hexadecimal digits, such as #28a0c8.'
    return
  }
  colorError.value = ''
  if (`#${hex}` === color.value) {
    colorDraft.value = color.value
    return
  }
  const rgb = Number.parseInt(hex, 16)
  void updateLed({ r: rgb >> 16, g: (rgb >> 8) & 255, b: rgb & 255 })
}
</script>

<template>
  <UCard>
    <template #header>
      <div class="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 class="text-balance font-semibold">Per-key lighting</h2>
          <p class="mt-1 text-sm text-muted">Overrides save as you edit and apply when the selected layer is active.</p>
        </div>
        <USelect :model-value="layer" :items="layers" :disabled="!connected" aria-label="Lighting layer"
          @update:model-value="selectLayer" />
      </div>
    </template>

    <div class="grid gap-5 xl:grid-cols-[minmax(0,1fr)_17rem]">
      <div class="min-w-0 space-y-3">
        <div class="overflow-x-auto rounded-md bg-muted p-3 pb-5">
          <KeyboardView :layout="layout" :legends="legends" :selected="selected" :unit="44" @select="key = $event" />
        </div>
        <p v-if="isMini" class="text-xs text-muted">The encoder ring follows LED 19. It has no separate LED controls.</p>
      </div>
      <div class="min-w-0 space-y-4">
        <UAlert v-if="problem" color="error" title="Per-key LED error" :description="problem" />
        <p v-if="!selected" class="text-sm text-muted">Select a key to edit its LED on this layer.</p>
        <p v-else-if="index === undefined" class="text-sm text-muted">This position has no addressable LED.</p>
        <p v-else-if="reading" class="text-sm text-muted" role="status">Reading LED {{ index }}…</p>
        <template v-else-if="led">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <h3 class="font-medium tabular-nums">LED {{ index }}</h3>
            <UBadge variant="subtle" color="neutral">{{ mode }}</UBadge>
          </div>
          <div class="flex items-end gap-2">
            <UFormField label="Hex color" :error="colorError || undefined" class="min-w-0 flex-1">
              <UInput v-model="colorDraft" class="w-full font-mono" :disabled="disabled" maxlength="7"
                @change="commitColor(colorDraft)" @keydown.enter.prevent="commitColor(colorDraft)" />
            </UFormField>
            <input type="color" :value="color" :disabled="disabled" aria-label="Choose LED color"
              class="h-8 w-10 cursor-pointer rounded-md border border-default bg-default p-0.5 disabled:cursor-not-allowed"
              @change="commitColor(($event.target as HTMLInputElement).value)">
          </div>
          <USwitch :model-value="led.custom" :disabled="disabled" label="Custom override"
            description="Without an override, this key follows the global effect."
            @update:model-value="updateLed({ custom: $event })" />
          <USwitch :model-value="led.on" :disabled="disabled" label="LED on"
            description="Switch off to make the LED black while Custom override is enabled."
            @update:model-value="updateLed({ on: $event })" />
          <USwitch :model-value="led.passthrough" :disabled="disabled" label="Pass through effect"
            description="Use the global effect when Custom override and LED on are both enabled."
            @update:model-value="updateLed({ passthrough: $event })" />
        </template>
      </div>
    </div>
  </UCard>
</template>
