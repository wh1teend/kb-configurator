<script setup lang="ts">
import KbPickerAnsi from './KbPickerAnsi.vue'
import {
  basicKeycode, decodeKeycode, formatMods, hex, keycodeTable, lookup, MOD, parseKeycode, QK_KB, QK_MACRO, QK_MACRO_MAX, withLayerTap, withModTap,
} from '~/lib/keycodes'
import { layerOfKeycode } from '~/lib/layerOps'
import { keyboardLanguages, keyLegend, pickerLabel } from '~/lib/legends'
import { readStoredMacroCount } from '~/lib/storedMacros'

const props = defineProps<{
  layerCount: number
  layerNames?: readonly string[]
  current?: number
  disabled?: boolean
}>()
const emit = defineEmits<{ pick: [code: number] }>()
const { languageId, language } = useKeyboardLanguage()
const { session, status } = useKeyboard()

const categories = ['Basic', 'Modifiers', 'Mod-Tap', 'Lightning', 'Macro', 'Audio', 'Layer keys', 'Mouse keys', 'Others'] as const
type Category = typeof categories[number]
type Choice = { code: number; label?: string; text?: string; terms?: string }
type Group = { name: string; choices: Choice[]; info?: string; wraps?: boolean }
const category = ref<Category>('Basic')
const query = ref('')
const filter = computed(() => query.value.trim().toLowerCase())
const advanced = ref('')
const advancedError = ref('')
const popoverId = useId()
const macroCount = ref<number>()
const macroCountFailed = ref(false)
const macroChoices = computed<Choice[]>(() =>
  Array.from({ length: Math.min(macroCount.value ?? 0, QK_MACRO_MAX - QK_MACRO + 1) }, (_, index) => ({
    code: QK_MACRO + index, label: `Macro ${index}`,
  })),
)
watch([session, status], async ([board, connection], _, onCleanup) => {
  let active = true
  onCleanup(() => { active = false })
  macroCount.value = undefined
  macroCountFailed.value = false
  if (!board || connection !== 'connected') return
  try {
    const count = await readStoredMacroCount(board)
    if (active) macroCount.value = count
  } catch {
    if (active) macroCountFailed.value = true
  }
}, { immediate: true })

const layers = computed(() => props.layerNames?.slice(0, props.layerCount) ?? Array.from({ length: props.layerCount }, () => ''))
const hasBasic = computed(() => basicKeycode(props.current) !== undefined)
const keypad = keycodeTable.filter(({ code }) => code >= 0x53 && code <= 0x63).map(({ code }) => ({ code }))
const remainingBasic = keycodeTable.filter(({ code, group }) =>
  (code < 0x04 || code === 0x32 || (code >= 0x64 && code < 0xe0))
  && (group !== 'mouse' || (code >= 0xd1 && code <= 0xd3) || code >= 0xdd),
)
  .map(({ code }) => ({ code }))
const ansi = keycodeTable
  .filter(({ code }) => (code >= 0x04 && code <= 0x52 && code !== 0x32) || (code >= 0xe0 && code <= 0xe7))
  .map(({ code }) => ({ code }))
const named = (...groups: string[]) => keycodeTable.filter(({ group }) => groups.includes(group)).map(({ code }) => ({ code }))
const backlight = named('backlight')
const lightingOthers: Choice[] = [backlight.at(-1)!, ...Array.from({ length: 10 }, (_, index) => ({ code: 0x782b + index }))]

const modParts = [[MOD.CTL, 'Ctrl', 'Control'], [MOD.SFT, 'Shift', 'Shift'], [MOD.ALT, 'Alt', 'Alt'], [MOD.GUI, 'Gui', 'GUI']] as const
const modCombinations = [3, 5, 9, 6, 10, 12, 7, 11, 13, 14, 15]
function modChoice(mask: number) {
  const parts = modParts.filter(([bit]) => mask & bit)
  const names = parts.map(([, compact, full]) => parts.length > 1 ? compact : full)
  return `${mask & MOD.RIGHT ? 'Right' : 'Left'} ${names.join(' + ')}`
}
const singleMods = [1, 2, 4, 8, 17, 18, 20, 24]
const allMods = [...singleMods, ...modCombinations, ...modCombinations.map(mask => mask | MOD.RIGHT)]
const modifiers: Choice[] = allMods.map((mask, index) => ({
  code: index < singleMods.length ? 0xe0 + index : mask << 8,
  label: modChoice(mask), terms: formatMods(mask),
}))
const oneShots: Choice[] = allMods.map(mask => ({ code: 0x52a0 | mask, label: `OSM ${modChoice(mask)}` }))
const keyboardSlots = Array.from({ length: 32 }, (_, index) => ({ code: QK_KB + index, label: `Keyboard ${index}`, text: `QK_KB_${index}` }))
const layerFns = [
  ['DF', 'Default layer', 'Changes the default layer until the keyboard restarts.'],
  ['PDF', 'Persistent default layer', 'Changes the default layer and saves it across restarts.'],
  ['MO', 'Momentary layer', 'Activates the layer only while you hold the key.'],
  ['LT', 'Momentary layer / Key tap', 'Taps the selected slot’s basic keycode, or activates this layer while held.'],
  ['OSL', 'Momentary layer until key tapped', 'Activates the layer for the next keypress.'],
  ['TG', 'Toggle layer', 'Turns this layer on or off each time it is pressed.'],
  ['TO', 'Switch to layer', 'Activates this layer and turns off the other active layers, except the default layer.'],
  ['TT', 'Layer tap-toggle', 'Activates this layer while held. Repeated taps toggle it on or off.'],
] as const

const catalog = computed<Record<Category, Group[]>>(() => ({
  Basic: [
    { name: 'ANSI keyboard', choices: ansi },
    { name: 'Keypad', choices: keypad },
    { name: 'Others', choices: remainingBasic },
  ],
  Modifiers: [
    { name: 'Modifiers', choices: modifiers, info: 'Holds one or more modifier keys until released. QMK encodes combined modifiers on one side at a time.' },
    { name: 'OSM: One-shot mods', choices: oneShots, info: 'Applies the modifier to the next key when tapped, or acts like a regular modifier when held.' },
  ],
  'Mod-Tap': [{
    name: 'Mod-Tap', wraps: true,
    info: 'Taps the selected slot’s basic keycode, or holds the chosen modifier. The tapping term controls how QMK distinguishes a tap from a hold.',
    choices: singleMods.map(mask => ({
      code: withModTap(mask, props.current), label: modChoice(mask), terms: formatMods(mask),
    })),
  }],
  Lightning: [
    { name: 'Backlight', choices: backlight.slice(0, -1) },
    { name: 'Per-key RGB', choices: [...named('underglow'), ...named('rgb_matrix')] },
    { name: 'LED Matrix', choices: named('led_matrix') },
    { name: 'Others', choices: [...lightingOthers, ...named('rgb').filter(({ code }) => code < 0x782b || code > 0x7834)] },
  ],
  Macro: macroChoices.value.length ? [{ name: 'Macro', choices: macroChoices.value }] : [],
  Audio: [{ name: 'Audio', choices: named('audio') }],
  'Layer keys': layerFns.map(([fn, title, info]) => ({
    name: `${fn}: ${title}`, info, wraps: fn === 'LT',
    choices: layers.value.slice(0, fn === 'LT' ? 16 : 32).map((name, index) => ({
      code: fn === 'LT' ? withLayerTap(index, props.current) : parseKeycode(`${fn}(${index})`),
      label: `${fn}${index}`, terms: name,
    })),
  })),
  'Mouse keys': [
    { name: 'Mouse keys', choices: named('mouse') },
    { name: 'Mouse config', choices: named('pointer') },
  ],
  Others: [
    { name: 'Sequencer', choices: named('sequencer') },
    { name: 'MIDI', choices: named('midi') },
    { name: 'Joystick', choices: named('joystick') },
    { name: 'Quantum', choices: named('quantum', 'magic', 'steno', 'swap_hands') },
    { name: 'KB', choices: keyboardSlots },
    { name: 'User', choices: named('user') },
    { name: 'Programmable Button', choices: named('programmable_button') },
    { name: 'Connection', choices: named('connection') },
  ],
}))

function label(choice: Choice) {
  return choice.label ?? pickerLabel(choice.code, language.value)
}

function codeText(choice: Choice) {
  return choice.text ?? decodeKeycode(choice.code).text
}

const visibleGroups = computed(() => {
  const term = filter.value
  if (!term) return catalog.value[category.value].filter(group => group.name !== 'ANSI keyboard')

  return categories.flatMap(tab => catalog.value[tab].flatMap(group => {
    const choices = group.choices.filter(choice => {
      const entry = lookup(choice.code)
      const text = [label(choice), entry?.name, entry?.label, codeText(choice), hex(choice.code), choice.terms, keyLegend(choice.code, language.value).title]
      return text.some(part => part?.toLowerCase().includes(term))
    })
    return choices.length ? [{ ...group, name: `${tab} · ${group.name}`, choices }] : []
  }))
})

function selectCategory(tab: Category) {
  category.value = tab
  query.value = ''
}

function submitCode() {
  if (props.disabled) return
  try {
    const code = parseKeycode(advanced.value)
    const targetLayer = layerOfKeycode(code)
    if (targetLayer !== undefined && targetLayer >= layers.value.length) throw new Error(`Layer ${targetLayer} is not visible.`)
    if (code >= QK_MACRO && code <= QK_MACRO_MAX) {
      if (macroCount.value === undefined) throw new Error('The keyboard’s macro count is not available yet.')
      if (code - QK_MACRO >= macroCount.value) throw new Error(`Macro ${code - QK_MACRO} is not available on this keyboard.`)
    }
    advancedError.value = ''
    emit('pick', code)
  } catch (error) {
    advancedError.value = error instanceof Error ? error.message : String(error)
  }
}
</script>

<template>
  <section class="picker" aria-label="Keycode picker">
    <div class="space-y-2">
      <input
        v-model="query" aria-label="Filter keycodes" type="search" placeholder="Filter keycodes"
        class="input w-full bg-base-200"
      >
      <select v-model="languageId" aria-label="Keyboard language" class="select select-sm w-full bg-base-200">
        <option v-for="item in keyboardLanguages" :key="item.id" :value="item.id">{{ item.name }}</option>
      </select>
      <nav aria-label="Keycode categories" class="picker-menu bg-base-300 p-2">
        <button
          v-for="tab in categories" :key="tab" type="button" class="btn btn-sm btn-ghost picker-category"
          :aria-pressed="!filter && category === tab" @click="selectCategory(tab)"
        >
          {{ tab }}
        </button>
      </nav>
      <details class="px-2 text-sm">
        <summary class="cursor-pointer py-1.5">QMK code</summary>
        <form class="space-y-2 pb-2" @submit.prevent="submitCode">
          <div class="join w-full">
            <input
              v-model="advanced" type="text" class="input input-sm join-item min-w-0 flex-1 font-mono"
              aria-label="QMK code" placeholder="KC_A" :aria-invalid="!!advancedError"
              :aria-describedby="advancedError ? `${popoverId}-error` : undefined" spellcheck="false"
              @input="advancedError = ''"
            >
            <button type="submit" class="btn btn-sm join-item" :disabled="disabled || !advanced.trim()">Use</button>
          </div>
          <p v-if="advancedError" :id="`${popoverId}-error`" role="alert" class="text-xs text-error">{{ advancedError }}</p>
        </form>
      </details>
    </div>

    <div class="picker-results min-w-0 space-y-4 p-3">
      <KbPickerAnsi v-if="!filter && category === 'Basic'" :disabled="disabled" @pick="emit('pick', $event)" />
      <p v-if="!filter && category === 'Macro' && !macroChoices.length" class="text-sm text-pretty text-base-content/75" role="status">
        {{ macroCountFailed ? 'Could not read the number of macro slots.' : macroCount === 0 ? 'This keyboard reports no macro slots.' : 'Loading macro slots…' }}
      </p>
      <div v-if="!filter && category === 'Layer keys'" class="flex flex-wrap items-center gap-2 rounded-box bg-info/10 px-4 py-3">
        <span class="text-info">Layer names</span>
        <span v-for="(name, index) in layers" :key="index" class="badge badge-sm bg-base-300 tabular-nums">
          {{ index }} – {{ name || `Layer ${index}` }}
        </span>
      </div>
      <p v-if="!filter && category === 'Layer keys' && layers.length > 16" class="text-sm text-pretty text-base-content/75">
        QMK limits Layer-Tap (LT) and Layer-Mod (LM) to layers 0–15. For layers 16–31, use another layer action such as MO or TG.
      </p>
      <p v-if="!hasBasic && visibleGroups.some(group => group.wraps)" class="text-xs text-base-content/75">
        This slot has no basic keycode. Mod-Tap and Layer-Tap will use <code>KC_NO</code> (no action) for the tap.
      </p>
      <p v-if="filter && !visibleGroups.length" role="status" class="text-sm text-base-content/75">
        No keycodes match “{{ query }}”. Try a key name or QMK code.
      </p>
      <div v-for="(group, index) in visibleGroups" :key="group.name" class="picker-group flex flex-wrap items-center gap-2">
        <div class="inline-flex items-center gap-2">
          <template v-if="group.info">
            <button
              type="button" class="btn btn-sm picker-choice px-1.5 text-xs"
              :popovertarget="`${popoverId}-${index}`" :aria-label="`About ${group.name}`"
            >info</button>
            <div :id="`${popoverId}-${index}`" popover class="picker-info rounded-box bg-base-300 p-3 text-sm text-base-content shadow-lg">
              {{ group.info }}
            </div>
          </template>
          <h3 class="font-medium">{{ group.name }}</h3>
        </div>
        <template v-for="choice in group.choices" :key="choice.code">
          <button
            type="button" class="btn picker-choice"
            :data-keycode="choice.code" :disabled="disabled" :title="codeText(choice)"
            @click="emit('pick', choice.code)"
          >{{ label(choice) }}</button>
          <slot v-if="choice.code === 1 && !filter && category === 'Basic'" name="text" />
        </template>
      </div>
    </div>
  </section>
</template>

<style scoped>
.picker {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  background: color-mix(in oklab, var(--color-base-200) 65%, var(--color-base-300));
}
@media (width >= 48rem) {
  .picker { grid-template-columns: minmax(10rem, 13.75rem) minmax(0, 1fr); }
}
.picker-menu {
  display: flex;
  flex-wrap: wrap;
}
@media (width >= 48rem) {
  .picker-menu { flex-direction: column; }
}
.picker-category {
  justify-content: start;
  border-inline-start: 4px solid transparent;
  box-shadow: none;
}
.picker-category[aria-pressed="true"] {
  border-inline-start-color: var(--color-primary);
  background: var(--color-base-200);
}
.picker-choice {
  border: 0;
  background: color-mix(in oklab, var(--color-base-content) 11%, var(--color-base-200));
  box-shadow: none;
  font-weight: 500;
  white-space: normal;
  height: auto;
  min-height: var(--size);
}
.picker-choice:not(:disabled):hover { background: var(--color-primary); color: var(--color-primary-content); }
button.picker-choice:not(.btn-sm) { font-size: 1rem; padding: .5rem .75rem; }
.picker-info {
  width: min(19rem, calc(100% - 2rem));
  position-area: bottom span-right;
  position-try-fallbacks: flip-inline, flip-block;
  margin: .375rem 0 0;
}
</style>
