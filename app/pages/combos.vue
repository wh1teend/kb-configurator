<script setup lang="ts">
import { keyLegend } from '~/lib/legends'
import { layoutEncoderIndices } from '~/lib/keyboards'
import type { ArgosCombo, ArgosComboDefinition } from '~/lib/protocol/argos'

const { session, layout, status } = useKeyboard()
const { layerNames, loadLayer, layers } = useKeymap()
const { language } = useKeyboardLanguage()
const { notify } = useNotify()
const { confirm } = useConfirm()

const slots = ref<ArgosCombo[]>([])
const selected = ref(-1)
const layer = ref(0)
const loading = ref(false)
const loadError = ref('')
const saving = ref(false)
const warning = ref('')
const picker = useTemplateRef<HTMLElement>('picker')
const emptyKeycodes = new Map<string, number>()

const info = computed(() => session.value?.info.argos)
const current = computed(() => slots.value[selected.value])
const busy = computed(() => loading.value || saving.value || status.value !== 'connected')
const editingDisabled = computed(() => busy.value || !current.value)
const freeSlot = computed(() => slots.value.findIndex(combo => !isDefined(combo)))
const options = computed(() => slots.value.flatMap((combo, index) =>
  isDefined(combo) || index === selected.value ? [{ combo, index }] : [],
))
const layerData = computed(() => layers.value.get(layer.value))
const keycodes = computed(() => layerData.value?.keys ?? emptyKeycodes)
const disabledKeys = computed(() => {
  const ids = new Set<string>()
  for (const key of layout.value?.keys ?? []) {
    const id = `${key.row},${key.col}`
    if (editingDisabled.value || !keycodes.value.get(id)) ids.add(id)
  }
  for (const index of layoutEncoderIndices(layout.value)) {
    ids.add(`enc:${index}:ccw`)
    ids.add(`enc:${index}:cw`)
  }
  return ids
})
const highlights = computed(() => {
  const keys = new Set(current.value?.keys.filter(Boolean))
  return new Map([...keycodes.value].flatMap(([id, code]) => keys.has(code) ? [[id, 'error'] as const] : []))
})

watch(session, async (keyboard, _, onCleanup) => {
  let cancelled = false
  onCleanup(() => { cancelled = true })
  slots.value = []
  selected.value = -1
  layer.value = 0
  loadError.value = warning.value = ''
  saving.value = false
  loading.value = false
  const argos = keyboard?.argos
  if (!argos || !keyboard.info.argos) return
  loading.value = true
  try {
    const entries: ArgosCombo[] = []
    for (let index = 0; index < keyboard.info.argos.comboCount; index++) {
      entries.push(await argos.getCombo(index))
      if (cancelled) return
    }
    slots.value = entries
  } catch (error) {
    if (cancelled) return
    loadError.value = `Could not read combos: ${String(error)}`
    notify.error(loadError.value)
  } finally {
    if (!cancelled) loading.value = false
  }
}, { immediate: true })

watch([session, layer], async ([keyboard, index], _, onCleanup) => {
  if (!keyboard?.argos) return
  let cancelled = false
  onCleanup(() => { cancelled = true })
  try {
    await loadLayer(index)
  } catch (error) {
    if (!cancelled) notify.error(`Could not read layer ${index}: ${String(error)}`)
  }
}, { immediate: true })

watch(selected, () => { warning.value = '' })

function isDefined(combo: ArgosCombo) {
  return combo.result !== 0 || combo.keys.some(Boolean)
}

function label(code: number) {
  if (!code) return 'None'
  const { label, badge } = keyLegend(code, language.value, layerNames.value)
  return [label, badge].filter(Boolean).join(' · ')
}

function comboLabel(index: number, combo: ArgosCombo) {
  const keys = combo.keys.filter(Boolean).map(label).join(' + ')
  return `#${index}: ${keys || 'No triggers'} → ${label(combo.result)}`
}

async function writeCombo(wanted: ArgosComboDefinition, packet = wanted, clear = false) {
  const keyboard = session.value
  const argos = keyboard?.argos
  const index = selected.value
  if (!argos || editingDisabled.value) return
  saving.value = true
  warning.value = ''
  try {
    let remaining = current.value?.keys.filter(Boolean).length ?? 0
    let stored: ArgosCombo
    for (;;) {
      await argos.setCombo(index, packet)
      stored = await argos.getCombo(index)
      if (session.value !== keyboard) return
      slots.value[index] = stored
      const count = stored.keys.filter(Boolean).length
      // Clearing can take multiple packets: firmware shifts remaining keys after each zero word.
      if (!clear || count === 0 || count >= remaining) break
      remaining = count
    }
    if (stored.result !== wanted.result || stored.keys.some((code, i) => code !== (wanted.keys[i] ?? 0))) {
      warning.value = 'The keyboard stored a different combo. The editor shows what was read back.'
    } else if (clear) {
      selected.value = -1
      notify.success(`Combo ${index} deleted`)
    }
  } catch (error) {
    if (session.value === keyboard) notify.error(`Could not write combo ${index}: ${String(error)}`)
  } finally {
    if (session.value === keyboard) saving.value = false
  }
}

async function toggleTrigger(id: string) {
  const combo = current.value
  const code = keycodes.value.get(id)
  if (editingDisabled.value || !combo || !code) return
  const keys = combo.keys.filter(Boolean)
  if (keys.includes(code)) {
    // Zero the original position: firmware compacts it and rejects moved duplicates.
    await writeCombo(
      { result: combo.result, keys: keys.filter(key => key !== code) },
      { result: combo.result, keys: combo.keys.map(key => key === code ? 0 : key) },
    )
  } else if (keys.length < (info.value?.comboKeyCount ?? 0)) {
    await writeCombo({ result: combo.result, keys: [...keys, code] })
  } else {
    notify.info(`This combo can contain at most ${info.value?.comboKeyCount} triggers.`)
  }
}

async function setResult(result: number) {
  const combo = current.value
  if (combo && result !== combo.result) await writeCombo({ result, keys: combo.keys })
}

async function deleteCombo() {
  const keyboard = session.value
  const index = selected.value
  const combo = current.value
  if (!combo || editingDisabled.value) return
  if (!isDefined(combo)) {
    selected.value = -1
    return
  }
  if (await confirm({
    title: `Delete combo ${index}?`,
    message: 'This immediately removes the triggers and result from the keyboard.',
    confirmLabel: 'Delete',
    danger: true,
  }) && keyboard === session.value && index === selected.value) {
    await writeCombo({ result: 0, keys: [] }, undefined, true)
  }
}
</script>

<template>
  <section v-if="session" aria-label="Combos" class="min-w-0 space-y-6">
    <p v-if="!session.argos || !info" class="alert alert-warning">Combos require Argos firmware.</p>
    <p v-else-if="loading" role="status" class="text-sm text-base-content/75">Reading combo slots…</p>
    <p v-else-if="loadError" class="alert alert-error" role="alert">{{ loadError }}</p>
    <p v-else-if="!slots.length" class="text-sm text-base-content/75">This keyboard reports no combo slots.</p>
    <template v-else>
      <div class="space-y-2">
        <div class="flex flex-wrap items-center gap-2">
          <label for="combo-slot" class="text-sm font-semibold">Combo</label>
          <select id="combo-slot" v-model="selected" class="select w-64 max-w-full border-transparent bg-base-content/10 font-semibold" :disabled="busy">
            <option :value="-1">Select a combo…</option>
            <option v-for="{ combo, index } in options" :key="index" :value="index">{{ comboLabel(index, combo) }}</option>
          </select>
          <template v-if="current">
            <button type="button" class="btn bg-base-content/10 hover:bg-base-content/20" :disabled="busy" @click="picker?.focus()">Result: {{ label(current.result) }}</button>
            <button type="button" class="btn btn-soft btn-error" :disabled="busy" @click="deleteCombo">Delete</button>
          </template>
          <button type="button" class="btn btn-primary" :disabled="busy || freeSlot < 0 || freeSlot === selected" @click="selected = freeSlot">
            New combo
          </button>
        </div>
        <p class="text-pretty text-sm text-base-content/75">
          {{ current
            ? 'Click a key to add or remove it from the combo. Use the keycode list below to set the result.'
            : 'Select a combo to edit or click New combo to create one.' }}
        </p>
        <p v-if="warning" role="alert" class="text-pretty text-sm text-warning">{{ warning }}</p>
      </div>

      <div class="grid items-start gap-4 sm:grid-cols-[auto_minmax(0,1fr)]">
        <KbLayerList v-model="layer" :names="layerNames" :disabled="busy" />
        <KbKeyboard
          v-if="layout"
          :layout="layout"
          :keycodes="keycodes"
          :encoder-codes="layerData?.encoders"
          :layer-names="layerNames"
          :highlights="highlights"
          :disabled="disabledKeys"
          @select="toggleTrigger"
        />
      </div>

      <div ref="picker" tabindex="-1" role="group" aria-label="Combo result" :class="{ 'opacity-50': selected < 0 }">
        <KbPicker
          :layer-count="session.info.layerCount"
          :layer-names="layerNames"
          :current="current?.result"
          :disabled="editingDisabled"
          @pick="setResult"
        />
      </div>
    </template>
  </section>
</template>
