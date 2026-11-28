<script setup lang="ts">
import { ArrowLeftIcon, ArrowRightIcon, CircleAlertIcon, TriangleAlertIcon } from '@lucide/vue'
import { Alert, AlertDescription } from '~/components/ui/alert'
import { Button } from '~/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader } from '~/components/ui/card'
import { Empty, EmptyHeader, EmptyTitle } from '~/components/ui/empty'
import { Field, FieldGroup, FieldLabel, FieldSet } from '~/components/ui/field'
import { Input } from '~/components/ui/input'
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from '~/components/ui/select'
import { Skeleton } from '~/components/ui/skeleton'
import { Textarea } from '~/components/ui/textarea'
import { hex, QK_MACRO, QK_MACRO_MAX } from '~/lib/keycodes'
import { keyLegend } from '~/lib/legends'
import { invalidateStoredMacros, readStoredMacros } from '~/lib/storedMacros'
import { MacroFormatError, MAX_MACRO_DELAY, parseMacroBuffer, serializeMacros, type MacroAction } from '~/utils/macros'

const props = defineProps<{ canAssign: boolean; activeTab: boolean }>()
const emit = defineEmits<{ assign: [code: number] }>()

const { session, status } = useKeyboard()
const { layerNames } = useKeymap()
const { language } = useKeyboardLanguage()
const { notify } = useNotify()
const { confirm } = useConfirm()
const { t } = useI18n()

const actions = ['down', 'up', 'tap', 'text', 'delay'] as const

type Row = { id: number; action: MacroAction }
let nextId = 0
const slots = ref<Row[][]>([])
const selected = ref(0)
const stepId = ref<number>()
const baseline = shallowRef<Uint8Array | null>(null)
const capacity = ref(0)
const interrupted = ref(false)
const loading = ref(false)
const saving = ref(false)
const loadError = shallowRef<{ cause: unknown }>()
const invalidKey = ref<string>()

const active = computed(() => slots.value[selected.value] ?? [])
const stepIndex = computed(() => active.value.findIndex(({ id }) => id === stepId.value))
const step = computed(() => active.value[stepIndex.value])
const keyStep = computed(() => {
  const action = step.value?.action
  return action && 'keycode' in action ? action : undefined
})
const unavailable = computed(() => saving.value || status.value !== 'connected')
const assignCode = computed(() => QK_MACRO + selected.value)
const assignDisabled = computed(() => unavailable.value || !props.canAssign || assignCode.value > QK_MACRO_MAX)
const incomplete = computed(() => slots.value.some(rows => rows.some(({ action }) =>
  ('keycode' in action && !action.keycode)
  || (action.kind === 'text' && !action.text.length)
  || (action.kind === 'delay' && Number.isNaN(action.ms)),
)))
const encoded = computed(() => {
  if (incomplete.value) return {}
  try {
    return { bytes: serializeMacros(slots.value.map(rows => rows.map(row => row.action))) }
  } catch (error) {
    return { error: { cause: error } }
  }
})
const fieldInvalid = computed(() => {
  const error = encoded.value.error?.cause
  if (!(error instanceof MacroFormatError)) return false
  const { issue } = error
  return (issue.code === 'asciiOnly' || issue.code === 'delay')
    && issue.slot === selected.value && issue.step === stepIndex.value + 1
})
const changed = computed(() => {
  const bytes = encoded.value.bytes
  const previous = baseline.value
  return !!(bytes && previous && (bytes.length !== previous.length || bytes.some((byte, i) => byte !== previous[i])))
})
const usableCapacity = computed(() => Math.max(0, capacity.value - 1))
const tooLarge = computed(() => (encoded.value.bytes?.length ?? 0) > usableCapacity.value)
const cannotSave = computed(() => unavailable.value || loading.value || !baseline.value
  || !encoded.value.bytes || tooLarge.value || (!changed.value && !interrupted.value))

let owner: typeof session.value = null
watch([session, status, () => props.activeTab], async ([keyboard, connection, visible], _, onCleanup) => {
  if (owner !== keyboard) {
    owner = keyboard
    saving.value = interrupted.value = false
    loadError.value = undefined
    baseline.value = null
    slots.value = []
    selected.value = 0
    selectStep()
  }
  loading.value = false
  if (!visible || connection !== 'connected' || !keyboard || baseline.value) return
  let cancelled = false
  onCleanup(() => { cancelled = true })
  loading.value = true
  loadError.value = undefined
  try {
    const stored = await readStoredMacros(keyboard)
    if (cancelled) return
    loadSteps(stored.macros)
    capacity.value = stored.capacity
    baseline.value = stored.bytes
    interrupted.value = stored.interrupted
  } catch (error) {
    if (cancelled) return
    loadError.value = { cause: error }
    notify.error(t('macros.readError', { error: formatError(error) }))
  } finally {
    if (!cancelled) loading.value = false
  }
}, { immediate: true })

watch(selected, () => selectStep())

function loadSteps(macros: MacroAction[][]) {
  slots.value = macros.map(actions => actions.map(action => ({ id: nextId++, action: { ...action } })))
  selectStep()
}

function selectStep(id?: number) {
  stepId.value = id
  invalidKey.value = undefined
}

function formatError(error: unknown) {
  if (error instanceof MacroFormatError) {
    const { code, ...values } = error.issue
    return t(`macros.format.${code}`, values)
  }
  return error instanceof Error ? error.message : String(error)
}

function summary(action: MacroAction) {
  if ('keycode' in action) return action.keycode ? keyLegend(action.keycode, language.value).label : '…'
  if (action.kind === 'text') return action.text ? JSON.stringify(action.text) : '…'
  if (action.kind === 'delay') return Number.isNaN(action.ms) ? '…' : t('macros.delaySummary', { ms: action.ms })
  return t('macros.bytesSummary', { count: action.bytes.length })
}

function endsMacro(action?: MacroAction) {
  return !!(action && 'endsMacro' in action && action.endsMacro)
}

function add(kind: typeof actions[number]) {
  const action: MacroAction = kind === 'text' ? { kind, text: '' }
    : kind === 'delay' ? { kind, ms: NaN }
      : { kind, keycode: 0 }
  const row = { id: nextId++, action }
  const last = active.value.at(-1)
  active.value.splice(active.value.length - Number(endsMacro(last?.action)), 0, row)
  selectStep(row.id)
}

function canMove(direction: -1 | 1) {
  const neighbor = active.value[stepIndex.value + direction]
  return !!(step.value && neighbor && !endsMacro(step.value.action) && !endsMacro(neighbor.action))
}

function move(direction: -1 | 1) {
  if (!canMove(direction)) return
  const index = stepIndex.value
  const rows = active.value
  const row = rows.splice(index, 1)[0]!
  rows.splice(index + direction, 0, row)
}

function deleteStep() {
  if (stepIndex.value < 0) return
  const index = stepIndex.value
  active.value.splice(index, 1)
  selectStep((active.value[index] ?? active.value.at(-1))?.id)
}

async function clearMacro() {
  const keyboard = session.value
  const index = selected.value
  if (!active.value.length) return
  if (await confirm({
    title: t('macros.clearTitle', { index }),
    message: t('macros.clearDescription'),
    confirmLabel: t('macros.clear'),
    danger: true,
    skipKey: 'macros.clear',
  }) && session.value === keyboard && selected.value === index) {
    slots.value[index] = []
    selectStep()
  }
}

function setKey(code: number) {
  if (!keyStep.value || unavailable.value) return
  if (!Number.isInteger(code) || code < 1 || code > 0xff) {
    invalidKey.value = hex(code)
    return
  }
  keyStep.value.keycode = code
  invalidKey.value = undefined
}

function setDelay(event: Event) {
  const row = step.value
  const ms = (event.target as HTMLInputElement).valueAsNumber
  if (row?.action.kind === 'delay' && row.action.ms !== ms) row.action = { kind: 'delay', ms }
}

async function save() {
  const keyboard = session.value
  const bytes = encoded.value.bytes
  if (!keyboard || !bytes || cannotSave.value) return
  saving.value = true
  invalidateStoredMacros(keyboard)
  try {
    await keyboard.via.writeMacros(bytes)
    if (session.value !== keyboard) return
    interrupted.value = false
    baseline.value = bytes
    // The wire format has no boundary between adjacent text steps.
    loadSteps(parseMacroBuffer(bytes, slots.value.length).macros)
    notify.success(t('macros.saved'))
  } catch (error) {
    if (session.value === keyboard) notify.error(t('macros.saveError', { error: formatError(error) }))
  } finally {
    if (session.value === keyboard) saving.value = false
  }
}

function assign() {
  if (!assignDisabled.value) emit('assign', assignCode.value)
}

defineExpose({ busy: saving })
</script>

<template>
  <section v-if="session" :aria-label="t('macros.title')" class="flex min-w-0 flex-col gap-4">
    <div v-if="loading" role="status" class="flex flex-col gap-2 text-sm text-muted-foreground">
      <p>{{ t('macros.loading') }}</p>
      <Skeleton class="h-8 w-48 max-w-full" aria-hidden="true" />
    </div>
    <Alert v-else-if="loadError" variant="destructive">
      <CircleAlertIcon aria-hidden="true" />
      <AlertDescription class="wrap-anywhere">{{ t('macros.readError', { error: formatError(loadError.cause) }) }}</AlertDescription>
    </Alert>
    <Empty v-else-if="!slots.length">
      <EmptyHeader><EmptyTitle>{{ t('macros.noSlots') }}</EmptyTitle></EmptyHeader>
    </Empty>
    <template v-else>
      <Alert v-if="interrupted">
        <TriangleAlertIcon aria-hidden="true" />
        <AlertDescription>{{ t('macros.interrupted') }}</AlertDescription>
      </Alert>
      <Card>
        <CardHeader>
          <CardDescription>{{ t('macros.slotCount', slots.length) }}</CardDescription>
        </CardHeader>
        <CardContent>
          <FieldSet :disabled="unavailable" class="min-w-0">
            <FieldGroup class="@container-normal/field-group flex-row flex-wrap items-end gap-2">
              <Field class="w-48 max-w-full">
                <FieldLabel id="macro-slot-label" for="macro-slot">{{ t('macros.slotLabel') }}</FieldLabel>
                <Select v-model="selected" :disabled="unavailable">
                  <SelectTrigger id="macro-slot" aria-labelledby="macro-slot-label" class="w-full">
                    <SelectValue>{{ t('macros.slotOption', { index: selected }) }}</SelectValue>
                  </SelectTrigger>
                  <SelectContent position="popper">
                    <SelectGroup>
                      <SelectItem v-for="(_, index) in slots" :key="index" :value="index">
                        {{ t('macros.slotOption', { index }) }}
                      </SelectItem>
                    </SelectGroup>
                  </SelectContent>
                </Select>
              </Field>
              <Button class="h-auto min-h-8 max-w-full whitespace-normal" :disabled="cannotSave" @click="save">
                {{ t(saving ? 'macros.saving' : incomplete ? 'macros.incomplete' : 'macros.save') }}
              </Button>
              <Button v-if="step" variant="destructive" @click="deleteStep">{{ t('macros.deleteStep') }}</Button>
              <Button v-if="active.length" variant="destructive" @click="clearMacro">{{ t('macros.clear') }}</Button>
              <i18n-t keypath="macros.trigger" tag="p" scope="global" class="self-end py-1.5 text-sm text-muted-foreground">
                <template #code><code class="font-mono">QK_MACRO_{{ selected }}</code></template>
              </i18n-t>
              <Button
                variant="outline"
                class="h-auto min-h-8 max-w-full whitespace-normal"
                :disabled="assignDisabled"
                :aria-describedby="!canAssign ? 'macro-assign-hint' : undefined"
                @click="assign"
              >
                {{ t('macros.assign') }}
              </Button>
            </FieldGroup>
            <p v-if="!canAssign" id="macro-assign-hint" class="text-sm text-pretty text-muted-foreground">
              {{ t('macros.assignHint') }}
            </p>

            <Empty v-if="!active.length" class="items-start p-0 text-left sm:p-0">
              <EmptyHeader class="items-start text-left"><EmptyTitle>{{ t('macros.empty') }}</EmptyTitle></EmptyHeader>
            </Empty>
            <div v-else class="flex flex-wrap items-center gap-2">
              <ol :aria-label="t('macros.steps')" class="flex min-w-0 flex-wrap gap-2">
                <li v-for="(row, index) in active" :key="row.id" class="min-w-0 max-w-full">
                  <Button
                    class="h-auto min-h-12 max-w-full flex-col gap-0 px-3 py-1.5 text-xs"
                    :variant="row.id === stepId ? 'default' : 'secondary'"
                    :aria-label="t('macros.step', {
                      index: index + 1, kind: t(`macros.stepKind.${row.action.kind}`), value: summary(row.action),
                    })"
                    :aria-pressed="row.id === stepId"
                    @click="selectStep(row.id)"
                  >
                    <span>{{ t(`macros.stepKind.${row.action.kind}`) }}</span>
                    <span class="w-full max-w-40 truncate font-mono tabular-nums">{{ summary(row.action) }}</span>
                  </Button>
                </li>
              </ol>
              <div v-if="step && active.length > 1" class="flex gap-1" role="group" :aria-label="t('macros.reorder')">
                <Button size="icon" variant="outline" :aria-label="t('macros.moveLeft')" :disabled="!canMove(-1)" @click="move(-1)">
                  <ArrowLeftIcon aria-hidden="true" />
                </Button>
                <Button size="icon" variant="outline" :aria-label="t('macros.moveRight')" :disabled="!canMove(1)" @click="move(1)">
                  <ArrowRightIcon aria-hidden="true" />
                </Button>
              </div>
            </div>

            <FieldGroup v-if="step?.action.kind === 'text'">
              <Field :data-invalid="fieldInvalid || undefined">
                <FieldLabel for="macro-text">{{ t('macros.textLabel') }}</FieldLabel>
                <Textarea
                  id="macro-text" :model-value="step.action.text" rows="1" class="max-w-80"
                  :aria-invalid="fieldInvalid || undefined" :aria-describedby="fieldInvalid ? 'macro-validation' : undefined"
                  :placeholder="t('macros.textPlaceholder')" @update:model-value="step.action.text = String($event)"
                />
              </Field>
            </FieldGroup>
            <FieldGroup v-else-if="step?.action.kind === 'delay'">
              <Field :data-invalid="fieldInvalid || undefined">
                <FieldLabel for="macro-delay">{{ t('macros.delayLabel') }}</FieldLabel>
                <Input
                  id="macro-delay" type="number" class="max-w-40 font-mono tabular-nums" min="0" :max="MAX_MACRO_DELAY" step="1"
                  :aria-invalid="fieldInvalid || undefined" :aria-describedby="fieldInvalid ? 'macro-validation' : undefined"
                  :model-value="Number.isNaN(step.action.ms) ? '' : step.action.ms" placeholder="50" @input="setDelay"
                />
              </Field>
            </FieldGroup>
            <i18n-t v-else-if="step?.action.kind === 'raw'" keypath="macros.preservedBytes" tag="p" scope="global" class="text-sm wrap-anywhere text-muted-foreground">
              <template #bytes><code class="font-mono">{{ Array.from(step.action.bytes, byte => byte.toString(16).padStart(2, '0')).join(' ') }}</code></template>
            </i18n-t>

            <div class="flex flex-wrap items-center gap-2" role="group" aria-labelledby="macro-add-action">
              <span id="macro-add-action" class="text-sm font-medium">{{ t('macros.addAction') }}</span>
              <Button v-for="kind in actions" :key="kind" variant="outline" @click="add(kind)">
                {{ t(`macros.action.${kind}`) }}
              </Button>
            </div>
            <Alert v-if="encoded.error || tooLarge" variant="destructive">
              <CircleAlertIcon aria-hidden="true" />
              <AlertDescription id="macro-validation" class="wrap-anywhere tabular-nums">
                {{ encoded.error
                  ? formatError(encoded.error.cause)
                  : t('macros.capacityError', { used: encoded.bytes?.length, capacity: usableCapacity }) }}
              </AlertDescription>
            </Alert>
          </FieldSet>
        </CardContent>
      </Card>

      <div v-if="keyStep" class="flex flex-col gap-2">
        <Alert v-if="invalidKey" variant="destructive">
          <CircleAlertIcon aria-hidden="true" />
          <AlertDescription>{{ t('macros.invalidKey', { keycode: invalidKey }) }}</AlertDescription>
        </Alert>
        <KbPicker
          :layer-count="session.info.layerCount"
          :layer-names="layerNames"
          :current="keyStep.keycode"
          :disabled="unavailable"
          @pick="setKey"
        />
      </div>
    </template>
  </section>
</template>
