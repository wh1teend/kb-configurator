<script setup lang="ts">
import { RotateCcw } from '@lucide/vue'
import { Alert, AlertDescription } from '~/components/ui/alert'
import { Button } from '~/components/ui/button'
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '~/components/ui/card'
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from '~/components/ui/field'
import { Input } from '~/components/ui/input'
import { Separator } from '~/components/ui/separator'
import { Skeleton } from '~/components/ui/skeleton'
import { Switch } from '~/components/ui/switch'
import { TapHoldFeature, type TapHoldGlobal, type TapHoldInfo } from '~/lib/protocol/tapHold'

const props = defineProps<{ blocked: boolean }>()
const { session, status } = useKeyboard()
const { t } = useI18n()
const { confirm } = useConfirm()
const { notify } = useNotify()
const { invalidate: invalidateOverrides } = useTapHoldOverrides()
const { register } = useCommands()
const busy = ref(false)
const blocked = computed(() => props.blocked || busy.value)
const { pending, change, flushWrites } = useSettingWrites(blocked)
const settings = ref<TapHoldGlobal | null>(null)
const info = shallowRef<TapHoldInfo | null>(null)
const readError = ref<string | null>(null)
const terms = [
  { key: 'tappingTerm', mask: TapHoldFeature.TappingTerm },
  { key: 'quickTapTerm', mask: TapHoldFeature.QuickTapTerm },
  { key: 'flowTapTerm', mask: TapHoldFeature.FlowTap },
] as const
type Term = typeof terms[number]['key']
const draft = reactive<Record<Term, string | number>>({ tappingTerm: '', quickTapTerm: '', flowTapTerm: '' })
const invalid = reactive(new Set<Term>())
const flags = [
  { key: 'chordalHold', mask: TapHoldFeature.ChordalHold },
  { key: 'permissiveHold', mask: TapHoldFeature.PermissiveHold },
  { key: 'holdOnOtherKeyPress', mask: TapHoldFeature.HoldOnOtherKeyPress },
  { key: 'flowTap', mask: TapHoldFeature.FlowTap },
] as const
const id = useId()
let revision = 0

function supports(feature: TapHoldFeature) {
  return !!((info.value?.supported ?? 0) & feature)
}

async function load() {
  const request = ++revision
  const client = session.value?.tapHold
  settings.value = null
  info.value = null
  readError.value = null
  invalid.clear()
  if (!client || status.value !== 'connected') return
  try {
    const capabilities = await client.info()
    const global = await client.getGlobal()
    if (revision !== request) return
    info.value = capabilities
    settings.value = global
  } catch (error) {
    if (revision === request) readError.value = error instanceof Error ? error.message : String(error)
  }
}

watch([session, status], load, { immediate: true })
for (const { key } of terms) watch(() => settings.value?.[key], value => { draft[key] = value ?? '' })
onBeforeUnmount(() => { revision++; void flushWrites() })

function write<K extends keyof TapHoldGlobal>(key: K, value: TapHoldGlobal[K]) {
  const client = session.value?.tapHold
  const current = settings.value
  if (!client || !current) return
  const config = { ...current, [key]: value }
  change('global', current, key, value, () => client.setGlobal(config))
}

function commitTerm(key: Term, event: Event) {
  const current = settings.value
  if (!current) return
  const input = event.target as HTMLInputElement
  if (!input.validity.valid) {
    invalid.add(key)
    draft[key] = current[key]
    input.value = String(current[key])
    return
  }
  write(key, input.valueAsNumber)
}

async function resetOverrides() {
  const active = session.value
  const client = active?.tapHold
  if (!client || !settings.value || blocked.value) return
  const accepted = await confirm({
    title: t('settings.typing.resetTitle'),
    message: t('settings.typing.resetMessage'),
    confirmLabel: t('settings.typing.reset'),
    danger: true,
  })
  if (!accepted || active !== session.value || blocked.value) return
  busy.value = true
  try {
    await flushWrites()
    if (active !== session.value || status.value !== 'connected') return
    await client.resetKeys()
    if (active === session.value) {
      invalidateOverrides()
      notify.success(t('settings.typing.resetDone'))
    }
  } catch (error) {
    if (active === session.value) notify.error(t('settings.typing.resetError', { error: error instanceof Error ? error.message : String(error) }))
  } finally {
    busy.value = false
  }
}

register(() => [{
  id: 'settings.reset-tap-hold', group: 'actions', label: t('settings.typing.reset'),
  keywords: [t('settings.typing.title'), 'tap-hold', 'Mod-Tap'],
  disabled: blocked.value || !settings.value, run: resetOverrides,
}])

defineExpose({ busy, flushWrites, load })
</script>

<template>
  <Card role="region" :aria-labelledby="`${id}-heading`">
    <CardHeader>
      <CardTitle><h2 :id="`${id}-heading`">{{ t('settings.typing.title') }}</h2></CardTitle>
      <CardDescription>{{ t('settings.typing.description') }}</CardDescription>
    </CardHeader>
    <CardContent class="flex flex-col gap-4">
      <Alert v-if="readError !== null" variant="destructive">
        <AlertDescription>{{ t('settings.typing.readError', { error: readError }) }}</AlertDescription>
      </Alert>
      <Skeleton v-else-if="!settings" role="status" class="h-48" :aria-label="t('settings.typing.loading')" />
      <template v-else>
        <FieldGroup class="gap-3">
          <template v-for="{ key, mask } in terms" :key="key">
            <Field v-if="supports(mask)" orientation="horizontal" :data-invalid="invalid.has(key) || undefined" :data-disabled="blocked || pending.has('global') || undefined">
              <div class="flex min-w-0 flex-1 flex-col gap-1">
                <FieldLabel :for="`${id}-${key}`">{{ t(`settings.typing.${key}.label`, { unit: t('settings.milliseconds') }) }}</FieldLabel>
                <FieldDescription :id="`${id}-${key}-description`">{{ t(`settings.typing.${key}.description`) }}</FieldDescription>
                <FieldError v-if="invalid.has(key)" :id="`${id}-${key}-error`">{{ t('settings.typing.invalidTerm') }}</FieldError>
              </div>
              <Input
                :id="`${id}-${key}`" v-model="draft[key]" type="number" min="0" max="65535" step="1" required
                class="w-24 shrink-0 font-mono tabular-nums" :disabled="blocked || pending.has('global')"
                :aria-invalid="invalid.has(key) || undefined"
                :aria-describedby="`${id}-${key}-description${invalid.has(key) ? ` ${id}-${key}-error` : ''}`"
                @input="invalid.delete(key)" @change="commitTerm(key, $event)"
              />
            </Field>
          </template>
        </FieldGroup>
        <Separator />
        <FieldGroup class="gap-3">
          <template v-for="flag in flags" :key="flag.key">
            <Field v-if="supports(flag.mask)" orientation="horizontal" :data-disabled="blocked || pending.has('global') || undefined">
              <div class="flex min-w-0 flex-1 flex-col gap-1">
                <FieldLabel :for="`${id}-${flag.key}`">{{ t(`settings.typing.${flag.key}.label`) }}</FieldLabel>
                <FieldDescription :id="`${id}-${flag.key}-description`">{{ t(`settings.typing.${flag.key}.description`) }}</FieldDescription>
              </div>
              <Switch
                :id="`${id}-${flag.key}`" :aria-describedby="`${id}-${flag.key}-description`" :model-value="settings[flag.key]"
                :aria-label="t(`settings.typing.${flag.key}.label`)"
                :disabled="blocked || pending.has('global')" @update:model-value="write(flag.key, $event)"
              />
            </Field>
          </template>
        </FieldGroup>
      </template>
    </CardContent>
    <CardFooter v-if="settings">
      <Button type="button" variant="destructive" :disabled="blocked" @click="resetOverrides">
        <RotateCcw data-icon="inline-start" aria-hidden="true" />
        {{ t('settings.typing.reset') }}
      </Button>
    </CardFooter>
  </Card>
</template>
