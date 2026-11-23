<script setup lang="ts">
import { hex } from '~/lib/keycodes'
import { keyLegend } from '~/lib/legends'
import { MAX_MACRO_DELAY, parseMacroBuffer, serializeMacros, type MacroAction } from '~/utils/macros'

const { session, status } = useKeyboard()
const { layerNames } = useKeymap()
const { language } = useKeyboardLanguage()
const { notify } = useNotify()
const { confirm } = useConfirm()

const actions = [
  { kind: 'down', label: 'Key down' },
  { kind: 'up', label: 'Key up' },
  { kind: 'tap', label: 'Tap key' },
  { kind: 'text', label: 'Text' },
  { kind: 'delay', label: 'Delay' },
] as const
const stepLabels = { down: 'Down', up: 'Up', tap: 'Tap', text: 'Text', delay: 'Delay', raw: 'Raw bytes' }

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
const loadError = ref('')
const pickerError = ref('')

const active = computed(() => slots.value[selected.value] ?? [])
const stepIndex = computed(() => active.value.findIndex(({ id }) => id === stepId.value))
const step = computed(() => active.value[stepIndex.value])
const keyStep = computed(() => {
  const action = step.value?.action
  return action && 'keycode' in action ? action : undefined
})
const unavailable = computed(() => saving.value || status.value !== 'connected')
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
    return { error: error instanceof Error ? error.message : String(error) }
  }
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

watch(session, async (keyboard, _, onCleanup) => {
  let cancelled = false
  onCleanup(() => { cancelled = true })
  loading.value = !!keyboard
  saving.value = interrupted.value = false
  loadError.value = ''
  baseline.value = null
  slots.value = []
  selected.value = 0
  selectStep()
  if (!keyboard) return
  try {
    const count = await keyboard.via.getMacroCount()
    if (cancelled) return
    const size = await keyboard.via.getMacroBufferSize()
    if (cancelled) return
    const bytes = await keyboard.via.getMacroBuffer(0, size)
    if (cancelled) return
    const { macros, used } = parseMacroBuffer(bytes, count)
    loadSteps(macros)
    capacity.value = size
    baseline.value = bytes.subarray(0, used)
    interrupted.value = Boolean(bytes.at(-1))
  } catch (error) {
    if (cancelled) return
    loadError.value = `Could not read macros: ${String(error)}`
    notify.error(loadError.value)
  } finally {
    if (!cancelled) loading.value = false
  }
}, { immediate: true })

watch(selected, () => selectStep())

function loadSteps(macros: MacroAction[][]) {
  slots.value = macros.map(actions => actions.map(action => ({ id: nextId++, action })))
  selectStep()
}

function selectStep(id?: number) {
  stepId.value = id
  pickerError.value = ''
}

function summary(action: MacroAction) {
  if ('keycode' in action) return action.keycode ? keyLegend(action.keycode, language.value).label : '…'
  if (action.kind === 'text') return action.text ? JSON.stringify(action.text) : '…'
  if (action.kind === 'delay') return Number.isNaN(action.ms) ? '…' : `${action.ms}ms`
  return `${action.bytes.length} B`
}

function endsMacro(action?: MacroAction) {
  return !!(action && 'endsMacro' in action && action.endsMacro)
}

function add(kind: typeof actions[number]['kind']) {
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
    title: `Clear macro ${index}?`,
    message: 'This removes all its steps. Save to update the keyboard.',
    confirmLabel: 'Clear macro',
    danger: true,
  }) && session.value === keyboard && selected.value === index) {
    slots.value[index] = []
    selectStep()
  }
}

function setKey(code: number) {
  if (!keyStep.value || unavailable.value) return
  if (!Number.isInteger(code) || code < 1 || code > 0xff) {
    pickerError.value = `${hex(code)} cannot be used here. Choose an 8-bit keycode (0x01–0xFF).`
    return
  }
  keyStep.value.keycode = code
  pickerError.value = ''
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
  try {
    await keyboard.via.writeMacros(bytes)
    if (session.value !== keyboard) return
    interrupted.value = false
    baseline.value = bytes
    // The wire format has no boundary between adjacent text steps.
    loadSteps(parseMacroBuffer(bytes, slots.value.length).macros)
    notify.success('Macros saved to keyboard')
  } catch (error) {
    if (session.value === keyboard) notify.error(`Could not save macros: ${String(error)}`)
  } finally {
    if (session.value === keyboard) saving.value = false
  }
}
</script>

<template>
  <section v-if="session" aria-labelledby="macros-title" class="min-w-0 space-y-4">
    <p v-if="loading" role="status" class="text-sm text-base-content/75">Reading macro memory…</p>
    <p v-else-if="loadError" class="alert alert-error" role="alert">{{ loadError }}</p>
    <p v-else-if="!slots.length" class="text-sm text-base-content/75">This keyboard reports no macro slots.</p>
    <template v-else>
      <p v-if="interrupted" class="alert alert-warning" role="alert">
        A previous write was interrupted. The keyboard won’t run these macros until you review and save them again.
      </p>
      <div class="card bg-base-200 shadow-sm">
        <div class="card-body gap-2 p-5">
          <h1 id="macros-title" class="text-balance text-lg font-bold">Macros</h1>
          <fieldset :disabled="unavailable" class="min-w-0 space-y-4">
            <div class="flex flex-wrap items-center gap-2">
              <select v-model="selected" aria-label="Macro slot" class="select w-48 max-w-full border-transparent bg-base-content/10 font-semibold">
                <option v-for="(_, index) in slots" :key="index" :value="index">Macro {{ index }}</option>
              </select>
              <button type="button" class="btn" :class="{ 'btn-primary': !cannotSave }" :disabled="cannotSave" @click="save">
                {{ saving ? 'Saving…' : incomplete ? "Can't save now, editing steps!" : 'Save' }}
              </button>
              <button v-if="step" type="button" class="btn btn-error" @click="deleteStep">Delete step</button>
              <button v-if="active.length" type="button" class="btn btn-error" @click="clearMacro">Clear macro</button>
              <p class="px-1 text-sm text-base-content/75">Trigger: <code>QK_MACRO_{{ selected }}</code></p>
            </div>

            <p v-if="!active.length" class="text-sm text-base-content/75">This macro is empty.</p>
            <div v-else class="flex flex-wrap items-center gap-2">
              <ol aria-label="Macro steps" class="flex min-w-0 flex-wrap gap-2">
                <li v-for="(row, index) in active" :key="row.id" class="min-w-0 max-w-full">
                  <button
                    type="button"
                    class="btn h-auto min-h-12 max-w-full flex-col gap-0 px-3 py-1.5 text-xs"
                    :class="row.id === stepId ? 'btn-primary' : 'btn-soft'"
                    :aria-label="`Step ${index + 1}: ${stepLabels[row.action.kind]} ${summary(row.action)}`"
                    :aria-pressed="row.id === stepId"
                    @click="selectStep(row.id)"
                  >
                    <span>{{ stepLabels[row.action.kind] }}</span>
                    <span class="max-w-40 truncate tabular-nums">{{ summary(row.action) }}</span>
                  </button>
                </li>
              </ol>
              <div v-if="step && active.length > 1" class="join" role="group" aria-label="Reorder selected step">
                <button type="button" class="btn btn-sm btn-ghost join-item" aria-label="Move step left" :disabled="!canMove(-1)" @click="move(-1)">
                  <Icon name="lucide:arrow-left" class="size-4" aria-hidden="true" />
                </button>
                <button type="button" class="btn btn-sm btn-ghost join-item" aria-label="Move step right" :disabled="!canMove(1)" @click="move(1)">
                  <Icon name="lucide:arrow-right" class="size-4" aria-hidden="true" />
                </button>
              </div>
            </div>

            <label v-if="step?.action.kind === 'text'" class="flex flex-wrap items-center gap-2 text-sm font-semibold">
              Text to type
              <textarea v-model="step.action.text" rows="1" class="textarea w-full sm:w-80" placeholder="Type a message" />
            </label>
            <label v-else-if="step?.action.kind === 'delay'" class="flex flex-wrap items-center gap-2 text-sm font-semibold">
              Delay (ms)
              <input
                type="number" class="input w-40 tabular-nums" min="0" :max="MAX_MACRO_DELAY" step="1"
                :value="Number.isNaN(step.action.ms) ? '' : step.action.ms" placeholder="50" @input="setDelay"
              >
            </label>
            <p v-else-if="step?.action.kind === 'raw'" class="text-sm break-all text-base-content/75">
              Preserved bytes: <code>{{ Array.from(step.action.bytes, byte => byte.toString(16).padStart(2, '0')).join(' ') }}</code>
            </p>

            <div class="flex flex-wrap items-center gap-2" role="group" aria-label="Add action">
              <span class="flex h-10 items-center rounded-field border border-base-content/15 px-4 text-sm font-semibold">Add action:</span>
              <button v-for="{ kind, label } in actions" :key="kind" type="button" class="btn bg-base-content/10 hover:bg-base-content/20" @click="add(kind)">{{ label }}</button>
            </div>
            <p v-if="encoded.error" class="text-sm text-error" role="alert">{{ encoded.error }}</p>
            <p v-else-if="tooLarge" class="text-sm text-error tabular-nums" role="alert">
              Macros use {{ encoded.bytes?.length }} / {{ usableCapacity }} bytes. Remove steps or shorten text to fit.
            </p>
          </fieldset>
        </div>
      </div>

      <div v-if="keyStep">
        <p v-if="pickerError" class="mb-2 text-sm text-error" role="alert">{{ pickerError }}</p>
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
