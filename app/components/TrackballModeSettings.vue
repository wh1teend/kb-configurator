<script setup lang="ts">
import { decodeKeycode, hex, lookup, QK_KB } from '~/lib/keycodes'
import type { PointerClient, PointerCustomKeys, PointerModeInfo } from '~/lib/protocol/pointer'

const props = defineProps<{
  pointer: PointerClient
  mode: number
  label: string
  layerCount: number
  disabled: boolean
}>()

const toast = useToast()
const info = ref<PointerModeInfo | null>(null)
const readError = ref('')
const pending = reactive(new Set<keyof PointerModeInfo>())
const direction = ref<keyof PointerCustomKeys | null>(null)
const directions = ['left', 'right', 'up', 'down'] as const
const layers = computed(() => [
  { label: 'None', value: 0 },
  ...Array.from({ length: Math.max(0, props.layerCount - 1) }, (_, i) => ({ label: `Layer ${i + 1}`, value: i + 1 })),
])

// Firmware stores each non-normal mode's hold and toggle keycodes consecutively.
const shortcuts = computed(() => props.mode === 0 ? [] : [
  { label: 'Hold', code: QK_KB + 2 + props.mode * 2 },
  { label: 'Toggle', code: QK_KB + 3 + props.mode * 2 },
])

async function load() {
  const { pointer, mode } = props
  info.value = null
  direction.value = null
  readError.value = ''
  try {
    const result = await pointer.getModeInfo(mode)
    if (props.pointer === pointer) info.value = result
  } catch (error) {
    if (props.pointer !== pointer) return
    readError.value = error instanceof Error ? error.message : String(error)
    toast.add({ title: `Could not read ${props.label} settings`, description: readError.value, color: 'error' })
  }
}

watch(() => props.pointer, load, { immediate: true })

async function writeSetting(write: () => Promise<void>) {
  try {
    await write()
    return true
  } catch (error) {
    toast.add({ title: `Could not update ${props.label}`, description: error instanceof Error ? error.message : String(error), color: 'error' })
    return false
  }
}

async function save<K extends keyof PointerModeInfo>(
  field: K, value: PointerModeInfo[K], write: () => Promise<void>,
) {
  const target = info.value
  if (!target || props.disabled || pending.has(field)) return false
  const previous = target[field]
  if (Object.is(previous, value)) return true
  pending.add(field)
  target[field] = value
  const saved = await writeSetting(write)
  if (!saved) target[field] = previous
  pending.delete(field)
  return saved
}

async function saveDpi(dpi: number) {
  if (props.disabled) return false
  return writeSetting(() => props.pointer.setDpi(props.mode, dpi))
}

function saveInvert(axis: 0 | 1, enabled: boolean) {
  return save(axis === 0 ? 'invertX' : 'invertY', enabled, () => props.pointer.setInvert(props.mode, axis, enabled))
}

function saveLayer(layer: number) {
  if (!layers.value.some(item => item.value === layer)) return
  return save('activateOnLayer', layer, () => props.pointer.setActivateOnLayer(props.mode, layer))
}

function saveDirection(keycode: number) {
  const current = info.value?.customKeys
  const key = direction.value
  if (!current || !key || current[key] === keycode) return
  const next = { ...current, [key]: keycode }
  return save('customKeys', next, () => props.pointer.setCustomMode(props.mode, next))
}
</script>

<template>
  <div class="space-y-4">
    <p v-if="shortcuts.length" class="flex flex-wrap gap-x-4 gap-y-1 text-sm text-muted">
      <span v-for="{ label: action, code } in shortcuts" :key="code">
        {{ action }} <code class="text-default" :title="hex(code)">{{ lookup(code)?.name }}</code>
      </span>
    </p>
    <p v-else class="text-sm text-muted">Default mode; no hold or toggle keycode.</p>

    <UAlert v-if="readError" color="error" :title="`Could not read ${label} settings`" :description="readError">
      <template #actions>
        <UButton color="neutral" variant="outline" size="xs" :disabled="disabled" @click="load">Try again</UButton>
      </template>
    </UAlert>
    <div v-else-if="info" class="space-y-4">
      <UFormField label="DPI" :hint="`${info.minDpi}–${info.maxDpi} · step ${info.dpiStep}`">
        <TrackballNumber
          :initial-value="info.dpi"
          :label="`${label} DPI`"
          :min="info.minDpi"
          :max="info.maxDpi"
          :step="info.dpiStep"
          :disabled="disabled"
          :save="saveDpi"
          slider
        />
      </UFormField>

      <div class="flex flex-wrap items-end gap-x-6 gap-y-4">
        <UFormField label="Activate on layer">
          <USelect
            :model-value="info.activateOnLayer"
            :items="layers"
            :disabled="disabled || pending.has('activateOnLayer')"
            placeholder="Unavailable layer"
            class="min-w-36"
            @update:model-value="saveLayer"
          />
        </UFormField>
        <USwitch label="Invert X" :model-value="info.invertX" :disabled="disabled || pending.has('invertX')" @update:model-value="saveInvert(0, $event)" />
        <USwitch label="Invert Y" :model-value="info.invertY" :disabled="disabled || pending.has('invertY')" @update:model-value="saveInvert(1, $event)" />
      </div>

      <fieldset v-if="info.customKeys" class="space-y-3 border-t border-default pt-4" :disabled="disabled || pending.has('customKeys')">
        <legend class="pr-2 text-sm font-medium">Motion keycodes</legend>
        <div class="grid grid-cols-2 gap-2 sm:grid-cols-4">
          <UButton
            v-for="key in directions"
            :key="key"
            :color="direction === key ? 'primary' : 'neutral'"
            :variant="direction === key ? 'soft' : 'outline'"
            :aria-expanded="direction === key"
            class="flex-col items-start gap-0.5"
            @click="direction = direction === key ? null : key"
          >
            <span class="capitalize">{{ key }}</span>
            <code class="break-all text-xs">{{ decodeKeycode(info.customKeys[key]).text }}</code>
          </UButton>
        </div>
        <KeycodePicker
          v-if="direction"
          :key="direction"
          :model-value="info.customKeys[direction]"
          :layer-count="layerCount"
          @update:model-value="saveDirection"
        />
      </fieldset>
    </div>
    <div v-else class="space-y-3" role="status" aria-label="Reading mode settings">
      <USkeleton class="h-8 w-full" />
      <USkeleton class="h-8 w-56 max-w-full" />
    </div>
  </div>
</template>
