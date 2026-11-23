<script setup lang="ts">
defineProps<{ label: string; value: number; hue?: boolean; disabled?: boolean }>()
const emit = defineEmits<{ input: [value: number] }>()
</script>

<template>
  <label class="grid gap-1 text-sm">
    <span class="flex justify-between gap-2">
      <span>{{ label }}</span>
      <span aria-hidden="true" class="tabular-nums text-base-content/65">{{ value }}</span>
    </span>
    <input
      type="range" min="0" max="255" :value="value" :aria-label="label" :disabled="disabled"
      class="range range-sm w-full" :class="{ 'hue-range': hue }"
      @input="emit('input', ($event.currentTarget as HTMLInputElement).valueAsNumber)"
    >
  </label>
</template>

<style scoped>
.hue-range {
  --range-fill: 0;
}
.hue-range::-webkit-slider-runnable-track {
  background: linear-gradient(to right, #f00, #ff0, #0f0, #0ff, #00f, #f0f, #f00);
}
.hue-range::-moz-range-track {
  background: linear-gradient(to right, #f00, #ff0, #0f0, #0ff, #00f, #f0f, #f00);
}
</style>
