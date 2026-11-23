<script setup lang="ts">
const props = defineProps<{
  initialValue: number
  label: string
  min: number
  max: number
  step: number
  slider?: boolean
  disabled?: boolean
  save: (value: number) => Promise<boolean>
}>()

const value = ref(props.initialValue)
let confirmed = props.initialValue
let submitted = props.initialValue
let writeId = 0
let timer: ReturnType<typeof setTimeout> | undefined
const disabled = computed(() => props.disabled || props.step <= 0 || props.max < props.min)

function update(next: unknown) {
  if (disabled.value || typeof next !== 'number' || !Number.isFinite(next)) return
  const lastStep = Math.floor((props.max - props.min) / props.step)
  const step = Math.max(0, Math.min(lastStep, Math.round((next - props.min) / props.step)))
  value.value = props.min + step * props.step
  clearTimeout(timer)
  timer = setTimeout(commit, 250)
}

async function commit() {
  clearTimeout(timer)
  timer = undefined
  const next = value.value
  if (disabled.value || next === submitted) return
  submitted = next
  const id = ++writeId
  if (await props.save(next)) {
    confirmed = next
  } else if (id === writeId) {
    submitted = confirmed
    if (value.value === next) value.value = confirmed
  }
}

// A committed input should still reach the device if the mode or route closes during the debounce.
onBeforeUnmount(() => {
  if (timer !== undefined) void commit()
})
</script>

<template>
  <div class="flex items-center gap-4">
    <USlider
      v-if="slider && step > 0 && min < max"
      :model-value="value"
      :min="min"
      :max="max"
      :step="step"
      :disabled="disabled"
      :aria-label="`${label} slider`"
      class="min-w-0 flex-1"
      @update:model-value="update"
    />
    <UInputNumber
      :model-value="value"
      :min="min"
      :max="max"
      :step="step > 0 ? step : 1"
      :disabled="disabled"
      :aria-label="label"
      disable-wheel-change
      class="w-32 shrink-0 tabular-nums"
      @update:model-value="update"
    />
  </div>
</template>
