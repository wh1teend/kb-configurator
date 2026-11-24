<script setup lang="ts">
import { Field, FieldDescription, FieldLabel } from '~/components/ui/field'
import { Slider } from '~/components/ui/slider'

defineProps<{
  label: string
  description?: string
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
  <Field
    class="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-2 @sm:grid-cols-[minmax(0,2fr)_minmax(0,3fr)_minmax(3.5rem,max-content)]"
    :data-disabled="disabled || undefined"
    :aria-describedby="description ? `${id}-description` : undefined"
  >
    <FieldLabel :id="id" class="col-span-2 @sm:col-span-1">{{ label }}</FieldLabel>
    <Slider
      :min="min"
      :max="max"
      :step="step || 1"
      :model-value="[value]"
      :thumb-labelledby="id"
      :thumb-value-text="`${value}${unit ? ` ${unit}` : ''}`"
      :disabled="disabled"
      @update:model-value="values => { if (values?.[0] !== undefined) emit('change', values[0]) }"
    />
    <span class="whitespace-nowrap text-end font-mono tabular-nums" aria-hidden="true">{{ value }}{{ unit ? ` ${unit}` : '' }}</span>
    <FieldDescription v-if="description" :id="`${id}-description`" class="col-span-full max-w-prose text-pretty">{{ description }}</FieldDescription>
  </Field>
</template>
