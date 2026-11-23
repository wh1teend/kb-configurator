<script setup lang="ts">
import { textSlotPreview } from '~/lib/legends'
import { parseTextSlotEvent, TextSlotEventAssembler, type TextSlotEvent } from '~/lib/protocol/textSlots'

const helperPath = '~/Documents/Keyboards/Firmwares/text-slots-helper/target/release/text-slots-helper'
const setupStorageKey = 'charybdis.text-slots-setup-complete'
const setupComplete = ref(false)
onMounted(() => {
  try { setupComplete.value = localStorage.getItem(setupStorageKey) === 'true' } catch { /* Storage may be blocked. */ }
})
const { session, simulator, status } = useKeyboard()
const { cache, load, save } = useTextSlots()
const { notify } = useNotify()
const { confirm } = useConfirm()
const drafts = reactive(new Map<number, string>())
const lastEvent = shallowRef<TextSlotEvent | null>(null)
const encoder = new TextEncoder()
const maxLen = computed(() => cache.value?.info?.maxLen ?? 0)
const rows = computed(() => Array.from({ length: cache.value?.info?.slotCount ?? 0 }, (_, index) => {
  const saved = cache.value?.texts.get(index)
  const text = drafts.get(index) ?? saved ?? ''
  return { index, saved, text, bytes: encoder.encode(text).length, dirty: saved !== undefined && saved !== text }
}))
const blocked = computed(() => status.value !== 'connected' || cache.value?.saving !== null)

watch(session, (current, _, onCleanup) => {
  drafts.clear()
  lastEvent.value = null
  if (!current?.textSlots) return
  if (simulator.value) {
    const assembler = new TextSlotEventAssembler()
    onCleanup(current.transport.onUnsolicited(report => {
      const chunk = parseTextSlotEvent(report)
      if (!chunk) return
      const event = assembler.push(chunk)
      if (event) lastEvent.value = event
    }))
  }
  void load()
}, { immediate: true })

function edit(slot: number, event: Event) {
  const text = (event.target as HTMLTextAreaElement).value
  if (text === cache.value?.texts.get(slot)) drafts.delete(slot)
  else drafts.set(slot, text)
}

async function saveText(slot: number, text: string) {
  if (blocked.value || encoder.encode(text).length > maxLen.value) return
  const current = session.value
  try {
    await save(slot, text)
    if (session.value !== current) return
    drafts.delete(slot)
    if (text && !setupComplete.value) {
      setupComplete.value = true
      try { localStorage.setItem(setupStorageKey, 'true') } catch { /* Keep setup collapsed for this visit. */ }
    }
    notify.success(text ? `Saved TS_${slot}.` : `Cleared TS_${slot}.`)
  } catch (error) {
    if (session.value === current) notify.error(`Could not save TS_${slot}: ${error instanceof Error ? error.message : String(error)}`)
  }
}

async function clear(slot: number) {
  if (blocked.value) return
  if (!cache.value?.texts.get(slot)) {
    drafts.delete(slot)
    return
  }
  const current = session.value
  const accepted = await confirm({
    title: `Clear TS_${slot}?`, message: 'Keys assigned to this slot will no longer send text.',
    confirmLabel: 'Clear slot', danger: true,
  })
  if (accepted && session.value === current) await saveText(slot, '')
}

function testSlot(slot: number) {
  lastEvent.value = null
  simulator.value?.pressTextSlot(slot)
}

async function copyHelperPath() {
  try {
    await navigator.clipboard.writeText(helperPath)
    notify.success('Helper path copied.')
  } catch {
    notify.error('Could not copy the helper path. You can select and copy it above.')
  }
}
</script>

<template>
  <section class="space-y-4" aria-labelledby="text-slots-title">
    <h1 id="text-slots-title" class="text-2xl font-semibold text-balance">Text slots</h1>

    <details class="collapse collapse-arrow bg-base-200" :open="!setupComplete">
      <summary class="collapse-title min-h-0 py-3 text-base font-semibold">How it works</summary>
      <div class="collapse-content space-y-3 text-sm">
        <ol class="list-decimal space-y-2 pl-5">
          <li>
            <strong>Flash firmware with Text slots.</strong>
            <span class="ml-2 inline-flex items-center gap-1" :class="session?.textSlots ? 'text-success' : 'text-error'">
              <Icon :name="session?.textSlots ? 'lucide:check' : 'lucide:x'" class="size-4 shrink-0" aria-hidden="true" />
              {{ session?.textSlots ? 'Detected' : 'Not detected' }}
            </span>
            <span class="block text-base-content/75">You can edit slots only when this firmware is detected.</span>
          </li>
          <li>
            <strong>Run the helper on this computer.</strong>
            <div class="my-1 flex flex-wrap items-center gap-2">
              <span>On macOS, open</span>
              <code class="min-w-0 rounded-field bg-base-300 px-2 py-1 [overflow-wrap:anywhere]">{{ helperPath }}</code>
              <button type="button" class="btn btn-xs btn-ghost" @click="copyHelperPath">
                <Icon name="lucide:copy" class="size-3.5" aria-hidden="true" /> Copy path
              </button>
            </div>
            <p>Allow it in System Settings → Privacy &amp; Security → Accessibility. Look for its icon in the menu bar.</p>
            <p class="text-base-content/75">On Windows or Linux, see the README in the <code>text-slots-helper</code> folder.</p>
          </li>
          <li><strong>Type text into a slot below</strong> and choose Save.</li>
          <li><strong>Put the TS key on your keyboard.</strong> In <NuxtLink to="/keymap" class="link link-primary">Keymap</NuxtLink>, open the Text slots category and choose your slot.</li>
        </ol>
        <p>Press the key. The helper types the saved text in any keyboard layout.</p>
        <p class="text-base-content/75">The page can't see whether the helper is running; if nothing is typed, check its menu-bar icon.</p>
      </div>
    </details>

    <div v-if="!cache" class="alert bg-base-200" role="status">
      <Icon name="lucide:info" class="size-5" aria-hidden="true" />
      <span>Firmware without the text_slots module</span>
    </div>
    <template v-else>
      <div v-if="cache.loading" class="flex flex-wrap items-center gap-3 rounded-box bg-base-200 px-4 py-3 text-sm" role="status">
        <span v-if="cache.info">Reading slots… {{ cache.texts.size }} of {{ cache.info.slotCount }}</span>
        <span v-else>Reading text slot capacity…</span>
        <progress class="progress progress-primary w-32" aria-label="Text slots loaded" :max="cache.info?.slotCount" :value="cache.info ? cache.texts.size : undefined" />
      </div>
      <div v-if="cache.error" class="alert alert-error" role="alert">
        <span>Could not load text slots: {{ cache.error }}</span>
        <button type="button" class="btn btn-sm" :disabled="status !== 'connected'" @click="load">Retry</button>
      </div>
      <div v-if="simulator" class="rounded-box bg-base-200 px-4 py-3 text-sm" role="status">
        <span v-if="!lastEvent">Demo: choose Test on a saved slot to preview the text sent by the keyboard.</span>
        <template v-else>
          <strong>Demo event · TS_{{ lastEvent.slot }}</strong>
          <p class="mt-1 whitespace-pre-wrap [overflow-wrap:anywhere]" dir="auto">{{ lastEvent.text }}</p>
        </template>
      </div>

      <ol v-if="rows.length" class="divide-y divide-base-content/10 rounded-box bg-base-200" start="0" aria-label="Stored text slots">
        <li v-for="row in rows" :key="row.index" class="slot-row gap-x-3 gap-y-2 px-4 py-3">
          <label :for="`text-slot-${row.index}`" class="flex items-center gap-2 self-start pt-1.5 text-sm font-semibold">
            <span class="w-5 tabular-nums text-base-content/70" aria-hidden="true">{{ row.index }}</span>
            <code>TS_{{ row.index }}</code>
          </label>
          <div class="min-w-0">
            <textarea
              :id="`text-slot-${row.index}`" class="textarea textarea-sm min-h-8 w-full resize-y" rows="1"
              dir="auto" spellcheck="false" :value="row.text" :disabled="row.saved === undefined || blocked"
              :placeholder="row.saved === undefined ? 'Not loaded' : 'Enter text'"
              :aria-describedby="`text-slot-bytes-${row.index}`" :aria-invalid="row.bytes > maxLen"
              @input="edit(row.index, $event)"
            />
            <div class="mt-1 flex min-w-0 flex-wrap gap-x-3 gap-y-1 text-xs text-base-content/70">
              <span :id="`text-slot-bytes-${row.index}`" class="shrink-0 tabular-nums" :class="{ 'text-error': row.bytes > maxLen }">
                {{ row.bytes }} / {{ maxLen }} UTF-8 bytes
              </span>
              <span v-if="row.dirty" class="text-warning">Unsaved</span>
              <span v-if="row.saved" class="min-w-0 truncate" :title="row.saved">Saved legend: <bdi>{{ textSlotPreview(row.saved) }}</bdi></span>
            </div>
          </div>
          <div class="slot-actions flex flex-wrap gap-1.5 self-start">
            <button
              type="button" class="btn btn-primary btn-sm"
              :aria-label="`Save TS_${row.index}`" :disabled="blocked || !row.dirty || row.bytes > maxLen"
              @click="saveText(row.index, row.text)"
            >
              {{ cache.saving === row.index ? 'Saving…' : 'Save' }}
            </button>
            <button
              type="button" class="btn btn-ghost btn-sm"
              :aria-label="`Clear TS_${row.index}`" :disabled="blocked || (!row.saved && !row.dirty)" @click="clear(row.index)"
            >Clear</button>
            <button
              v-if="simulator" type="button" class="btn btn-ghost btn-sm"
              :aria-label="`Test TS_${row.index}`" :disabled="blocked || !row.saved" @click="testSlot(row.index)"
            >Test</button>
          </div>
        </li>
      </ol>
    </template>
  </section>
</template>

<style scoped>
.slot-row { display: grid; grid-template-columns: auto minmax(0, 1fr); }
.slot-actions { grid-column: 2; }
@media (width >= 48rem) {
  .slot-row { grid-template-columns: 5.5rem minmax(0, 1fr) auto; }
  .slot-actions { grid-column: 3; }
}
</style>
