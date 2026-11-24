<script setup lang="ts">
import { BASTARD_AGENT_PATH } from '~/lib/bastardAgent'
import { TextSlotOutOfSpaceError } from '~/lib/protocol/textSlots'
import { TextSlotsFull } from '~/lib/textSlotAllocation'

type TextMode = 'assign' | 'edit' | 'split'

const props = defineProps<{
  target: string
  slot?: number
  disabled: boolean
  triggerClass: string
  inspect: (slot: number) => Promise<number>
  submit: (text: string, mode: TextMode, clearHistory?: boolean) => Promise<void>
}>()
const { session } = useKeyboard()
const { cache, load } = useTextSlots()
const { notify } = useNotify()
const id = useId()
const popover = useTemplateRef<HTMLElement>('popover')
const setup = useTemplateRef<HTMLDetailsElement>('setup')
const text = ref('')
const problem = ref('')
const heapFull = ref(false)
const references = ref(0)
const full = shallowRef<{ error: TextSlotsFull; mode: TextMode }>()
const loading = ref(false)
const saving = ref(false)
const ready = ref(false)
const setupKey = 'charybdis.text-slot-guide-seen'
let guideSeen = false
let generation = 0
const supported = computed(() => !!session.value?.textSlots)
const available = computed(() => supported.value && (props.slot === undefined || !cache.value?.info || props.slot < cache.value.info.slotCount))
const maxLen = computed(() => cache.value?.info?.maxLen ?? 0)
const encoder = new TextEncoder()
const bytes = computed(() => encoder.encode(text.value).length)
const heapFree = computed(() => cache.value?.info?.heapFree)
const kb = new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 })
const capacityLabel = computed(() => {
  const space = heapFree.value
  const count = `${bytes.value} / ${maxLen.value} bytes`
  return space === undefined ? count : `${count} · ${kb.format(space / 1024)} KB free on keyboard`
})
const canSave = computed(() => !props.disabled && ready.value && !saving.value && maxLen.value > 0
  && bytes.value <= maxLen.value && (props.slot !== undefined || bytes.value > 0) && available.value)

function closePopover() {
  const panel = popover.value
  if (panel?.matches(':popover-open')) panel.hidePopover()
}

watch(() => [props.target, props.slot], closePopover)

async function prepare() {
  const request = ++generation
  const slot = props.slot
  const owner = session.value
  loading.value = true
  ready.value = false
  heapFull.value = false
  problem.value = ''
  full.value = undefined
  references.value = 0
  try {
    await load()
    if (generation !== request || session.value !== owner) return
    if (!cache.value?.info || cache.value.texts.size !== cache.value.info.slotCount) {
      throw new Error(cache.value?.error || 'Could not read the text slots.')
    }
    if (slot !== undefined) {
      const original = cache.value.texts.get(slot)
      if (original === undefined) throw new Error('This text slot is not available on the keyboard.')
      text.value = original
      const count = await props.inspect(slot)
      if (generation === request && session.value === owner) references.value = count
    }
    if (generation === request && session.value === owner) ready.value = true
  } catch (error) {
    if (generation === request) problem.value = error instanceof Error ? error.message : String(error)
  } finally {
    if (generation === request) loading.value = false
  }
}

function onBeforeToggle(event: ToggleEvent) {
  if (event.newState !== 'open') {
    generation++
    return
  }
  let showSetup = !guideSeen
  try {
    showSetup &&= localStorage.getItem(setupKey) !== 'true'
    localStorage.setItem(setupKey, 'true')
  } catch { /* Remember the first visit for this editor when storage is blocked. */ }
  if (setup.value) setup.value.open = showSetup
  guideSeen = true
  text.value = ''
  void prepare()
}

async function submitText(mode: TextMode, clearHistory = false) {
  if (!canSave.value) return
  problem.value = ''
  heapFull.value = false
  full.value = undefined
  saving.value = true
  try {
    await props.submit(text.value, mode, clearHistory)
    closePopover()
  } catch (error) {
    if (error instanceof TextSlotsFull) full.value = { error, mode }
    else if (error instanceof TextSlotOutOfSpaceError) heapFull.value = true
    else problem.value = error instanceof Error ? error.message : String(error)
  } finally {
    saving.value = false
  }
}

async function copyPath() {
  try {
    await navigator.clipboard.writeText(BASTARD_AGENT_PATH)
    notify.success('bastard-agent path copied.')
  } catch {
    notify.error('Could not copy the path. Select and copy it manually.')
  }
}
</script>

<template>
  <span :title="!supported ? 'Firmware without the text_slots module' : !available ? 'This text slot is not available on the keyboard' : undefined">
    <button type="button" :class="triggerClass" :disabled="disabled || !available" :popovertarget="id" aria-haspopup="dialog">
      <Icon name="lucide:type" class="size-4" aria-hidden="true" />
      {{ slot === undefined ? 'Text' : 'Edit text' }}
    </button>
  </span>
  <div
    :id="id" ref="popover" popover role="dialog" :aria-labelledby="`${id}-title`"
    class="text-editor space-y-3 rounded-box border border-base-content/15 bg-base-300 p-4 text-sm text-base-content shadow-xl"
    @beforetoggle="onBeforeToggle"
  >
    <form class="space-y-2" @submit.prevent="submitText(slot === undefined ? 'assign' : 'edit')">
      <h3 :id="`${id}-title`" class="flex items-center justify-between gap-2 font-bold">
        <label :for="`${id}-text`">{{ slot === undefined ? 'Assign text' : 'Edit text' }}</label>
        <span v-if="references > 1" class="badge badge-sm badge-warning badge-soft font-medium">Used by {{ references }} keys</span>
      </h3>
      <textarea
        :id="`${id}-text`" v-model="text" dir="auto" rows="3" autofocus placeholder="Text to type when pressed"
        class="textarea w-full resize-y whitespace-pre-wrap" :readonly="saving || (loading && slot !== undefined)"
        :aria-describedby="`${id}-size`" :aria-invalid="maxLen > 0 && bytes > maxLen"
      />
      <div class="flex flex-wrap items-center justify-between gap-2">
        <p :id="`${id}-size`" class="text-xs tabular-nums" :class="maxLen && bytes > maxLen ? 'text-error' : 'text-base-content/75'">
          {{ loading ? 'Reading keyboard…' : capacityLabel }}
        </p>
        <div class="flex flex-wrap gap-2">
          <button v-if="references > 1" type="button" class="btn btn-sm" :disabled="!canSave" @click="submitText('split')">Only this key</button>
          <button type="submit" class="btn btn-sm btn-primary" :disabled="!canSave">
            {{ saving ? 'Saving…' : slot === undefined ? 'Assign' : references > 1 ? 'Change for all' : 'Save changes' }}
          </button>
        </div>
      </div>
      <p v-if="problem" role="alert" class="text-error">
        {{ problem }} <button v-if="!ready" type="button" class="link" @click="prepare">Retry</button>
      </p>
      <div v-if="heapFull" role="alert" class="space-y-1">
        <p class="font-semibold text-error">The keyboard’s text storage is full.</p>
        <p class="text-xs text-base-content/85">
          <template v-if="heapFree !== undefined">{{ heapFree }} bytes free. </template>
          Shorten this text or remove text keys you no longer need. Unused text slots are reclaimed automatically when space runs out, unless undo or redo still references them.
        </p>
      </div>
      <div v-if="full" class="space-y-1">
        <p role="alert" class="font-semibold text-error">{{ full.error.message }}</p>
        <template v-if="full.error.heldByHistory">
          <p class="text-xs text-base-content/75">Clear past keymap edits to free these slots. This removes both undo and redo steps.</p>
          <button type="button" class="btn btn-sm btn-outline" :disabled="!canSave" @click="submitText(full.mode, true)">
            Clear undo history and retry
          </button>
        </template>
        <ul v-if="full.error.usage.size" class="max-h-24 list-disc space-y-1 overflow-y-auto pl-4 text-xs">
          <li v-for="[index, locations] in full.error.usage" :key="index" class="wrap-anywhere">
            <code>TS_{{ index }}</code>: {{ locations.join('; ') }}
          </li>
        </ul>
      </div>
    </form>
    <details ref="setup" class="border-t border-base-content/15 pt-2">
      <summary class="cursor-pointer font-medium">Needs bastard-agent running — how?</summary>
      <div class="space-y-2 py-2 text-base-content/85">
        <p class="flex flex-wrap items-center gap-x-2 gap-y-1">
          Text slots firmware
          <span class="inline-flex items-center gap-1" :class="supported ? 'text-success' : 'text-error'">
            <Icon :name="supported ? 'lucide:check' : 'lucide:x'" class="size-4" aria-hidden="true" />
            {{ supported ? 'Detected' : 'Not detected' }}
          </span>
        </p>
        <p>On macOS, run the executable and allow it in System Settings → Privacy &amp; Security → Accessibility.</p>
        <div class="flex flex-wrap items-center gap-1">
          <code class="min-w-0 wrap-anywhere rounded-field bg-base-200 px-1.5 py-1 text-xs">{{ BASTARD_AGENT_PATH }}</code>
          <button type="button" class="btn btn-ghost btn-xs" @click="copyPath"><Icon name="lucide:copy" aria-hidden="true" /> Copy path</button>
        </div>
        <p>On Windows or Linux, see the README in <code>bastard-agent</code>. Press the assigned key to type the text in any keyboard layout.</p>
      </div>
    </details>
  </div>
</template>

<style scoped>
.text-editor {
  width: min(24rem, calc(100vw - 1.5rem));
  max-height: calc(100dvh - 1.5rem);
  overflow-y: auto;
  position-area: bottom span-right;
  position-try-fallbacks: flip-inline, flip-block, flip-block flip-inline;
  margin: .375rem 0;
}
</style>
