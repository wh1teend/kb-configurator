<script setup lang="ts">
import type { PointerDeviceInfo } from '~/lib/protocol/pointer'

const { session, status } = useKeyboard()
const toast = useToast()
const pointer = computed(() => session.value?.pointer ?? null)
const blocked = computed(() => status.value !== 'connected')
const device = ref<PointerDeviceInfo | null>(null)
const timeout = ref(0)
const readError = ref('')
const pending = reactive(new Set<AutoOption>())
type AutoOption = 'autoMouseLayerEnabled' | 'autoPrecisionEnabled'

const deviceTypes = ['Unknown', 'Procyon', 'Trackball', 'Cirque']

// Order is the mode ID in bk_pointing_modes.h.
const modes = [
  { label: 'Normal', content: 'Moves the pointer normally.' },
  { label: 'Sniping', content: 'Slows the pointer for fine movement.' },
  { label: 'Drag-scroll', content: 'Turns motion into horizontal and vertical scrolling.' },
  { label: 'Cursor', content: 'Sends arrow keys in the direction you move.' },
  { label: 'Brightness', content: 'Changes keyboard RGB brightness with vertical motion.' },
  { label: 'Zoom', content: 'Sends Ctrl + Plus or Ctrl + Minus with vertical motion.' },
  { label: 'Volume', content: 'Changes system volume with vertical motion.' },
  { label: 'Tab switch', content: 'Switches tabs with Ctrl + Tab or Ctrl + Shift + Tab.' },
  { label: 'History', content: 'Sends undo or redo with horizontal motion.' },
  ...Array.from({ length: 5 }, (_, i) => ({ label: `Custom ${i + 1}`, content: 'Taps an assigned key in each of the four directions.' })),
]

async function load() {
  const current = pointer.value
  device.value = null
  readError.value = ''
  if (!current) return
  try {
    const result = await current.getDeviceInfo()
    if (pointer.value !== current) return
    const time = await current.getAutoMouseTime()
    if (pointer.value !== current) return
    timeout.value = time
    device.value = result
  } catch (error) {
    if (pointer.value !== current) return
    readError.value = error instanceof Error ? error.message : String(error)
    toast.add({ title: 'Could not read trackball settings', description: readError.value, color: 'error' })
  }
}

watch(pointer, load, { immediate: true })

function updateError(error: unknown) {
  toast.add({ title: 'Could not update trackball settings', description: error instanceof Error ? error.message : String(error), color: 'error' })
}

async function saveAutoOption(option: AutoOption, enabled: boolean) {
  const current = pointer.value
  const target = device.value
  if (!current || !target || blocked.value || pending.has(option) || target[option] === enabled) return
  pending.add(option)
  const previous = target[option]
  target[option] = enabled
  try {
    if (option === 'autoMouseLayerEnabled') await current.setAutoMouseLayerEnabled(enabled)
    else await current.setAutoPrecisionOnMouseLayerEnabled(enabled)
  } catch (error) {
    target[option] = previous
    updateError(error)
  } finally {
    pending.delete(option)
  }
}

async function saveTimeout(time: number) {
  const current = pointer.value
  if (!current || blocked.value) return false
  try {
    await current.setAutoMouseTime(time)
    return true
  } catch (error) {
    updateError(error)
    return false
  }
}
</script>

<template>
  <div v-if="session" class="mx-auto max-w-4xl space-y-6">
    <header>
      <h1 class="text-balance text-2xl font-semibold">Trackball</h1>
      <p class="mt-1 text-pretty text-sm text-muted">Changes are written to the keyboard automatically.</p>
    </header>

    <UAlert v-if="!pointer" color="warning" title="Trackball configuration unavailable" description="The connected firmware does not expose BastardKB pointing settings." />
    <UAlert v-else-if="readError" color="error" title="Could not read trackball settings" :description="readError">
      <template #actions>
        <UButton color="neutral" variant="outline" size="xs" :disabled="blocked" @click="load">Try again</UButton>
      </template>
    </UAlert>
    <template v-else-if="device">
      <UCard>
        <template #header>
          <div class="flex items-center justify-between gap-4">
            <h2 class="text-base font-semibold">Pointing device</h2>
            <UBadge color="neutral" variant="soft">{{ deviceTypes[device.type] ?? `Type ${device.type}` }}</UBadge>
          </div>
        </template>
        <div class="grid gap-5 sm:grid-cols-2">
          <USwitch
            label="Auto mouse layer"
            description="Activate the mouse layer when the trackball moves."
            :model-value="device.autoMouseLayerEnabled"
            :disabled="blocked || pending.has('autoMouseLayerEnabled')"
            @update:model-value="saveAutoOption('autoMouseLayerEnabled', $event)"
          />
          <USwitch
            label="Auto precision on mouse layer"
            description="Use sniping mode when the mouse layer is active."
            :model-value="device.autoPrecisionEnabled"
            :disabled="blocked || pending.has('autoPrecisionEnabled')"
            @update:model-value="saveAutoOption('autoPrecisionEnabled', $event)"
          />
          <UFormField label="Auto mouse timeout (ms)" help="Time before the mouse layer switches off after activity. An unset timeout can read as 0.">
            <TrackballNumber
              :initial-value="timeout"
              label="Auto mouse timeout (ms)"
              :min="0"
              :max="65535"
              :step="1"
              :disabled="blocked"
              :save="saveTimeout"
            />
          </UFormField>
        </div>
      </UCard>

      <section aria-labelledby="trackball-modes-heading">
        <h2 id="trackball-modes-heading" class="text-lg font-semibold">Pointing modes</h2>
        <p class="mt-1 mb-2 text-pretty text-sm text-muted">
          Map the hold or toggle keycodes on the <NuxtLink to="/keymap" class="text-primary underline underline-offset-2">keymap</NuxtLink>, or activate a mode automatically on a layer. None stores the firmware default (layer 0).
        </p>
        <UAccordion :items="modes" default-value="0" :ui="{ label: 'flex flex-col gap-0.5 whitespace-normal', trigger: 'items-start' }">
          <template #default="{ item }">
            <span>{{ item.label }}</span>
            <span class="text-pretty text-xs font-normal text-muted">{{ item.content }}</span>
          </template>
          <template #body="{ item, index, open }">
            <TrackballModeSettings
              v-if="open"
              :pointer="pointer"
              :mode="index"
              :label="item.label"
              :layer-count="session.info.layerCount"
              :disabled="blocked"
            />
          </template>
        </UAccordion>
      </section>
    </template>
    <div v-else class="space-y-3" role="status" aria-label="Reading trackball settings">
      <USkeleton class="h-20 w-full" />
      <USkeleton class="h-12 w-full" />
    </div>
  </div>
</template>
