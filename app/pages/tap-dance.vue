<script setup lang="ts">
import { decodeKeycode } from '~/lib/keycodes'
import type { ArgosTapDance, ArgosTapDanceActions } from '~/lib/protocol/argos'

const actions = [
  { key: 'onTap', label: 'Tap' },
  { key: 'onHold', label: 'Hold' },
  { key: 'onDoubleTap', label: 'Double tap' },
  { key: 'onTapHold', label: 'Tap, then hold' },
] as const
const emptyDance: ArgosTapDance = { onTap: 0, onHold: 0, onDoubleTap: 0, onTapHold: 0, tappingTerm: 0 }

const { session, status } = useKeyboard()
const toast = useToast()
const slots = ref<ArgosTapDance[]>([])
const selected = ref(0)
const draft = ref({ ...emptyDance })
const term = ref<number | null>(0)
const loading = ref(false)
const saving = ref(false)
const picker = ref<keyof ArgosTapDanceActions>('onTap')
const pickerOpen = ref(false)
const clearOpen = ref(false)
const current = computed(() => slots.value[selected.value])
const busy = computed(() => saving.value || status.value !== 'connected')
const canClear = computed(() => !busy.value && current.value != null && slotState(current.value) !== 'Empty')
const validTerm = computed(() => term.value !== null && Number.isInteger(term.value) && term.value >= 0 && term.value <= 65535)
const canWrite = computed(() => !busy.value && validTerm.value)

watch(session, async (s, _, onCleanup) => {
  let cancelled = false
  onCleanup(() => { cancelled = true })
  slots.value = []
  pickerOpen.value = clearOpen.value = false
  loading.value = false
  if (!s?.argos || !s.info.argos) return
  loading.value = true
  try {
    const entries: ArgosTapDance[] = []
    for (let i = 0; i < s.info.argos.tapDanceCount; i++) {
      entries.push(await s.argos.getTapDance(i))
      if (cancelled) return
    }
    slots.value = entries
    selectSlot(0)
  } catch (e) {
    if (!cancelled) toast.add({ title: 'Could not read tap dances', description: String(e), color: 'error' })
  } finally {
    if (!cancelled) loading.value = false
  }
}, { immediate: true })

function slotState(dance: ArgosTapDance) {
  if (actions.some(({ key }) => dance[key] !== 0)) return 'Configured'
  return dance.tappingTerm ? 'Term only' : 'Empty'
}

function selectSlot(index: number) {
  selected.value = index
  const dance = current.value
  if (!dance) return
  draft.value = { ...dance }
  term.value = dance.tappingTerm
}

function editCode(key: keyof ArgosTapDanceActions) {
  picker.value = key
  pickerOpen.value = true
}

function setCode(code: number) {
  draft.value[picker.value] = code
  pickerOpen.value = false
}

async function writeDance(clear = false) {
  const s = session.value
  const index = selected.value
  const wanted = clear ? emptyDance : term.value === null ? null : { ...draft.value, tappingTerm: term.value }
  if (!s?.argos || !wanted || (clear ? !canClear.value : !canWrite.value)) return
  saving.value = true
  try {
    await s.argos.setTapDance(index, wanted)
    const stored = await s.argos.getTapDance(index)
    if (session.value !== s) return
    slots.value[index] = stored
    selectSlot(index)
    clearOpen.value = false
    if (actions.some(({ key }) => stored[key] !== wanted[key]) || stored.tappingTerm !== wanted.tappingTerm) {
      toast.add({ title: 'The keyboard stored a different tap dance', description: 'The editor shows what the keyboard returned.', color: 'warning' })
    } else {
      toast.add({ title: clear ? `TD(${index}) cleared` : `TD(${index}) written`, color: 'success' })
    }
  } catch (e) {
    if (session.value === s) toast.add({ title: 'Could not write the tap dance', description: String(e), color: 'error' })
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <section v-if="session" class="mx-auto max-w-6xl space-y-5">
    <header class="space-y-1">
      <h1 class="text-2xl font-semibold text-balance">Tap dance</h1>
      <p class="text-muted text-pretty">Give one key different actions for taps and holds. Writes are saved immediately to the keyboard.</p>
    </header>

    <UAlert v-if="!session.argos" color="warning" title="Tap dance requires Argos firmware" />
    <p v-else-if="loading" role="status" class="text-muted">Reading tap dance slots…</p>
    <div v-else-if="current" class="grid gap-4 md:grid-cols-[16rem_minmax(0,1fr)]">
      <UCard>
        <template #header><h2 class="font-semibold">Slots ({{ slots.length }})</h2></template>
        <div class="max-h-60 space-y-1 overflow-y-auto md:max-h-96">
          <UButton
            v-for="(dance, index) in slots"
            :key="index"
            :variant="selected === index ? 'soft' : 'ghost'"
            :color="selected === index ? 'primary' : 'neutral'"
            :aria-pressed="selected === index"
            :disabled="saving"
            class="w-full justify-between text-left"
            @click="selectSlot(index)"
          >
            <code class="tabular-nums">TD({{ index }})</code>
            <UBadge size="sm" variant="subtle" :color="slotState(dance) === 'Configured' ? 'success' : 'neutral'">
              {{ slotState(dance) }}
            </UBadge>
          </UButton>
        </div>
      </UCard>

      <UCard>
        <template #header><h2 class="font-semibold">Tap dance <code>TD({{ selected }})</code></h2></template>
        <fieldset :disabled="busy" class="space-y-4">
          <p class="text-sm text-muted">Assign <code>TD({{ selected }})</code> to a key in the <NuxtLink class="text-primary underline" to="/keymap">keymap</NuxtLink> to use this dance.</p>
          <div class="flex flex-wrap gap-x-4 gap-y-3">
            <div v-for="{ key, label } in actions" :key="key" class="space-y-1">
              <p class="text-sm font-medium">{{ label }}</p>
              <UButton
                variant="outline"
                color="neutral"
                :aria-label="`${label}: ${draft[key] ? decodeKeycode(draft[key]).text : 'None'}`"
                @click="editCode(key)"
              >
                <code>{{ draft[key] ? decodeKeycode(draft[key]).text : 'None' }}</code>
              </UButton>
            </div>
          </div>
          <UFormField label="Tapping term (ms)" description="Use 0 for the firmware’s default tapping term." :error="validTerm ? undefined : 'Enter a whole number from 0 to 65,535.'">
            <UInputNumber v-model="term" :min="0" :max="65535" disable-wheel-change class="w-36 tabular-nums" />
          </UFormField>
          <div class="flex flex-wrap gap-2">
            <UButton :disabled="!canWrite" :loading="saving && !clearOpen" @click="writeDance()">Write tap dance to keyboard</UButton>
            <UButton :disabled="!canClear" variant="ghost" color="error" @click="clearOpen = true">Clear tap dance</UButton>
          </div>
        </fieldset>
      </UCard>
    </div>
    <p v-else class="text-muted">No tap dance slots were loaded.</p>

    <UModal v-model:open="pickerOpen" :title="`Choose action: ${actions.find(action => action.key === picker)?.label}`" description="Select a QMK keycode, or use KC_NO for no action.">
      <template #body>
        <KeycodePicker :model-value="draft[picker]" :layer-count="session.info.layerCount" @update:model-value="setCode" />
      </template>
    </UModal>
    <UModal v-model:open="clearOpen" :title="`Clear TD(${selected})?`" :dismissible="!saving" :close="false" description="This removes all actions and the custom tapping term immediately. Existing keymap assignments are unchanged.">
      <template #footer>
        <UButton :disabled="saving" variant="ghost" color="neutral" @click="clearOpen = false">Cancel</UButton>
        <UButton :loading="saving" color="error" @click="writeDance(true)">Clear tap dance</UButton>
      </template>
    </UModal>
  </section>
</template>
