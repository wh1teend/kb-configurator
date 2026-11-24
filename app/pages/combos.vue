<script setup lang="ts">
import { CircleAlertIcon, TriangleAlertIcon } from '@lucide/vue'
import { Alert, AlertDescription } from '~/components/ui/alert'
import { Button } from '~/components/ui/button'
import { Empty, EmptyHeader, EmptyTitle } from '~/components/ui/empty'
import { Field, FieldGroup, FieldLabel } from '~/components/ui/field'
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from '~/components/ui/select'
import { Skeleton } from '~/components/ui/skeleton'
import { keyLegend } from '~/lib/legends'
import { layoutEncoderIndices } from '~/lib/keyboards'
import type { ArgosCombo, ArgosComboDefinition } from '~/lib/protocol/argos'

const { session, layout, status } = useKeyboard()
const { layerNames, loadLayer, layers } = useKeymap()
const { language } = useKeyboardLanguage()
const { notify } = useNotify()
const { confirm } = useConfirm()
const { t } = useI18n()

const slots = ref<ArgosCombo[]>([])
const selected = ref(-1)
const layer = ref(0)
const loading = ref(false)
const loadError = ref('')
const saving = ref(false)
const storedDifferently = ref(false)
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
  loadError.value = ''
  storedDifferently.value = false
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
    loadError.value = String(error)
    notify.error(t('combos.readError', { error: loadError.value }))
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
    if (!cancelled) notify.error(t('combos.layerError', { index, error: String(error) }))
  }
}, { immediate: true })

watch(selected, () => { storedDifferently.value = false })

function isDefined(combo: ArgosCombo) {
  return combo.result !== 0 || combo.keys.some(Boolean)
}

function label(code: number) {
  if (!code) return t('common.none')
  const { label, badge } = keyLegend(code, language.value, layerNames.value)
  return [label, badge].filter(Boolean).join(' · ')
}

function comboLabel(index: number, combo: ArgosCombo) {
  const keys = combo.keys.filter(Boolean).map(label).join(' + ')
  return t('combos.slotOption', { index, keys: keys || t('combos.noTriggers'), result: label(combo.result) })
}

async function writeCombo(wanted: ArgosComboDefinition, packet = wanted, clear = false) {
  const keyboard = session.value
  const argos = keyboard?.argos
  const index = selected.value
  if (!argos || editingDisabled.value) return
  saving.value = true
  storedDifferently.value = false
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
      storedDifferently.value = true
    } else if (clear) {
      selected.value = -1
      notify.success(t('combos.deleted', { index }))
    }
  } catch (error) {
    if (session.value === keyboard) notify.error(t('combos.writeError', { index, error: String(error) }))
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
    notify.info(t('combos.triggerLimit', info.value?.comboKeyCount ?? 0))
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
    title: t('combos.deleteTitle', { index }),
    message: t('combos.deleteDescription'),
    confirmLabel: t('combos.delete'),
    danger: true,
  }) && keyboard === session.value && index === selected.value) {
    await writeCombo({ result: 0, keys: [] }, undefined, true)
  }
}
</script>

<template>
  <section v-if="session" aria-labelledby="combos-title" class="flex min-w-0 flex-col gap-6">
    <h1 id="combos-title" class="text-lg font-semibold text-balance">{{ t('combos.title') }}</h1>
    <Alert v-if="!session.argos || !info">
      <TriangleAlertIcon aria-hidden="true" />
      <AlertDescription>{{ t('combos.requiresArgos') }}</AlertDescription>
    </Alert>
    <div v-else-if="loading" role="status" class="flex flex-col gap-2 text-sm text-muted-foreground">
      <p>{{ t('combos.loading') }}</p>
      <Skeleton class="h-8 w-64 max-w-full" aria-hidden="true" />
    </div>
    <Alert v-else-if="loadError" variant="destructive">
      <CircleAlertIcon aria-hidden="true" />
      <AlertDescription class="wrap-anywhere">{{ t('combos.readError', { error: loadError }) }}</AlertDescription>
    </Alert>
    <Empty v-else-if="!slots.length">
      <EmptyHeader><EmptyTitle>{{ t('combos.noSlots') }}</EmptyTitle></EmptyHeader>
    </Empty>
    <template v-else>
      <div class="flex flex-col gap-2">
        <FieldGroup class="@container-normal/field-group flex-row flex-wrap items-end gap-2">
          <Field class="w-64 max-w-full">
            <FieldLabel id="combo-slot-label" for="combo-slot">{{ t('combos.slotLabel') }}</FieldLabel>
            <Select v-model="selected" :disabled="busy">
              <SelectTrigger id="combo-slot" aria-labelledby="combo-slot-label" class="w-full">
                <SelectValue>{{ current ? comboLabel(selected, current) : t('combos.choose') }}</SelectValue>
              </SelectTrigger>
              <SelectContent position="popper" class="max-w-(--reka-select-content-available-width)">
                <SelectGroup>
                  <SelectItem :value="-1">{{ t('combos.choose') }}</SelectItem>
                  <SelectItem v-for="{ combo, index } in options" :key="index" :value="index" class="wrap-anywhere">
                    {{ comboLabel(index, combo) }}
                  </SelectItem>
                </SelectGroup>
              </SelectContent>
            </Select>
          </Field>
          <template v-if="current">
            <Button variant="secondary" class="max-w-full" :disabled="busy" @click="picker?.focus()">
              <span class="truncate">{{ t('combos.result', { result: label(current.result) }) }}</span>
            </Button>
            <Button variant="destructive" :disabled="busy" @click="deleteCombo">
              {{ t('combos.delete') }}
            </Button>
          </template>
          <Button :disabled="busy || freeSlot < 0 || freeSlot === selected" @click="selected = freeSlot">
            {{ t('combos.create') }}
          </Button>
        </FieldGroup>
        <p class="text-sm text-pretty text-muted-foreground">
          {{ t(current ? 'combos.editHint' : 'combos.chooseHint') }}
        </p>
        <Alert v-if="storedDifferently">
          <TriangleAlertIcon aria-hidden="true" />
          <AlertDescription>{{ t('combos.storedDifferently') }}</AlertDescription>
        </Alert>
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

      <div ref="picker" tabindex="-1" role="group" :aria-label="t('combos.resultPicker')" :class="{ 'opacity-50': selected < 0 }">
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
