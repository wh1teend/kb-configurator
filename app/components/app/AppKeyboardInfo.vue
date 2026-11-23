<script setup lang="ts">
import AppHalfHardwareControls from './AppHalfHardwareControls.vue'
import { hardwareKey, type HardwareConfig } from '~/lib/keyboards'

defineProps<{ collapsed: boolean }>()
const {
  session, modelName, demo, status, handedness, handednessKnown, definitionSource,
  model, hardware, requiredPointer, hardwareNeedsConfirmation, setHardware,
} = useKeyboard()
const firmware = computed(() => session.value && `VIA ${session.value.info.viaProtocolVersion} · ${session.value.info.argos ? 'Argos detected' : 'Argos not detected'}`)
const pointingSide = computed(() => {
  const config = hardware.value
  if (config && config.left.pointer === 'none' && config.right.pointer === 'none') return
  const half = handedness.value === 'left' ? 'Left half' : 'Right half'
  return handednessKnown.value ? half : `${half} · not verified by firmware`
})
const draft = shallowRef<HardwareConfig>()
watch(hardware, (value) => { draft.value = value }, { immediate: true })
const changed = computed(() => model.value && hardware.value && draft.value
  && hardwareKey(model.value, hardware.value) !== hardwareKey(model.value, draft.value))

function applyHardware() {
  if (draft.value) setHardware(draft.value)
}
</script>

<template>
  <div v-if="session && modelName" :class="collapsed ? '' : 'min-w-0 flex-1'">
    <button
      type="button"
      popovertarget="keyboard-information"
      :aria-label="`Keyboard information: ${modelName}, ${firmware}${demo ? ', demo' : ''}`"
      :title="collapsed ? 'Keyboard information' : `Keyboard information: ${modelName}`"
      class="btn btn-ghost"
      :class="collapsed ? 'btn-square btn-sm relative' : 'h-auto w-full justify-start px-1 py-1 text-left'"
    >
      <Icon v-if="collapsed" name="lucide:keyboard" class="size-5" aria-hidden="true" />
      <span
        v-if="collapsed"
        class="absolute right-0.5 bottom-1 size-2 rounded-full ring-2 ring-base-300"
        :class="session.info.argos ? 'bg-success' : 'bg-warning'"
        aria-hidden="true"
      />
      <span v-else class="min-w-0 flex-1">
        <span class="block truncate text-xs font-bold">{{ modelName }}</span>
        <span class="mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs font-normal text-base-content/75 tabular-nums">
          <span class="flex min-w-0 items-center gap-1.5">
            <span class="size-1.5 shrink-0 rounded-full" :class="session.info.argos ? 'bg-success' : 'bg-warning'" aria-hidden="true" />
            <span class="truncate">{{ firmware }}</span>
          </span>
          <span v-if="demo" class="rounded bg-warning/15 px-1 py-0.5 text-[10px] leading-none font-semibold text-warning">demo</span>
        </span>
      </span>
    </button>
    <section
      id="keyboard-information"
      popover
      aria-labelledby="keyboard-information-title"
      class="fixed inset-auto m-0 max-h-[calc(100dvh_-_4rem)] w-80 overflow-auto rounded-box border border-base-content/10 bg-base-200 p-4 text-base-content shadow-md"
      :class="collapsed
        ? 'top-12 left-16 max-w-[calc(100vw_-_4.5rem)]'
        : 'top-16 left-2 max-w-[calc(100vw_-_1rem)] sm:top-2 sm:left-62'"
    >
      <h2 id="keyboard-information-title" class="mb-3 text-sm font-bold">Keyboard information</h2>
      <dl class="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2 text-sm tabular-nums">
        <dt class="text-base-content/70">Model</dt>
        <dd class="font-semibold wrap-anywhere">{{ modelName }}</dd>
        <dt v-if="pointingSide" class="text-base-content/70">Primary pointing side</dt>
        <dd v-if="pointingSide">{{ pointingSide }}</dd>
        <dt class="text-base-content/70">VIA protocol</dt>
        <dd>{{ session.info.viaProtocolVersion }}</dd>
        <dt class="text-base-content/70">Layers</dt>
        <dd>{{ session.info.layerCount }}</dd>
        <dt class="text-base-content/70">Encoder slots</dt>
        <dd>{{ session.info.encoderCount ?? 'Detected · count unknown' }}</dd>
        <dt class="text-base-content/70">Argos protocol</dt>
        <dd>{{ session.info.argos ? `0x${session.info.argos.protocolVersion.toString(16).padStart(3, '0').toUpperCase()}` : 'Not detected' }}</dd>
        <dt class="text-base-content/70">Pointing controls</dt>
        <dd>{{ session.pointer ? 'Supported' : 'Not detected' }}</dd>
        <dt class="text-base-content/70">Definition</dt>
        <dd>{{ definitionSource === 'custom' ? 'Custom' : 'Built-in' }}</dd>
      </dl>
      <form v-if="model && draft" class="mt-4 grid gap-2 border-t border-base-content/10 pt-3" @submit.prevent="applyHardware">
        <h3 class="text-sm font-bold">Hardware</h3>
        <AppHalfHardwareControls
          v-model="draft"
          :board="model"
          :disabled="demo || status !== 'connected'"
          :encoder-count="session.info.encoderCount"
          :encoder-detected="session.info.encoders"
          :required-pointer="requiredPointer"
        />
        <p v-if="!demo && session.info.encoders && session.info.encoderCount === undefined" class="text-xs text-base-content/75">
          Firmware reports encoders but not how many. Select the halves that have one.
        </p>
        <p v-else-if="!demo && session.info.encoderCount === 1" class="text-xs text-base-content/75">
          Firmware reports one encoder. Select the half where it is installed.
        </p>
        <p v-if="!demo && hardwareNeedsConfirmation" class="text-xs text-base-content/75">
          Per-key RGB needs a confirmed Cirque or Procyon touchpad. Select the installed hardware and apply.
        </p>
        <p v-if="!demo && definitionSource === 'custom'" class="text-xs text-base-content/75">
          Your custom definition still controls the key layout.
        </p>
        <button v-if="!demo" type="submit" class="btn btn-primary btn-sm" :disabled="status !== 'connected' || (!changed && !hardwareNeedsConfirmation)">
          Apply hardware
        </button>
      </form>
    </section>
  </div>
</template>
