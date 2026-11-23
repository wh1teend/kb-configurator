<script setup lang="ts">
import { hex, parseKeycode } from '~/lib/keycodes'
import { parseMacroBuffer, serializeMacros, type MacroAction } from '~/utils/macros'

const { session, status } = useKeyboard()
const toast = useToast()
const labels = { text: 'Text', tap: 'Tap', down: 'Key down', up: 'Key up', delay: 'Delay (ms)', raw: 'Raw bytes' }
const addKinds = ['text', 'tap', 'down', 'up', 'delay'] as const

type Row = { id: number; action: MacroAction }
let nextId = 0
const slots = ref<Row[][]>([])
const selected = ref(0)
const trigger = computed(() => `QK_MACRO_${selected.value}`)
const active = computed(() => slots.value[selected.value] ?? [])
const slotOptions = computed(() => slots.value.map((_, value) => ({ label: `Macro ${value}`, value })))
const baseline = shallowRef<Uint8Array | null>(null)
const capacity = ref(0)
const interrupted = ref(false)
const loading = ref(false)
const saving = ref(false)
const loadError = ref('')
const confirmOpen = ref(false)

const pickerOpen = ref(false)
const keyRow = ref<Row>()
const keyTrigger = shallowRef<HTMLElement>()
const keycode = computed(() => {
  const action = keyRow.value?.action
  return action && 'keycode' in action ? action.keycode : undefined
})
const pickerError = ref('')

const encoded = computed(() => {
  try {
    return { bytes: serializeMacros(slots.value.map(rows => rows.map(row => row.action))) }
  } catch (error) {
    return { error: (error as Error).message }
  }
})
const changed = computed(() => {
  const bytes = encoded.value.bytes
  const previous = baseline.value
  return !!(bytes && previous && (bytes.length !== previous.length || bytes.some((byte, i) => byte !== previous[i])))
})
const usableCapacity = computed(() => Math.max(0, capacity.value - 1))
const tooLarge = computed(() => (encoded.value.bytes?.length ?? 0) > usableCapacity.value)
const cannotSave = computed(() => status.value !== 'connected' || saving.value || loading.value || !baseline.value
  || !encoded.value.bytes || tooLarge.value || (!changed.value && !interrupted.value))

watch(session, async (keyboard, _, onCleanup) => {
  let current = true
  onCleanup(() => { current = false })
  loading.value = !!keyboard
  saving.value = false
  loadError.value = ''
  interrupted.value = false
  baseline.value = null
  slots.value = []
  selected.value = 0
  confirmOpen.value = false
  pickerOpen.value = false
  if (!keyboard) return

  try {
    const count = await keyboard.via.getMacroCount()
    if (!current) return
    const size = await keyboard.via.getMacroBufferSize()
    if (!current) return
    // ViaClient splits the full read into 28-byte HID payloads.
    const bytes = await keyboard.via.getMacroBuffer(0, size)
    if (!current) return
    const { macros, used } = parseMacroBuffer(bytes, count)
    slots.value = macros.map(actions => actions.map(action => ({ id: nextId++, action })))
    capacity.value = size
    baseline.value = bytes.subarray(0, used)
    interrupted.value = Boolean(bytes.at(-1))
  } catch (error) {
    if (!current) return
    loadError.value = error instanceof Error ? error.message : String(error)
    toast.add({ title: 'Could not read macros', description: loadError.value, color: 'error' })
  } finally {
    if (current) loading.value = false
  }
}, { immediate: true })

function add(kind: typeof addKinds[number]) {
  const action: MacroAction = kind === 'text' ? { kind, text: '' }
    : kind === 'delay' ? { kind, ms: 50 }
      : { kind, keycode: 0x04 }
  const index = active.value.findIndex(({ action }) => 'endsMacro' in action && action.endsMacro)
  active.value.splice(index < 0 ? active.value.length : index, 0, { id: nextId++, action })
}

function move(index: number, direction: -1 | 1) {
  const rows = active.value
  const destination = index + direction
  const row = rows[index]
  const neighbor = rows[destination]
  if (!row || !neighbor) return
  rows[index] = neighbor
  rows[destination] = row
}

function pickKey(row: Row, event: MouseEvent) {
  keyRow.value = row
  keyTrigger.value = event.currentTarget instanceof HTMLElement ? event.currentTarget : undefined
  pickerError.value = ''
  pickerOpen.value = true
}

function setKey(code: number) {
  const row = keyRow.value
  if (!row || !('keycode' in row.action)) return
  if (code < 1 || code > 0xff) {
    pickerError.value = `${hex(code)} cannot be used here. Choose a keycode from 0x01 to 0xFF.`
    return
  }
  row.action = { kind: row.action.kind, keycode: code }
  pickerOpen.value = false
}

async function save() {
  const keyboard = session.value
  const bytes = encoded.value.bytes
  if (!keyboard || !bytes || cannotSave.value) return
  saving.value = true
  confirmOpen.value = false
  try {
    await keyboard.via.writeMacros(bytes)
    if (session.value !== keyboard) return
    interrupted.value = false
    baseline.value = bytes
    toast.add({ title: 'Macros saved to keyboard', color: 'success' })
  } catch (error) {
    if (session.value !== keyboard) return
    toast.add({ title: 'Could not save macros', description: error instanceof Error ? error.message : String(error), color: 'error' })
  } finally {
    if (session.value === keyboard) saving.value = false
  }
}
</script>

<template>
  <section v-if="session" class="mx-auto max-w-4xl space-y-5">
    <header class="space-y-1">
      <h1 class="text-2xl font-semibold text-balance">Macros</h1>
      <p class="text-muted text-pretty">Build a sequence of actions, then save it to keyboard memory.</p>
    </header>

    <p v-if="loading" role="status" class="text-sm text-muted">Reading macro memory…</p>
    <UAlert v-else-if="loadError" color="error" title="Could not read macro memory" :description="loadError" />
    <p v-else-if="slots.length === 0" class="text-muted">This keyboard reports no macro slots.</p>
    <template v-else>
      <UAlert
        v-if="interrupted"
        color="warning"
        icon="i-lucide-triangle-alert"
        title="A previous write was interrupted"
        description="These macros may be incomplete and are disabled on the keyboard. Review the contents before saving again."
      />
      <UCard>
        <template #header>
          <div class="flex flex-wrap items-end gap-3">
            <UFormField label="Macro slot">
              <USelect v-model="selected" :items="slotOptions" :disabled="saving" class="w-36" />
            </UFormField>
            <p class="pb-2 text-sm text-muted">
              Trigger: <code class="text-default">{{ trigger }}</code> ({{ hex(parseKeycode(trigger)) }})
            </p>
          </div>
        </template>

        <fieldset :disabled="saving" class="space-y-4">
          <legend class="mb-2 font-medium">Actions</legend>
          <p v-if="!active.length" class="text-sm text-muted">This macro is empty. Add an action to get started.</p>
          <ol v-else class="divide-y divide-default">
            <li
              v-for="(row, index) in active"
              :key="row.id"
              class="grid items-start gap-x-3 gap-y-2 py-3 first:pt-0 last:pb-0 sm:grid-cols-[7rem_minmax(0,1fr)_auto]"
            >
              <div class="flex items-center gap-2 text-sm font-medium sm:min-h-8">
                <span aria-hidden="true" class="text-muted tabular-nums">{{ index + 1 }}.</span>
                {{ labels[row.action.kind] }}
              </div>
              <MacroActionInput
                v-model="row.action"
                :label="labels[row.action.kind]"
                :position="index + 1"
                @pick-key="pickKey(row, $event)"
              />
              <div class="flex gap-1">
                <UButton
                  icon="i-lucide-arrow-up" size="sm" color="neutral" variant="ghost"
                  :aria-label="`Move action ${index + 1} up`" :disabled="index === 0"
                  @click="move(index, -1)"
                />
                <UButton
                  icon="i-lucide-arrow-down" size="sm" color="neutral" variant="ghost"
                  :aria-label="`Move action ${index + 1} down`" :disabled="index === active.length - 1"
                  @click="move(index, 1)"
                />
                <UButton
                  icon="i-lucide-trash-2" size="sm" color="neutral" variant="ghost"
                  :aria-label="`Remove action ${index + 1}`" @click="active.splice(index, 1)"
                />
              </div>
            </li>
          </ol>
          <div class="flex flex-wrap gap-2">
            <UButton v-for="kind in addKinds" :key="kind" color="neutral" variant="outline" size="sm" icon="i-lucide-plus" @click="add(kind)">
              Add {{ kind === 'delay' ? 'delay' : labels[kind].toLowerCase() }}
            </UButton>
          </div>
        </fieldset>

        <template #footer>
          <div class="flex flex-wrap items-center justify-between gap-3">
            <div class="space-y-1 text-sm">
              <p class="text-muted tabular-nums" :class="tooLarge ? 'text-error' : ''">
                {{ encoded.bytes?.length ?? '—' }} / {{ usableCapacity }} bytes across all macros
              </p>
              <p v-if="encoded.error" role="alert" class="text-error">{{ encoded.error }}</p>
              <p v-else-if="tooLarge" role="alert" class="text-error">Remove actions or shorten text to fit the keyboard buffer.</p>
              <p v-else class="text-muted">One byte is reserved for the write marker.</p>
            </div>
            <UModal
              v-model:open="confirmOpen"
              title="Save all macros to keyboard?"
              description="This replaces the entire macro buffer in keyboard memory. Keep the keyboard connected until the write finishes."
            >
              <UButton icon="i-lucide-save" :disabled="cannotSave" :loading="saving">Save macros</UButton>
              <template #footer>
                <UButton variant="ghost" color="neutral" @click="confirmOpen = false">Cancel</UButton>
                <UButton :disabled="cannotSave" @click="save">Replace macro buffer</UButton>
              </template>
            </UModal>
          </div>
        </template>
      </UCard>
    </template>

    <UModal
      v-model:open="pickerOpen"
      title="Choose a macro keycode"
      description="This firmware's macro actions support 8-bit keycodes only. Use separate key-down and key-up actions for modifiers."
      :content="{ onCloseAutoFocus: event => { event.preventDefault(); keyTrigger?.focus() } }"
    >
      <template #body>
        <p v-if="pickerError" role="alert" class="mb-3 text-sm text-error">{{ pickerError }}</p>
        <KeycodePicker :model-value="keycode" :layer-count="session.info.layerCount" @update:model-value="setKey" />
      </template>
    </UModal>
  </section>
</template>
