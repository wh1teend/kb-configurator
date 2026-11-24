<script setup lang="ts">
import { Field, FieldLabel } from '~/components/ui/field'
import { Slider } from '~/components/ui/slider'
import { cn } from '~/lib/utils'

defineProps<{ label: string; value: number; hue?: boolean; disabled?: boolean }>()
const emit = defineEmits<{ input: [value: number] }>()
const labelId = useId()
</script>

<template>
  <Field class="gap-1" :data-disabled="disabled">
    <div class="flex justify-between gap-2">
      <FieldLabel :id="labelId">{{ label }}</FieldLabel>
      <span aria-hidden="true" class="font-mono text-sm text-muted-foreground tabular-nums">{{ value }}</span>
    </div>
    <Slider
      :min="0" :max="255" :model-value="[value]" :thumb-labelledby="labelId" :disabled="disabled"
      :class="cn('min-h-4', hue && 'hue-slider')"
      @update:model-value="$event?.[0] !== undefined && emit('input', $event[0])"
    />
  </Field>
</template>

<style scoped>
.hue-slider :deep([data-slot='slider-track']) {
  background: linear-gradient(to right, #f00, #ff0, #0f0, #0ff, #00f, #f0f, #f00);
}
.hue-slider :deep([data-slot='slider-range']) {
  background: transparent;
}
</style>
