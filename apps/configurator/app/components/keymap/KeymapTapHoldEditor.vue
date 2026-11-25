<script setup lang="ts">
import { Timer } from '@lucide/vue'
import { Alert, AlertDescription } from '~/components/ui/alert'
import { Button } from '~/components/ui/button'
import { Field, FieldDescription, FieldGroup, FieldLabel } from '~/components/ui/field'
import { Input } from '~/components/ui/input'
import { Popover, PopoverContent, PopoverHeader, PopoverTitle, PopoverTrigger } from '~/components/ui/popover'
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from '~/components/ui/select'
import { Skeleton } from '~/components/ui/skeleton'
import { TapHoldFeature, type TapHoldKey } from '~/lib/protocol/tapHold'

const props = defineProps<{ slot: string; disabled: boolean }>()
const { t } = useI18n()
const { state, available, read, save } = useTapHoldOverrides()
const id = useId()
const open = ref(false)
const loading = ref(false)
const error = ref<'unavailable' | 'readError' | 'saveError'>()
const original = shallowRef<TapHoldKey>()
const draft = ref<TapHoldKey>()
const termMode = ref<'inherit' | 'custom'>('inherit')
const term = ref<number | string>('')
const options = [
  { key: 'permissiveHold', feature: TapHoldFeature.PermissiveHold },
  { key: 'holdOnOtherKeyPress', feature: TapHoldFeature.HoldOnOtherKeyPress },
  { key: 'chordalHold', feature: TapHoldFeature.ChordalHold },
] as const
const choices = ['inherit', 'on', 'off'] as const
const termModes = ['inherit', 'custom'] as const
const position = computed(() => /^([0-9]+),([0-9]+)$/.exec(props.slot))
const supported = computed(() => state.value?.info?.supported ?? 0)
const supportedOptions = computed(() => options.filter(({ feature }) => supported.value & feature))
const hasTerm = computed(() => !!(supported.value & TapHoldFeature.TappingTerm))
const busy = computed(() => props.disabled || state.value?.saving)
const termValue = computed(() => termMode.value === 'inherit' ? 0 : Number(term.value))
const termValid = computed(() => termMode.value === 'inherit'
  || (Number.isInteger(termValue.value) && termValue.value >= 1 && termValue.value <= 65_535))
const dirty = computed(() => !!draft.value && !!original.value && (
  (hasTerm.value && termValue.value !== original.value.tappingTerm)
  || supportedOptions.value.some(({ key }) => draft.value?.[key] !== original.value?.[key])
))

watch([open, state, position], async ([opened, cache, match], _, onCleanup) => {
  let active = true
  onCleanup(() => { active = false })
  error.value = undefined
  loading.value = false
  original.value = draft.value = undefined
  if (!opened || !cache || !match) return
  loading.value = true
  try {
    const key = await read(Number(match[1]), Number(match[2]))
    if (!active) return
    if (!key) {
      error.value = 'unavailable'
      return
    }
    original.value = key
    draft.value = { ...key }
    termMode.value = key.tappingTerm ? 'custom' : 'inherit'
    term.value = key.tappingTerm || ''
  } catch {
    if (active) error.value = 'readError'
  } finally {
    if (active) loading.value = false
  }
})

async function submit() {
  const key = draft.value
  const match = position.value
  if (busy.value || !key || !match || !dirty.value || (hasTerm.value && !termValid.value)) return
  error.value = undefined
  try {
    if (await save(Number(match[1]), Number(match[2]), {
      ...key,
      tappingTerm: hasTerm.value ? termValue.value : key.tappingTerm,
    })) open.value = false
  } catch {
    error.value = 'saveError'
  }
}
</script>

<template>
  <Popover v-if="available && position" v-model:open="open">
    <PopoverTrigger as-child>
      <Button type="button" variant="secondary" size="sm" class="h-auto min-h-7 w-full py-1 whitespace-normal" :disabled="disabled">
        <Timer aria-hidden="true" data-icon="inline-start" />
        {{ t('keymap.tapHold.title') }}
      </Button>
    </PopoverTrigger>
    <PopoverContent
      side="right" align="start" :side-offset="8" :aria-labelledby="`${id}-title`"
      class="max-h-(--reka-popover-content-available-height) w-80 max-w-[calc(100vw-2rem)] gap-3 overflow-y-auto p-4"
    >
      <PopoverHeader>
        <PopoverTitle :id="`${id}-title`">{{ t('keymap.tapHold.title') }}</PopoverTitle>
        <p class="text-xs text-muted-foreground">{{ t('keymap.tapHold.positionHint') }}</p>
      </PopoverHeader>
      <div v-if="loading" role="status">
        <span class="sr-only">{{ t('keymap.readingValue') }}</span>
        <Skeleton class="h-36 w-full" />
      </div>
      <Alert v-if="error" variant="destructive" role="alert">
        <AlertDescription>{{ t(`keymap.tapHold.${error}`) }}</AlertDescription>
      </Alert>
      <form v-if="draft" class="flex flex-col gap-4" @submit.prevent="submit">
        <FieldGroup class="gap-3">
          <Field v-if="hasTerm" class="gap-1.5" :data-invalid="!termValid || undefined">
            <FieldLabel :for="`${id}-term-mode`">{{ t('keymap.tapHold.tappingTerm') }}</FieldLabel>
            <div class="flex items-center gap-2">
              <Select v-model="termMode" :disabled="busy">
                <SelectTrigger :id="`${id}-term-mode`" class="min-w-0 flex-1">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    <SelectItem v-for="mode in termModes" :key="mode" :value="mode">
                      {{ t(`keymap.tapHold.${mode}`) }}
                    </SelectItem>
                  </SelectGroup>
                </SelectContent>
              </Select>
              <Input
                v-if="termMode === 'custom'" v-model="term" type="number" min="1" max="65535" step="1"
                :aria-label="t('keymap.tapHold.termValue')" :aria-invalid="!termValid || undefined"
                :aria-describedby="`${id}-term-hint`" :disabled="busy" class="w-24 shrink-0 font-mono"
              />
            </div>
            <FieldDescription v-if="termMode === 'custom'" :id="`${id}-term-hint`" class="text-xs">
              {{ t('keymap.tapHold.termHint') }}
            </FieldDescription>
          </Field>
          <Field v-for="{ key } in supportedOptions" :key="key" class="gap-1.5">
            <FieldLabel :for="`${id}-${key}`">{{ t(`keymap.tapHold.${key}`) }}</FieldLabel>
            <Select v-model="draft[key]" :disabled="busy">
              <SelectTrigger :id="`${id}-${key}`" class="w-full"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  <SelectItem v-for="choice in choices" :key="choice" :value="choice">
                    {{ t(`keymap.tapHold.${choice}`) }}
                  </SelectItem>
                </SelectGroup>
              </SelectContent>
            </Select>
          </Field>
        </FieldGroup>
        <Button type="submit" size="sm" class="self-end" :disabled="busy || !dirty || (hasTerm && !termValid)">
          {{ t(state?.saving ? 'keymap.tapHold.saving' : 'keymap.tapHold.save') }}
        </Button>
      </form>
    </PopoverContent>
  </Popover>
</template>
