<script setup lang="ts">
import { allowedPointers, type Handedness, type HardwareConfig, type KeyboardModel, type PointerKind } from '~/lib/keyboards'
import { changeEncoderSide, encoderLocked } from '~/lib/connectedHardware'

const props = defineProps<{
  board: KeyboardModel
  disabled?: boolean
  encoderCount?: number
  encoderDetected?: boolean
  requiredPointer?: { side: Handedness; kind?: Exclude<PointerKind, 'none'> }
}>()
const hardware = defineModel<HardwareConfig>({ required: true })
const sides = ['left', 'right'] as const
const sideLabel = { left: 'Left half', right: 'Right half' }
const pointerLabel: Record<PointerKind, string> = {
  none: 'None', trackball: 'Trackball', cirque: 'Cirque touchpad', procyon: 'Procyon touchpad',
}
const pointers = computed(() => allowedPointers(props.board))
const pointerOptions = computed(() => {
  const required = props.requiredPointer
  const detectedOptions = required?.kind ? [required.kind] : pointers.value.filter(kind => kind !== 'none')
  return {
    left: required?.side === 'left' ? detectedOptions : pointers.value,
    right: required?.side === 'right' ? detectedOptions : pointers.value,
  }
})

function changePointer(side: Handedness, event: Event) {
  const pointer = (event.target as HTMLSelectElement).value as PointerKind
  if (pointerOptions.value[side].includes(pointer)) hardware.value = { ...hardware.value, [side]: { ...hardware.value[side], pointer } }
}

function locked(side: Handedness) {
  return encoderLocked(hardware.value, side, props.encoderCount, props.encoderDetected)
}

function changeEncoder(side: Handedness, event: Event) {
  const checked = (event.target as HTMLInputElement).checked
  hardware.value = changeEncoderSide(hardware.value, side, checked, props.encoderCount, props.encoderDetected)
}
</script>

<template>
  <div class="grid grid-cols-2 gap-2">
    <fieldset
      v-for="side in sides"
      :key="side"
      :disabled="disabled"
      class="grid min-w-0 gap-1 rounded-box border border-base-content/15 px-2 pb-1.5"
    >
      <legend class="px-1 text-xs font-semibold">{{ sideLabel[side] }}</legend>
      <label class="grid min-w-0 gap-1 text-xs text-base-content/75">
        Pointer
        <select
          :value="hardware[side].pointer"
          :aria-label="`${sideLabel[side]} pointer`"
          :disabled="requiredPointer?.side === side && !!requiredPointer.kind"
          :title="requiredPointer?.side === side ? 'Pointing device detected on this half' : undefined"
          class="select select-sm w-full min-w-0 px-2 pr-6 text-xs"
          @change="changePointer(side, $event)"
        >
          <option v-for="kind in pointerOptions[side]" :key="kind" :value="kind">{{ pointerLabel[kind] }}</option>
        </select>
      </label>
      <label class="flex min-h-8 items-center gap-1.5 text-sm">
        <input
          type="checkbox"
          class="checkbox checkbox-primary checkbox-sm"
          :aria-label="`${sideLabel[side]} encoder`"
          :checked="hardware[side].encoder"
          :disabled="locked(side)"
          @change="changeEncoder(side, $event)"
        >
        Encoder
      </label>
    </fieldset>
  </div>
</template>
