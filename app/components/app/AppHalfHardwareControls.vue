<script setup lang="ts">
import { allowedPointers, type Handedness, type HardwareConfig, type KeyboardModel, type PointerKind } from '~/lib/keyboards'
import { changeEncoderSide, encoderLocked } from '~/lib/connectedHardware'
import { Checkbox } from '~/components/ui/checkbox'
import { Field, FieldGroup, FieldLabel, FieldLegend, FieldSet } from '~/components/ui/field'
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from '~/components/ui/select'

const { t } = useI18n()
const id = useId()

const props = defineProps<{
  board: KeyboardModel
  disabled?: boolean
  encoderCount?: number
  encoderDetected?: boolean
  requiredPointer?: { side: Handedness; kind?: Exclude<PointerKind, 'none'> }
}>()
const hardware = defineModel<HardwareConfig>({ required: true })
const sides = ['left', 'right'] as const
const pointerKeys: Record<PointerKind, string> = {
  none: 'common.none',
  trackball: 'shell.hardware.trackball',
  cirque: 'shell.hardware.cirque',
  procyon: 'shell.hardware.procyon',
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

function changePointer(side: Handedness, pointer: unknown) {
  if (pointerOptions.value[side].includes(pointer as PointerKind)) {
    hardware.value = { ...hardware.value, [side]: { ...hardware.value[side], pointer: pointer as PointerKind } }
  }
}

function locked(side: Handedness) {
  return encoderLocked(hardware.value, side, props.encoderCount, props.encoderDetected)
}

function changeEncoder(side: Handedness, value: boolean | 'indeterminate') {
  const checked = value === true
  hardware.value = changeEncoderSide(hardware.value, side, checked, props.encoderCount, props.encoderDetected)
}
</script>

<template>
  <div class="grid grid-cols-2 gap-3">
    <FieldSet v-for="side in sides" :key="side" :disabled="disabled" class="min-w-0 gap-3">
      <FieldLegend variant="label">{{ t(`shell.hardware.${side}`) }}</FieldLegend>
      <FieldGroup class="gap-2">
        <Field class="min-w-0 gap-1">
          <FieldLabel :for="`${id}-${side}-pointer`">{{ t('shell.hardware.pointer') }}</FieldLabel>
          <Select
            :model-value="hardware[side].pointer"
            :disabled="disabled || (requiredPointer?.side === side && !!requiredPointer.kind)"
            @update:model-value="changePointer(side, $event)"
          >
            <SelectTrigger
              :id="`${id}-${side}-pointer`"
              size="sm"
              class="w-full min-w-0"
              :title="requiredPointer?.side === side ? t('shell.hardware.detected') : undefined"
              :aria-label="t('shell.hardware.controlLabel', { control: t('shell.hardware.pointer'), half: t(`shell.hardware.${side}`) })"
            >
              <SelectValue>{{ t(pointerKeys[hardware[side].pointer]) }}</SelectValue>
            </SelectTrigger>
            <SelectContent>
              <SelectGroup>
                <SelectItem v-for="kind in pointerOptions[side]" :key="kind" :value="kind">{{ t(pointerKeys[kind]) }}</SelectItem>
              </SelectGroup>
            </SelectContent>
          </Select>
        </Field>
        <Field orientation="horizontal" class="gap-2" :data-disabled="disabled || locked(side)">
          <Checkbox
            :id="`${id}-${side}-encoder`"
            :aria-label="t('shell.hardware.controlLabel', { control: t('shell.hardware.encoder'), half: t(`shell.hardware.${side}`) })"
            :model-value="hardware[side].encoder"
            :disabled="disabled || locked(side)"
            @update:model-value="changeEncoder(side, $event)"
          />
          <FieldLabel :for="`${id}-${side}-encoder`">{{ t('shell.hardware.encoder') }}</FieldLabel>
        </Field>
      </FieldGroup>
    </FieldSet>
  </div>
</template>
