<script setup lang="ts">
import type { LayoutKey } from '~/lib/keyboards'
import { decodeKeycode } from '~/lib/keycodes'
import type { ArgosCombo, ArgosComboDefinition } from '~/lib/protocol/argos'

const { session, layout, status } = useKeyboard()
const toast = useToast()
const slots = ref<ArgosCombo[]>([])
const selected = ref(0)
const draft = ref({ result: 0, keys: [] as number[] })
const loading = ref(false)
const saving = ref(false)
const picker = ref<number | null>(null)
const pickerOpen = ref(false)
const clearOpen = ref(false)
const showKeyboard = ref(false)
const layer = shallowRef<Uint16Array | null>(null)
const layerLoading = ref(false)
const capacity = computed(() => session.value?.info.argos?.comboKeyCount ?? 0)
const current = computed(() => slots.value[selected.value])
const busy = computed(() => loading.value || saving.value || status.value !== 'connected')
const triggerCount = computed(() => draft.value.keys.filter(Boolean).length)
const canWrite = computed(() => !busy.value && draft.value.result !== 0 && triggerCount.value >= 2)
const canClear = computed(() => !busy.value && current.value != null && slotState(current.value) !== 'Empty')
const keyboard = computed(() => layout.value && { ...layout.value, keys: layout.value.keys.filter(key => key.encoder === undefined) })
const legends = computed(() => new Map(keyboard.value?.keys.map(key => [position(key), decodeKeycode(layerCode(key) ?? 0)])))
const highlighted = computed(() => new Set(keyboard.value?.keys.flatMap(key => {
  const code = layerCode(key)
  return code && draft.value.keys.includes(code) ? [position(key)] : []
})))

watch(session, async (s, _, onCleanup) => {
  let cancelled = false
  onCleanup(() => { cancelled = true })
  slots.value = []
  layer.value = null
  layerLoading.value = false
  showKeyboard.value = false
  pickerOpen.value = clearOpen.value = false
  loading.value = false
  if (!s?.argos || !s.info.argos) return
  loading.value = true
  try {
    const entries: ArgosCombo[] = []
    for (let i = 0; i < s.info.argos.comboCount; i++) {
      entries.push(await s.argos.getCombo(i))
      if (cancelled) return
    }
    slots.value = entries
    selectSlot(0)
  } catch (e) {
    if (!cancelled) toast.add({ title: 'Could not read combos', description: String(e), color: 'error' })
  } finally {
    if (!cancelled) loading.value = false
  }
}, { immediate: true })

function slotState(combo: ArgosCombo) {
  if (!combo.result && !combo.keys.some(Boolean)) return 'Empty'
  if (!combo.result || !combo.keys[0] || !combo.keys[1]) return 'Incomplete'
  return combo.enabled ? 'Enabled' : 'Disabled'
}

function selectSlot(index: number) {
  selected.value = index
  if (current.value) draft.value = { result: current.value.result, keys: [...current.value.keys] }
}

function editCode(trigger: number | null) {
  picker.value = trigger
  pickerOpen.value = true
}

function setCode(code: number) {
  if (picker.value === null) draft.value.result = code
  else draft.value.keys[picker.value] = code
  pickerOpen.value = false
}

function position(key: LayoutKey) {
  return `${key.row},${key.col}`
}

function layerCode(key: LayoutKey) {
  const cols = session.value?.info.matrix?.cols
  return cols && layer.value?.[key.row * cols + key.col]
}

async function toggleKeyboard() {
  showKeyboard.value = !showKeyboard.value
  const s = session.value
  if (!showKeyboard.value || layer.value || layerLoading.value || !s?.info.matrix) return
  layerLoading.value = true
  try {
    const codes = await s.via.getLayer(0, s.info.matrix.rows, s.info.matrix.cols)
    if (session.value === s) layer.value = codes
  } catch (e) {
    if (session.value === s) {
      showKeyboard.value = false
      toast.add({ title: 'Could not read layer 0', description: String(e), color: 'error' })
    }
  } finally {
    if (session.value === s) layerLoading.value = false
  }
}

function toggleTrigger(key: LayoutKey) {
  if (busy.value) return
  const code = layerCode(key)
  if (!code) return
  const keys = draft.value.keys
  const existing = keys.indexOf(code)
  const target = existing >= 0 ? existing : keys.indexOf(0)
  if (target >= 0) keys[target] = existing >= 0 ? 0 : code
  else toast.add({ title: 'All trigger fields are filled', description: 'Remove a trigger before adding another.', color: 'warning' })
}

async function writeCombo(clear = false) {
  const s = session.value
  const index = selected.value
  const before = current.value
  if (!s?.argos || !before || (clear ? !canClear.value : !canWrite.value)) return
  const argos = s.argos
  const wanted: ArgosComboDefinition = clear ? { result: 0, keys: [] } : {
    result: draft.value.result,
    keys: draft.value.keys.filter(Boolean),
  }
  saving.value = true
  try {
    async function writeAndRead(combo: ArgosComboDefinition) {
      await argos.setCombo(index, combo)
      const stored = await argos.getCombo(index)
      if (session.value === s) slots.value[index] = stored
      return stored
    }

    let stored = before
    const shrinks = wanted.keys.length < stored.keys.filter(Boolean).length
    const moves = wanted.keys.some((code, i) => stored.keys.includes(code) && stored.keys[i] !== code)
    if (shrinks || moves) {
      // Argos compacts after each zero word and rejects a code already in another position.
      for (let remaining = stored.keys.filter(Boolean).length; remaining > 0 && session.value === s;) {
        stored = await writeAndRead({ result: clear ? 0 : before.result, keys: [] })
        const count = stored.keys.filter(Boolean).length
        if (count >= remaining) break
        remaining = count
      }
    }
    if (session.value !== s) return
    if (!clear || stored === before) stored = await writeAndRead(wanted)
    if (session.value !== s) return
    selectSlot(index)
    clearOpen.value = false
    if (stored.result !== wanted.result || stored.keys.some((code, i) => code !== (wanted.keys[i] ?? 0))) {
      toast.add({
        title: 'The keyboard stored a different combo',
        description: 'The editor shows what the keyboard returned. Argos may reject duplicate trigger keycodes.',
        color: 'warning',
      })
    } else {
      toast.add({ title: clear ? `Combo ${index} cleared` : `Combo ${index} written`, color: 'success' })
    }
  } catch (e) {
    if (session.value === s) toast.add({ title: 'Could not complete the combo write', description: String(e), color: 'error' })
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <section v-if="session" class="mx-auto max-w-6xl space-y-5">
    <header class="space-y-1">
      <h1 class="text-2xl font-semibold text-balance">Combos</h1>
      <p class="text-muted text-pretty">Press two or more trigger keys together to send one keycode. Writes are saved immediately to the keyboard.</p>
    </header>

    <UAlert v-if="!session.argos" color="warning" title="Combos require Argos firmware" />
    <p v-else-if="loading" role="status" class="text-muted">Reading combo slots…</p>
    <div v-else-if="current" class="grid gap-4 md:grid-cols-[16rem_minmax(0,1fr)]">
      <UCard>
        <template #header><h2 class="font-semibold">Slots ({{ slots.length }})</h2></template>
        <div class="max-h-60 space-y-1 overflow-y-auto md:max-h-96">
          <UButton
            v-for="(combo, index) in slots"
            :key="index"
            :variant="selected === index ? 'soft' : 'ghost'"
            :color="selected === index ? 'primary' : 'neutral'"
            :aria-pressed="selected === index"
            :disabled="saving"
            class="w-full justify-between text-left"
            @click="selectSlot(index)"
          >
            <span class="min-w-0 truncate tabular-nums">
              {{ index }}<template v-if="combo.result"> · <code>{{ decodeKeycode(combo.result).text }}</code></template>
            </span>
            <UBadge size="sm" variant="subtle" :color="slotState(combo) === 'Enabled' ? 'success' : 'neutral'">
              {{ slotState(combo) }}
            </UBadge>
          </UButton>
        </div>
      </UCard>

      <UCard>
        <template #header><h2 class="font-semibold tabular-nums">Combo {{ selected }}</h2></template>
        <fieldset :disabled="busy" class="space-y-4">
          <div class="flex flex-wrap gap-x-4 gap-y-3">
            <div class="space-y-1">
              <p class="text-sm font-medium">Result</p>
              <UButton variant="outline" color="neutral" :aria-label="`Result: ${draft.result ? decodeKeycode(draft.result).text : 'None'}`" @click="editCode(null)">
                <code>{{ draft.result ? decodeKeycode(draft.result).text : 'None' }}</code>
              </UButton>
            </div>
            <div v-for="number in capacity" :key="number" class="space-y-1">
              <p class="text-sm font-medium">Trigger {{ number }}</p>
              <UButton
                variant="outline"
                color="neutral"
                :aria-label="`Trigger ${number}: ${draft.keys[number - 1] ? decodeKeycode(draft.keys[number - 1]!).text : 'None'}`"
                @click="editCode(number - 1)"
              >
                <code>{{ draft.keys[number - 1] ? decodeKeycode(draft.keys[number - 1]!).text : 'None' }}</code>
              </UButton>
            </div>
          </div>
          <div v-if="keyboard && session.info.matrix" class="space-y-2">
            <UButton variant="ghost" color="neutral" icon="i-lucide-keyboard" :aria-expanded="showKeyboard" @click="toggleKeyboard">
              {{ showKeyboard ? 'Hide layer 0' : 'Pick triggers on layer 0' }}
            </UButton>
            <template v-if="showKeyboard">
              <p class="text-sm text-muted">Select a key to add or remove its keycode. Positions sharing a keycode are highlighted together.</p>
              <p v-if="layerLoading" role="status" class="text-sm text-muted">Reading layer 0…</p>
              <div v-else-if="layer" class="overflow-x-auto p-2">
                <KeyboardView :layout="keyboard" :legends="legends" :highlighted="highlighted" :unit="42" @select="toggleTrigger" />
              </div>
            </template>
          </div>
          <p v-if="triggerCount < 2 || !draft.result" class="text-sm text-muted">Choose a result and at least two triggers to write this combo.</p>
          <div class="flex flex-wrap gap-2">
            <UButton :disabled="!canWrite" :loading="saving && !clearOpen" @click="writeCombo()">Write combo to keyboard</UButton>
            <UButton :disabled="!canClear" variant="ghost" color="error" @click="clearOpen = true">Clear combo</UButton>
          </div>
        </fieldset>
      </UCard>
    </div>
    <p v-else class="text-muted">No combo slots were loaded.</p>

    <UModal v-model:open="pickerOpen" :title="picker === null ? 'Choose result' : `Choose trigger ${picker + 1}`" description="Select a QMK keycode, or use KC_NO to remove it.">
      <template #body>
        <KeycodePicker :model-value="picker === null ? draft.result : draft.keys[picker]" :layer-count="session.info.layerCount" @update:model-value="setCode" />
      </template>
    </UModal>
    <UModal v-model:open="clearOpen" :title="`Clear combo ${selected}?`" :dismissible="!saving" :close="false" description="This removes the result and all triggers from the keyboard immediately.">
      <template #footer>
        <UButton :disabled="saving" variant="ghost" color="neutral" @click="clearOpen = false">Cancel</UButton>
        <UButton :loading="saving" color="error" @click="writeCombo(true)">Clear combo</UButton>
      </template>
    </UModal>
  </section>
</template>
