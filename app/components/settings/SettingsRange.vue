<script setup lang="ts">
defineProps<{
  label: string
  value: number
  min: number
  max: number
  step: number
  unit?: string
  disabled?: boolean
}>()
const emit = defineEmits<{ change: [value: number] }>()
const id = useId()
</script>

<template>
  <div class="grid grid-cols-[minmax(0,1fr)_3.5rem] items-center gap-x-4 gap-y-1.5 sm:grid-cols-subgrid sm:col-span-2">
    <label :for="id" class="col-span-2 sm:col-span-1 sm:text-right">{{ label }}</label>
    <div class="grid grid-cols-subgrid items-center gap-x-4 sm:grid-cols-[minmax(0,1fr)_3.5rem] col-span-2 sm:col-span-1">
      <input
        :id="id"
        type="range"
        class="range range-sm w-full"
        :min="min"
        :max="max"
        :step="step"
        :value="value"
        :aria-valuetext="`${value}${unit ? ` ${unit}` : ''}`"
        :disabled="disabled"
        @input="emit('change', ($event.target as HTMLInputElement).valueAsNumber)"
      >
      <span class="whitespace-nowrap tabular-nums" aria-hidden="true">{{ value }}{{ unit ? ` ${unit}` : '' }}</span>
    </div>
  </div>
</template>
