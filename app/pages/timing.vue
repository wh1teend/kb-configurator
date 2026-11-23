<script setup lang="ts">
import type { ArgosClient } from '~/lib/protocol/argos'

const fields = [
  { key: 'tapping', label: 'Global tapping term', description: 'Stored in EEPROM, but this firmware uses its compiled tapping term unless a tap dance has its own override.' },
  { key: 'combo', label: 'Combo term', description: 'Time allowed between the keys of a combo.' },
  { key: 'flow', label: 'Flow tap term', description: 'Window for treating eligible dual-role keys as taps during fast typing. Use 0 to disable it.' },
  { key: 'quick', label: 'Quick tap term', description: 'Window for holding a repeated tap of a dual-role key. Use 0 to disable it.' },
] as const

type Term = typeof fields[number]['key']
const setters = {
  tapping: (client, value) => client.setGlobalTappingTerm(value),
  combo: (client, value) => client.setGlobalComboTerm(value),
  flow: (client, value) => client.setFlowTapTerm(value),
  quick: (client, value) => client.setQuickTapTerm(value),
} satisfies Record<Term, (client: ArgosClient, value: number) => Promise<void>>

const { session, status } = useKeyboard()
const toast = useToast()
const draft = ref<Record<Term, number | null>>({ tapping: null, combo: null, flow: null, quick: null })
const stored = ref<Record<Term, number> | null>(null)
const loading = ref(false)
const saving = ref<Term | null>(null)
const busy = computed(() => saving.value !== null || status.value !== 'connected')

watch(session, async (s, _, onCleanup) => {
  let cancelled = false
  onCleanup(() => { cancelled = true })
  stored.value = null
  loading.value = false
  if (!s?.argos || !s.info.argos) return
  draft.value = { tapping: s.info.argos.tappingTerm, combo: s.info.argos.comboTerm, flow: null, quick: null }
  loading.value = true
  try {
    // The session's capability probe is a snapshot; read the current terms on every visit.
    const info = await s.argos.getKbInfo()
    if (cancelled) return
    const flow = await s.argos.getFlowTapTerm()
    if (cancelled) return
    const quick = await s.argos.getQuickTapTerm()
    if (cancelled) return
    const values = { tapping: info.tappingTerm, combo: info.comboTerm, flow, quick }
    stored.value = values
    draft.value = { ...values }
  } catch (e) {
    if (!cancelled) toast.add({ title: 'Could not read timing settings', description: String(e), color: 'error' })
  } finally {
    if (!cancelled) loading.value = false
  }
}, { immediate: true })

function isValid(value: number | null): value is number {
  return value !== null && Number.isInteger(value) && value >= 0 && value <= 65535
}

async function writeTerm(key: Term, label: string) {
  const s = session.value
  const value = draft.value[key]
  if (!s?.argos || busy.value || !stored.value || !isValid(value)) return
  if (value === stored.value[key]) {
    toast.add({ title: `${label} is already ${value} ms` })
    return
  }
  const argos = s.argos
  saving.value = key
  try {
    await setters[key](argos, value)
    let readback: number
    if (key === 'flow') readback = await argos.getFlowTapTerm()
    else if (key === 'quick') readback = await argos.getQuickTapTerm()
    else {
      const info = await argos.getKbInfo()
      readback = key === 'tapping' ? info.tappingTerm : info.comboTerm
    }
    if (session.value !== s || !stored.value) return
    stored.value[key] = draft.value[key] = readback
    if (readback === value) toast.add({ title: `${label} written`, color: 'success' })
    else toast.add({ title: `${label} read back as ${readback} ms`, description: `The keyboard did not store ${value} ms.`, color: 'warning' })
  } catch (e) {
    if (session.value === s) toast.add({ title: `Could not write ${label.toLowerCase()}`, description: String(e), color: 'error' })
  } finally {
    saving.value = null
  }
}
</script>

<template>
  <section v-if="session" class="mx-auto max-w-3xl space-y-5">
    <header class="space-y-1">
      <h1 class="text-2xl font-semibold text-balance">Timing</h1>
      <p class="text-muted text-pretty">Adjust how the firmware interprets presses. Writes are saved immediately to the keyboard.</p>
    </header>

    <UAlert v-if="!session.argos" color="warning" title="Timing settings require Argos firmware" />
    <p v-else-if="loading" role="status" class="text-muted">Reading timing settings…</p>
    <UCard v-else-if="stored" :ui="{ body: 'divide-y divide-default p-0 sm:p-0' }">
      <form
        v-for="field in fields"
        :key="field.key"
        class="flex flex-wrap items-end gap-3 p-4 sm:p-5"
        @submit.prevent="writeTerm(field.key, field.label)"
      >
        <UFormField
          :label="`${field.label} (ms)`"
          :description="field.description"
          :error="isValid(draft[field.key]) ? undefined : 'Enter a whole number from 0 to 65,535.'"
          :ui="{ container: 'mt-2' }"
          class="min-w-48 flex-1"
        >
          <UInputNumber v-model="draft[field.key]" :min="0" :max="65535" :disabled="busy" disable-wheel-change class="w-36 tabular-nums" />
        </UFormField>
        <UButton type="submit" :aria-label="`Write ${field.label.toLowerCase()}`" :disabled="busy" :loading="saving === field.key">Write</UButton>
      </form>
    </UCard>
    <p v-else class="text-muted">No timing settings were loaded.</p>
  </section>
</template>
