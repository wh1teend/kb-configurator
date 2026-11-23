<script setup lang="ts">
import { decodeKeycode, type DecodedKeycode } from '~/lib/keycodes'
import type { LayoutKey } from '~/lib/keyboards'

type Direction = 'ccw' | 'cw'
type Slot = 'press' | Direction
type Layer = { keys: number[]; encoders: Map<number, Record<Direction, number>> }

// Layer order in the EC11 keymaps; VIA reports only the count.
const miniLayers = ['Base', 'Lower', 'Raise', 'Pointer']
const nanoLayers = ['Base', 'Function', 'Navigation', 'Media', 'Pointer', 'Numeral', 'Symbols']
const directions = ['ccw', 'cw'] as const
const { session, definition, layout, status } = useKeyboard()
const toast = useToast()
const layers = ref<Layer[]>([])
const layer = ref(0)
const selected = shallowRef<LayoutKey | null>(null)
const slot = ref<Slot>('press')
const reading = ref(false)
const writing = ref(false)
const loadError = ref<string | null>(null)
const pickerRevision = ref(0)
const copyOpen = ref(false)
const copyTarget = ref<number>()

const matrix = computed(() => session.value?.info.matrix ?? definition.value?.matrix)
const layerItems = computed(() => {
  const info = session.value?.info
  const names = info?.productId === 0x1834 ? miniLayers : nanoLayers
  return Array.from({ length: info?.layerCount ?? 0 }, (_, value) => ({
    value,
    label: names[value] ? `${value}: ${names[value]}` : `Layer ${value}`,
  }))
})
const copyItems = computed(() => layerItems.value.filter(item => item.value !== layer.value))
const layerData = computed(() => layers.value[layer.value])
const controlsDisabled = computed(() => reading.value || writing.value || !!loadError.value || status.value !== 'connected')
const editorDisabled = computed(() => controlsDisabled.value || !layerData.value)
const selectedId = computed(() => selected.value && keyId(selected.value))
const selectedEncoder = computed(() => {
  const index = selected.value?.encoder
  return index === undefined ? undefined : layerData.value?.encoders.get(index)
})
const selectedCode = computed(() => {
  const key = selected.value
  const cols = matrix.value?.cols
  if (!key || cols === undefined) return undefined
  return slot.value === 'press'
    ? layerData.value?.keys[key.row * cols + key.col]
    : selectedEncoder.value?.[slot.value]
})
const legends = computed(() => {
  const result = new Map<string, DecodedKeycode>()
  const keys = layerData.value?.keys
  const cols = matrix.value?.cols
  if (!keys || cols === undefined) return result
  for (const key of layout.value?.keys ?? []) {
    const code = keys[key.row * cols + key.col]
    if (code !== undefined) result.set(keyId(key), legend(code))
  }
  return result
})

function keyId(key: LayoutKey) {
  return `${key.row},${key.col}`
}

function legend(code: number): DecodedKeycode {
  const decoded = decodeKeycode(code)
  return code === 0x0001 ? { ...decoded, text: 'KC_TRNS', label: 'TRNS' } : decoded
}

function directionLegend(code: number) {
  const { label, sub } = legend(code)
  return sub ? `${label} (${sub})` : label
}

function reportError(title: string, error: unknown) {
  const description = error instanceof Error ? error.message : String(error)
  toast.add({ title, description, color: 'error' })
  return description
}

watch(session, async (s, _, onCleanup) => {
  let active = true
  onCleanup(() => { active = false })
  layers.value = []
  layer.value = 0
  selected.value = null
  copyOpen.value = false
  loadError.value = null
  reading.value = false
  writing.value = false
  const dimensions = matrix.value
  const keysInLayout = layout.value?.keys
  if (!s || !dimensions || !keysInLayout) return

  const { rows, cols } = dimensions
  const indexes = new Set<number>()
  if (s.info.encoderSupported) {
    for (const key of keysInLayout) {
      if (key.encoder !== undefined) indexes.add(key.encoder)
    }
  }
  reading.value = true
  try {
    const loaded: Layer[] = []
    for (let i = 0; i < s.info.layerCount; i++) {
      const keys = await s.via.getLayer(i, rows, cols)
      if (!active) return
      const encoders: Layer['encoders'] = new Map()
      for (const index of indexes) {
        const ccw = await s.via.getEncoder(i, index, false)
        if (!active) return
        const cw = await s.via.getEncoder(i, index, true)
        if (!active) return
        encoders.set(index, { ccw, cw })
      }
      loaded.push({ keys: Array.from(keys), encoders })
    }
    layers.value = loaded
  } catch (error) {
    if (active) loadError.value = reportError('Could not read the keymap', error)
  } finally {
    if (active) reading.value = false
  }
}, { immediate: true })

function selectKey(key: LayoutKey, nextSlot: Slot = 'press') {
  if (editorDisabled.value) return
  selected.value = key
  slot.value = nextSlot
}

watch(layer, () => { slot.value = 'press' })

onBeforeRouteLeave(() => {
  if (!writing.value) return
  toast.add({ title: 'Wait for the keyboard write to finish', color: 'warning' })
  return false
})

async function setCode(code: number) {
  const s = session.value
  const key = selected.value
  const data = layerData.value
  const cols = matrix.value?.cols
  const currentLayer = layer.value
  const currentSlot = slot.value
  const encoder = selectedEncoder.value
  if (!s || !key || !data || cols === undefined || editorDisabled.value || code === selectedCode.value) return

  writing.value = true
  try {
    if (currentSlot === 'press') {
      await s.via.setKeycode(currentLayer, key.row, key.col, code)
      data.keys[key.row * cols + key.col] = code
    } else if (key.encoder !== undefined && encoder) {
      await s.via.setEncoder(currentLayer, key.encoder, currentSlot === 'cw', code)
      encoder[currentSlot] = code
    }
  } catch (error) {
    if (session.value !== s) return
    pickerRevision.value++
    reportError('Could not write the keycode', error)
  } finally {
    if (session.value === s) writing.value = false
  }
}

function openCopy() {
  copyTarget.value = undefined
  copyOpen.value = true
}

async function copyLayer() {
  const s = session.value
  const source = layerData.value
  const target = copyTarget.value
  const destination = target === undefined ? undefined : layers.value[target]
  const dimensions = matrix.value
  if (!s || !source || !destination || !dimensions || target === undefined || target === layer.value || editorDisabled.value) return

  writing.value = true
  try {
    await s.via.setLayer(target, dimensions.rows, dimensions.cols, source.keys)
    if (session.value !== s) return
    destination.keys = [...source.keys]
    for (const [index, codes] of source.encoders) {
      const targetEncoder = destination.encoders.get(index)!
      for (const direction of directions) {
        await s.via.setEncoder(target, index, direction === 'cw', codes[direction])
        if (session.value !== s) return
        targetEncoder[direction] = codes[direction]
      }
    }
    layer.value = target
    toast.add({ title: `Copied to ${layerItems.value[target]?.label}`, color: 'success' })
  } catch (error) {
    if (session.value !== s) return
    const message = reportError('Layer copy failed; the destination may be partially overwritten', error)
    loadError.value = `The destination may be partially overwritten. Return to Keymap to read the device again. ${message}`
  } finally {
    if (session.value === s) {
      copyOpen.value = false
      writing.value = false
    }
  }
}
</script>

<template>
  <div v-if="session && layout" class="mx-auto max-w-7xl space-y-5">
    <header class="space-y-1">
      <h1 class="text-balance text-2xl font-semibold">Keymap</h1>
      <p class="text-pretty text-sm text-muted">Changes are written to the keyboard immediately.</p>
    </header>

    <div class="flex flex-wrap items-center justify-between gap-3">
      <div class="flex flex-wrap gap-1.5" role="group" aria-label="Layers">
        <UButton
          v-for="item in layerItems"
          :key="item.value"
          size="sm"
          class="tabular-nums"
          :color="layer === item.value ? 'primary' : 'neutral'"
          :variant="layer === item.value ? 'soft' : 'ghost'"
          :aria-pressed="layer === item.value"
          :disabled="controlsDisabled"
          @click="layer = item.value"
        >
          {{ item.label }}
        </UButton>
      </div>
      <UButton
        color="neutral"
        variant="outline"
        icon="i-lucide-copy"
        :disabled="editorDisabled || copyItems.length === 0"
        @click="openCopy"
      >
        Copy layer
      </UButton>
    </div>

    <UAlert v-if="loadError" color="error" icon="i-lucide-triangle-alert" title="Keymap unavailable" :description="loadError" />
    <UCard v-else-if="reading" aria-busy="true">
      <p role="status" class="text-sm text-muted">Reading layers from the keyboard…</p>
      <USkeleton class="mt-4 h-44 w-full" />
    </UCard>
    <div v-else-if="layerData" class="grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_24rem]">
      <UCard class="min-w-0" :ui="{ body: 'space-y-4' }">
        <div class="overflow-x-auto pb-2">
          <div class="mx-auto w-max p-1" :inert="editorDisabled">
            <KeyboardView :layout="layout" :legends="legends" :selected="selectedId" :unit="48" @select="selectKey" />
          </div>
        </div>

        <div v-if="layerData.encoders.size" class="flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-default pt-4">
          <template v-for="key in layout.keys" :key="keyId(key)">
            <div v-if="key.encoder !== undefined && layerData.encoders.has(key.encoder)" class="flex flex-wrap items-center gap-1.5">
              <span class="mr-1 text-sm text-muted">Encoder {{ key.encoder + 1 }}</span>
              <UButton
                v-for="direction in directions"
                :key="direction"
                size="xs"
                :variant="selectedId === keyId(key) && slot === direction ? 'soft' : 'outline'"
                :color="selectedId === keyId(key) && slot === direction ? 'primary' : 'neutral'"
                :title="legend(layerData.encoders.get(key.encoder)![direction]).text"
                :disabled="editorDisabled"
                @click="selectKey(key, direction)"
              >
                {{ direction.toUpperCase() }}: {{ directionLegend(layerData.encoders.get(key.encoder)![direction]) }}
              </UButton>
            </div>
          </template>
        </div>
        <p class="text-sm text-muted"><UBadge color="neutral" variant="subtle" size="sm">TRNS</UBadge> Falls through to lower layers.</p>
      </UCard>

      <UCard>
        <template #header>
          <div class="flex flex-wrap items-center justify-between gap-2">
            <h2 class="font-semibold">
              {{ selected ? (selectedEncoder ? `Encoder ${selected.encoder! + 1}` : `Key ${selected.row}, ${selected.col}`) : 'Key assignment' }}
            </h2>
            <UBadge v-if="selectedCode !== undefined" color="neutral" variant="subtle" class="font-mono">
              {{ legend(selectedCode).text }}
            </UBadge>
          </div>
        </template>
        <p v-if="!selected" class="text-pretty text-sm text-muted">Select a key to change its assignment.</p>
        <fieldset v-else :disabled="editorDisabled" :aria-busy="writing" class="min-w-0 space-y-4 disabled:opacity-60">
          <div v-if="selectedEncoder" class="flex flex-wrap gap-1" role="group" aria-label="Encoder action">
            <UButton
              v-for="action in (['press', ...directions] as const)"
              :key="action"
              size="sm"
              :variant="slot === action ? 'soft' : 'ghost'"
              :color="slot === action ? 'primary' : 'neutral'"
              :aria-pressed="slot === action"
              @click="slot = action"
            >
              {{ action === 'press' ? 'Press' : action.toUpperCase() }}
            </UButton>
          </div>
          <KeycodePicker
            :key="`${layer}:${selectedId}:${slot}:${pickerRevision}`"
            :model-value="selectedCode"
            :layer-count="session.info.layerCount"
            @update:model-value="setCode"
          />
        </fieldset>
      </UCard>
    </div>

    <UModal
      v-model:open="copyOpen"
      title="Copy layer"
      :description="`Copy ${layerItems[layer]?.label} to another layer. This immediately overwrites all keys and encoder assignments on the destination.`"
      :dismissible="!writing"
      :close="!writing"
    >
      <template #body>
        <UFormField label="Destination layer">
          <USelect v-model="copyTarget" :items="copyItems" placeholder="Select a layer" :disabled="writing" class="w-full" />
        </UFormField>
      </template>
      <template #footer>
        <UButton color="neutral" variant="outline" :disabled="writing" @click="copyOpen = false">Cancel</UButton>
        <UButton color="error" :disabled="editorDisabled || copyTarget === undefined" :loading="writing" @click="copyLayer">
          Overwrite layer
        </UButton>
      </template>
    </UModal>
  </div>
</template>
