<script setup lang="ts">
import KbPickerAnsi from './KbPickerAnsi.vue'
import { ChevronDown, Info } from '@lucide/vue'
import { Alert, AlertDescription, AlertTitle } from '~/components/ui/alert'
import { Badge } from '~/components/ui/badge'
import { Button } from '~/components/ui/button'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '~/components/ui/collapsible'
import { Empty, EmptyDescription, EmptyHeader } from '~/components/ui/empty'
import { Field, FieldError, FieldGroup, FieldLabel } from '~/components/ui/field'
import { Input } from '~/components/ui/input'
import { Popover, PopoverContent, PopoverTrigger } from '~/components/ui/popover'
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from '~/components/ui/select'
import { Skeleton } from '~/components/ui/skeleton'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '~/components/ui/tooltip'
import {
  basicKeycode, decodeKeycode, formatMods, hex, KeycodeParseError, keycodeTable, lookup, MOD, parseKeycode, QK_KB, QK_MACRO, QK_MACRO_MAX, withLayerTap, withModTap,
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
const { t } = useI18n()

const categories = ['basic', 'modifiers', 'modTap', 'lighting', 'macro', 'audio', 'layer', 'mouse', 'other'] as const
type Category = typeof categories[number]
type Choice = { code: number; label?: string; text?: string; terms?: string; description?: string }
type Group = { id: string; name: string; choices: Choice[]; info?: string; wraps?: boolean }
const category = ref<Category>('basic')
const query = ref('')
const filter = computed(() => query.value.trim().toLowerCase())
const advanced = ref('')
const advancedIssue = shallowRef<{ key: string; params?: Record<string, string | number> }>()
const advancedError = computed(() => advancedIssue.value ? t(advancedIssue.value.key, advancedIssue.value.params ?? {}) : '')
const formId = useId()
const groupName = (id: string) => t(`picker.category.${id}`)
const macroCount = ref<number>()
const macroCountFailed = ref(false)
const macroChoices = computed<Choice[]>(() =>
  Array.from({ length: Math.min(macroCount.value ?? 0, QK_MACRO_MAX - QK_MACRO + 1) }, (_, index) => ({
    code: QK_MACRO + index, label: t('keycodes.description.macro', { index }),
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
const layerFns = ['DF', 'PDF', 'MO', 'LT', 'OSL', 'TG', 'TO', 'TT'] as const

function group(id: string, choices: Choice[], info?: string, wraps?: boolean): Group {
  return { id, name: groupName(id), choices, info, wraps }
}

const catalog = computed<Record<Category, Group[]>>(() => ({
  basic: [
    group('ansi', ansi),
    group('keypad', keypad),
    group('other', remainingBasic),
  ],
  modifiers: [
    group('modifiers', modifiers, t('picker.help.modifiers')),
    group('oneShots', oneShots, t('picker.help.oneShots')),
  ],
  modTap: [group('modTap', singleMods.map(mask => ({
    code: withModTap(mask, props.current), label: modChoice(mask), terms: formatMods(mask),
  })), t('picker.help.modTap'), true)],
  lighting: [
    group('backlight', backlight.slice(0, -1)),
    group('rgb', [...named('underglow'), ...named('rgb_matrix')]),
    group('led', named('led_matrix')),
    group('other', [...lightingOthers, ...named('rgb').filter(({ code }) => code < 0x782b || code > 0x7834)]),
  ],
  macro: macroChoices.value.length ? [group('macro', macroChoices.value)] : [],
  audio: [group('audio', named('audio'))],
  layer: layerFns.map(fn => ({
    id: fn, name: `${fn}: ${t(`picker.layerAction.${fn}`)}`, info: t(`picker.help.${fn}`), wraps: fn === 'LT',
    choices: layers.value.slice(0, fn === 'LT' ? 16 : 32).map((name, index) => ({
      code: fn === 'LT' ? withLayerTap(index, props.current) : parseKeycode(`${fn}(${index})`),
      label: `${fn}${index}`, terms: name,
    })),
  })),
  mouse: [
    group('mouse', named('mouse')),
    group('mouseConfig', named('pointer')),
  ],
  other: [
    group('sequencer', named('sequencer')),
    group('midi', named('midi')),
    group('joystick', named('joystick')),
    group('quantum', named('quantum', 'magic', 'steno', 'swap_hands')),
    group('keyboard', Array.from({ length: 32 }, (_, index) => ({
      code: QK_KB + index, label: t('picker.keyboardSlot', { index }), text: `QK_KB_${index}`, description: t('picker.keyboardSlot', { index }),
    }))),
    group('user', named('user')),
    group('programmable', named('programmable_button')),
    group('connection', named('connection')),
  ],
}))

function label(choice: Choice) {
  return choice.label ?? pickerLabel(choice.code, language.value)
}

function codeText(choice: Choice) {
  return choice.text ?? decodeKeycode(choice.code).text
}

function choiceTitle(choice: Choice) {
  return choice.description ? `${choice.description} · ${codeText(choice)}` : keyLegend(choice.code, language.value, props.layerNames, undefined, t).title
}

const visibleGroups = computed(() => {
  const term = filter.value
  if (!term) return catalog.value[category.value].filter(group => group.id !== 'ansi')

  return categories.flatMap(tab => catalog.value[tab].flatMap(group => {
    const choices = group.choices.filter(choice => {
      const entry = lookup(choice.code)
      const text = [label(choice), entry?.name, entry?.label, codeText(choice), hex(choice.code), choice.terms, choiceTitle(choice)]
      return text.some(part => part?.toLowerCase().includes(term))
    })
    return choices.length ? [{ ...group, id: `${tab}-${group.id}`, name: `${groupName(tab)} · ${group.name}`, choices }] : []
  }))
})

function selectCategory(tab: Category) {
  category.value = tab
  query.value = ''
}

function submitCode() {
  if (props.disabled) return
  let code: number
  try {
    code = parseKeycode(advanced.value)
  } catch (error) {
    advancedIssue.value = error instanceof KeycodeParseError
      ? { key: `keycodes.error.${error.reason}`, params: error.params }
      : { key: 'picker.invalidCode' }
    return
  }
  const targetLayer = layerOfKeycode(code)
  if (targetLayer !== undefined && targetLayer >= layers.value.length) {
    advancedIssue.value = { key: 'picker.hiddenLayer', params: { index: targetLayer } }
    return
  }
  if (code >= QK_MACRO && code <= QK_MACRO_MAX) {
    if (macroCount.value === undefined) {
      advancedIssue.value = { key: 'picker.macroCountUnavailable' }
      return
    }
    if (code - QK_MACRO >= macroCount.value) {
      advancedIssue.value = { key: 'picker.macroUnavailable', params: { index: code - QK_MACRO } }
      return
    }
  }
  advancedIssue.value = undefined
  emit('pick', code)
}
</script>

<template>
  <section
    class="grid min-w-0 grid-cols-[minmax(0,1fr)] rounded-lg border border-border bg-card text-card-foreground lg:grid-cols-[13.5rem_minmax(0,1fr)]"
    :aria-label="t('picker.title')"
  >
    <div class="flex min-w-0 flex-col gap-3 border-b border-border p-3 lg:border-e lg:border-b-0">
      <FieldGroup class="gap-2">
        <Field>
          <FieldLabel class="sr-only" :for="`${formId}-search`">{{ t('picker.filter') }}</FieldLabel>
          <Input :id="`${formId}-search`" v-model="query" type="search" :placeholder="t('picker.filter')" />
        </Field>
        <Field>
          <FieldLabel class="sr-only" :for="`${formId}-language`">{{ t('picker.language') }}</FieldLabel>
          <Select v-model="languageId">
            <SelectTrigger
              :id="`${formId}-language`" :aria-label="t('picker.language')"
              class="min-h-8 w-full whitespace-normal py-1.5 text-start data-[size=default]:h-auto *:data-[slot=select-value]:line-clamp-none"
            >
              <SelectValue>{{ t(`picker.layouts.${languageId}`) }}</SelectValue>
            </SelectTrigger>
            <SelectContent>
              <SelectGroup>
                <SelectItem v-for="item in keyboardLanguages" :key="item.id" :value="item.id">
                  {{ t(`picker.layouts.${item.id}`) }}
                </SelectItem>
              </SelectGroup>
            </SelectContent>
          </Select>
        </Field>
      </FieldGroup>
      <nav :aria-label="t('picker.categories')" class="flex flex-wrap gap-1 lg:flex-col">
        <Button
          v-for="tab in categories" :key="tab" type="button" size="sm" class="justify-start"
          :variant="!filter && category === tab ? 'secondary' : 'ghost'"
          :aria-pressed="!filter && category === tab" @click="selectCategory(tab)"
        >
          {{ groupName(tab) }}
        </Button>
      </nav>
      <Collapsible class="group/code flex flex-col gap-2">
        <CollapsibleTrigger as-child>
          <Button type="button" variant="outline" size="sm" class="w-full justify-between">
            {{ t('picker.qmkCode') }}
            <ChevronDown aria-hidden="true" data-icon="inline-end" class="group-data-[state=open]/code:rotate-180" />
          </Button>
        </CollapsibleTrigger>
        <CollapsibleContent>
          <form @submit.prevent="submitCode">
            <FieldGroup class="gap-2">
              <Field class="gap-2" :data-invalid="!!advancedError">
                <FieldLabel class="sr-only" :for="`${formId}-code`">{{ t('picker.qmkCode') }}</FieldLabel>
                <div class="flex gap-1.5">
                  <Input
                    :id="`${formId}-code`" v-model="advanced" type="text" class="min-w-0 flex-1 font-mono"
                    placeholder="KC_A" :aria-invalid="!!advancedError"
                    :aria-describedby="advancedError ? `${formId}-error` : undefined" spellcheck="false"
                    @update:model-value="advancedIssue = undefined"
                  />
                  <Button type="submit" size="sm" :disabled="disabled || !advanced.trim()">{{ t('picker.useCode') }}</Button>
                </div>
                <FieldError v-if="advancedError" :id="`${formId}-error`" role="alert">{{ advancedError }}</FieldError>
              </Field>
            </FieldGroup>
          </form>
        </CollapsibleContent>
      </Collapsible>
    </div>

    <div class="picker-results flex min-w-0 flex-col gap-4 p-3">
      <TooltipProvider>
        <KbPickerAnsi v-if="!filter && category === 'basic'" :disabled="disabled" @pick="emit('pick', $event)" />
        <template v-if="!filter && category === 'macro' && !macroChoices.length">
          <Alert v-if="macroCountFailed" variant="destructive" role="status">
            <AlertDescription>{{ t('picker.macroCountFailed') }}</AlertDescription>
          </Alert>
          <Empty v-else-if="macroCount === 0" role="status">
            <EmptyHeader><EmptyDescription>{{ t('picker.noMacroSlots') }}</EmptyDescription></EmptyHeader>
          </Empty>
          <div v-else class="flex flex-wrap gap-2" role="status" :aria-label="t('picker.loadingMacros')">
            <Skeleton v-for="index in 4" :key="index" class="h-8 w-20" />
          </div>
        </template>
        <Alert v-if="!filter && category === 'layer'">
          <AlertTitle>{{ t('picker.layerNames') }}</AlertTitle>
          <AlertDescription class="flex flex-wrap gap-2">
            <Badge v-for="(name, index) in layers" :key="index" variant="secondary" class="h-auto whitespace-normal tabular-nums">
              {{ index }} – {{ name || t('keymap.layerNumber', { index }) }}
            </Badge>
            <p v-if="layers.length > 16" class="w-full text-pretty">{{ t('picker.layerLimit') }}</p>
          </AlertDescription>
        </Alert>
        <Alert v-if="!hasBasic && visibleGroups.some(group => group.wraps)">
          <AlertDescription>{{ t('picker.noBasicKeycode') }}</AlertDescription>
        </Alert>
        <Empty v-if="filter && !visibleGroups.length" role="status">
          <EmptyHeader><EmptyDescription class="wrap-anywhere">{{ t('picker.noMatches', { query }) }}</EmptyDescription></EmptyHeader>
        </Empty>
        <div v-for="group in visibleGroups" :key="group.id" class="flex flex-col gap-2">
          <div class="flex min-w-0 items-center gap-1.5">
            <h3 class="min-w-0 text-sm font-medium text-muted-foreground">{{ group.name }}</h3>
            <Popover v-if="group.info">
              <PopoverTrigger as-child>
                <Button type="button" variant="ghost" size="icon-xs" :aria-label="t('picker.about', { group: group.name })">
                  <Info aria-hidden="true" />
                </Button>
              </PopoverTrigger>
              <PopoverContent align="start" :aria-label="t('picker.about', { group: group.name })" class="text-pretty">
                {{ group.info }}
              </PopoverContent>
            </Popover>
          </div>
          <div class="flex flex-wrap items-center gap-1.5">
            <template v-for="choice in group.choices" :key="choice.code">
              <Tooltip>
                <TooltipTrigger as-child>
                  <Button
                    type="button" variant="secondary" size="sm" class="h-auto min-h-8 max-w-full whitespace-normal"
                    :data-keycode="choice.code" :disabled="disabled" @click="emit('pick', choice.code)"
                  >
                    {{ label(choice) }}
                  </Button>
                </TooltipTrigger>
                <TooltipContent>{{ choiceTitle(choice) }}</TooltipContent>
              </Tooltip>
              <slot v-if="choice.code === 1 && !filter && category === 'basic'" name="text" />
            </template>
          </div>
        </div>
      </TooltipProvider>
    </div>
  </section>
</template>
