<script setup lang="ts">
import { variantLabel } from '~/lib/keyboards'

defineProps<{ collapsed: boolean }>()
const {
  session, modelName, demo, status, handedness, handednessKnown, definitionSource,
  variantId, variantOptions, variantNeedsConfirmation, setVariant,
} = useKeyboard()
const firmware = computed(() => session.value && `VIA ${session.value.info.viaProtocolVersion} · ${session.value.info.argos ? 'Argos detected' : 'Argos not detected'}`)
const handednessName = computed(() => handedness.value === 'left' ? 'Left-handed' : 'Right-handed')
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
        <dt class="text-base-content/70">Handedness</dt>
        <dd>
          {{ handednessKnown ? handednessName : `Unknown — Argos not detected, using the ${handednessName.toLowerCase()} layout` }}
        </dd>
        <dt class="text-base-content/70">VIA protocol</dt>
        <dd>{{ session.info.viaProtocolVersion }}</dd>
        <dt class="text-base-content/70">Layers</dt>
        <dd>{{ session.info.layerCount }}</dd>
        <dt class="text-base-content/70">Encoder</dt>
        <dd>{{ session.info.encoders ? 'Supported' : 'Not detected' }}</dd>
        <dt class="text-base-content/70">Argos protocol</dt>
        <dd>{{ session.info.argos ? `0x${session.info.argos.protocolVersion.toString(16).padStart(3, '0').toUpperCase()}` : 'Not detected' }}</dd>
        <dt class="text-base-content/70">Pointing controls</dt>
        <dd>{{ session.pointer ? 'Supported' : 'Not detected' }}</dd>
        <dt class="text-base-content/70">Definition</dt>
        <dd>{{ definitionSource === 'custom' ? 'Custom' : 'Built-in' }}</dd>
      </dl>
      <label v-if="variantOptions.length" class="mt-4 grid gap-1 border-t border-base-content/10 pt-3 text-sm font-semibold">
        Variant
        <select
          :value="variantNeedsConfirmation ? '' : variantId"
          :disabled="status !== 'connected'"
          class="select select-sm w-full min-w-0"
          @change="setVariant(($event.target as HTMLSelectElement).value)"
        >
          <option v-if="variantNeedsConfirmation" value="" disabled>Select the keyboard’s variant</option>
          <option v-for="item in variantOptions" :key="item.id" :value="item.id">{{ variantLabel(item) }}</option>
        </select>
        <span class="text-xs font-normal text-base-content/75">
          {{ variantNeedsConfirmation ? 'Confirm the physical variant to enable per-key RGB.' : 'Saved for this USB model.' }}
        </span>
      </label>
    </section>
  </div>
</template>
