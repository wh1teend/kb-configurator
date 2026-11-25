<script setup lang="ts">
import { encoderSharesPointerSpot, halfOptions, type Handedness, type HardwareConfig, type KeyboardModel, type PointerKind } from '~/lib/keyboards'
import { changeEncoderSide, encoderLocked, resolveHardware } from '~/lib/connectedHardware'
import { Checkbox } from '~/components/ui/checkbox'
import { Field, FieldGroup, FieldLabel, FieldLegend, FieldSet } from '~/components/ui/field'
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from '~/components/ui/select'

const { t } = useI18n()
const id = useId()

const props = withDefaults(defineProps<{
  board: KeyboardModel
  disabled?: boolean
  encoderCount?: number
  encoderDetected?: boolean
  requiredPointer?: { side: Handedness; kind?: Exclude<PointerKind, 'none'> }
}>(), { encoderDetected: undefined })
const hardware = defineModel<HardwareConfig>({ required: true })
const sides = ['left', 'right'] as const
type HalfOption = PointerKind | 'encoder'
const optionKeys: Record<HalfOption, string> = {
  none: 'common.none',
  trackball: 'shell.hardware.trackball',
  cirque: 'shell.hardware.cirque',
  procyon: 'shell.hardware.procyon',
  encoder: 'shell.hardware.encoder',
}
const sharesSpot = computed(() => encoderSharesPointerSpot(props.board))
const controlLabel = computed(() => t(sharesSpot.value ? 'shell.hardware.component' : 'shell.hardware.pointer'))
const options = computed(() => halfOptions(props.board))
const componentOptions = computed(() => {
  const required = props.requiredPointer
  const detectedOptions = required?.kind ? [required.kind] : options.value.filter(kind => kind !== 'none' && kind !== 'encoder')
  return {
    left: required?.side === 'left' ? detectedOptions : options.value,
    right: required?.side === 'right' ? detectedOptions : options.value,
  }
})

function selected(side: Handedness): HalfOption {
  const half = hardware.value[side]
  return sharesSpot.value && half.pointer === 'none' && half.encoder ? 'encoder' : half.pointer
}

function optionLocked(side: Handedness, option: HalfOption) {
  if (option === 'encoder' && props.encoderDetected === false) return true
  return sharesSpot.value && (option === 'encoder' || hardware.value[side].encoder)
    && option !== selected(side) && locked(side)
}

function changeComponent(side: Handedness, value: unknown) {
  const option = value as HalfOption
  if (props.disabled || !componentOptions.value[side].includes(option) || optionLocked(side, option)) return
  const config = hardware.value
  const next = sharesSpot.value ? changeEncoderSide(config, side, option === 'encoder', props.encoderCount, props.encoderDetected) : config
  const updated: HardwareConfig = { ...next, [side]: { ...next[side], pointer: option === 'encoder' ? 'none' : option } }
  // A freed spot may now be needed for an encoder the firmware already detected.
  hardware.value = sharesSpot.value && props.encoderDetected !== undefined
    ? resolveHardware(props.board, { encoderCount: props.encoderCount, encoders: props.encoderDetected, pointer: props.requiredPointer }, updated)
    : updated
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
    <FieldSet v-for="side in sides" :key="side" :disabled="disabled" class="min-w-0 gap-3 rounded-lg border px-3 pt-1 pb-3">
      <FieldLegend variant="label" class="mb-0 px-1">{{ t(`shell.hardware.${side}`) }}</FieldLegend>
      <FieldGroup class="gap-2">
        <Field class="min-w-0 gap-1">
          <FieldLabel :for="`${id}-${side}-pointer`">{{ controlLabel }}</FieldLabel>
          <Select
            :model-value="selected(side)"
            :disabled="disabled || (requiredPointer?.side === side && !!requiredPointer.kind)"
            @update:model-value="changeComponent(side, $event)"
          >
            <SelectTrigger
              :id="`${id}-${side}-pointer`"
              size="sm"
              class="w-full min-w-0"
              :title="requiredPointer?.side === side ? t('shell.hardware.detected') : undefined"
              :aria-label="t('shell.hardware.controlLabel', { control: controlLabel, half: t(`shell.hardware.${side}`) })"
            >
              <SelectValue>{{ t(optionKeys[selected(side)]) }}</SelectValue>
            </SelectTrigger>
            <SelectContent>
              <SelectGroup>
                <SelectItem v-for="option in componentOptions[side]" :key="option" :value="option" :disabled="optionLocked(side, option)">
                  {{ t(optionKeys[option]) }}
                </SelectItem>
              </SelectGroup>
            </SelectContent>
          </Select>
        </Field>
        <Field v-if="!sharesSpot" orientation="horizontal" class="gap-2" :data-disabled="disabled || locked(side)">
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
