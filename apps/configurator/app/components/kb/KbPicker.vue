<script setup lang="ts">
import KbPickerAnsi from './KbPickerAnsi.vue'
import KbPickerChoice from './KbPickerChoice.vue'
import { recentPickedKeycodes } from './pickedKeycodes'
import { ChevronDown, Info, Search } from '@lucide/vue'
import { Alert, AlertDescription, AlertTitle } from '~/components/ui/alert'
import { Badge } from '~/components/ui/badge'
import { Button } from '~/components/ui/button'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '~/components/ui/collapsible'
import { Empty, EmptyDescription, EmptyHeader } from '~/components/ui/empty'
import { Field, FieldError, FieldGroup, FieldLabel } from '~/components/ui/field'
import { Input } from '~/components/ui/input'
import { InputGroup, InputGroupAddon, InputGroupInput } from '~/components/ui/input-group'
import { Popover, PopoverContent, PopoverTrigger } from '~/components/ui/popover'
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from '~/components/ui/select'
import { Skeleton } from '~/components/ui/skeleton'
import { ToggleGroup, ToggleGroupItem } from '~/components/ui/toggle-group'
import { TooltipProvider } from '~/components/ui/tooltip'
import {
  basicKeycode, decodeKeycode, formatMods, hex, KeycodeParseError, keycodeTable, lookup, MOD, parseKeycode, QK_KB, QK_MACRO, QK_MACRO_MAX, withLayerTap, withModTap, withTapKey,
} from '~/lib/keycodes'
import { layerOfKeycode } from '~/lib/layerOps'
import { keyboardLanguages, keyLegend, pickerLabel } from '~/lib/legends'
import { usePickerMacroCount } from '~/composables/usePickerMacroCount'

const props = defineProps<{
  layerCount: number
  layerNames?: readonly string[]
  current?: number
  disabled?: boolean
  allowKeycodeDrag?: boolean
  registerCommands?: boolean
}>()
// `picked` is the choice itself; `code` is what to write (a plain key keeps the current hold).
const emit = defineEmits<{ pick: [code: number, picked: number] }>()
const { languageId, language } = useKeyboardLanguage()
const { session, status } = useKeyboard()
const { t } = useI18n()
const { open: commandPaletteOpen, register } = useCommands()

const categories = ['basic', 'modifiers', 'modTap', 'lighting', 'macro', 'audio', 'layer', 'mouse', 'other'] as const
type Category = typeof categories[number]
type Choice = { code: number; label?: string; text?: string; terms?: string; description?: string }
type Group = { id: string; name: string; choices: Choice[]; info?: string; wraps?: boolean }
const category = ref<Category>('basic')
const recentCodes = recentPickedKeycodes()
const query = ref('')
const filter = computed(() => normalize(query.value.trim()))
const advanced = ref('')
const recentDemand = ref(false)
const advancedIssue = shallowRef<{ key: string; params?: Record<string, string | number> }>()
const advancedError = computed(() => advancedIssue.value ? t(advancedIssue.value.key, advancedIssue.value.params ?? {}) : '')
const formId = useId()
const groupName = (id: string) => t(`picker.category.${id}`)
const advancedMacro = computed(() => {
  if (!advanced.value.trim()) return false
  try {
    const code = parseKeycode(advanced.value)
    return code >= QK_MACRO && code <= QK_MACRO_MAX
  } catch { return false }
})
const { count: macroCount, failed: macroCountFailed } = usePickerMacroCount(session, () => status.value === 'connected'
  && (category.value === 'macro' || !!filter.value || advancedMacro.value || recentDemand.value
    || (!!props.registerCommands && !props.disabled && commandPaletteOpen.value)))
const macroChoices = computed<Choice[]>(() =>
  Array.from({ length: Math.min(macroCount.value ?? 0, QK_MACRO_MAX - QK_MACRO + 1) }, (_, index) => ({
    code: QK_MACRO + index, label: t('keycodes.description.macro', { index }),
  })),
)

const layers = computed(() => props.layerNames?.slice(0, props.layerCount) ?? Array.from({ length: props.layerCount }, () => ''))
const hasBasic = computed(() => basicKeycode(props.current) !== undefined)
const remainingBasic = keycodeTable.filter(({ code, group }) =>
  (code < 0x04 || code === 0x32 || (code >= 0x64 && code < 0xe0))
  && (group !== 'mouse' || (code >= 0xd1 && code <= 0xd3) || code >= 0xdd),
)
  .map(({ code }) => ({ code }))
const ansi = keycodeTable
  .filter(({ code }) => (code >= 0x04 && code <= 0x63 && code !== 0x32) || (code >= 0xe0 && code <= 0xe7))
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
    // Older firmware ignores these keycodes.
    ...session.value?.info.osKeys ? [group('osShortcuts', named('os'))] : [],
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

function normalize(text: string) {
  return text.toLowerCase().replaceAll('ё', 'е')
}

function searchTerms(choice: Choice, group?: string, category?: string) {
  const entry = lookup(choice.code)
  const source = codeText(choice)
  return [
    label(choice), choiceTitle(choice), source, source.replace(/\s+/g, ''), hex(choice.code),
    entry?.name, entry?.label, ...(entry?.aliases ?? []), choice.terms, group, category,
  ].filter((part): part is string => !!part)
}

function storedChoice(code: number): Choice {
  const decoded = decodeKeycode(code)
  return decoded.kind === 'basic' || decoded.kind === 'named' ? { code } : { code, label: decoded.text }
}

const recentChoices = computed(() => recentCodes.value.map(storedChoice))
const searchableGroups = computed(() => categories.flatMap(tab => catalog.value[tab].map(group => {
  const name = groupName(tab)
  return {
    ...group,
    id: `${tab}-${group.id}`,
    name: group.name === name ? name : `${name} · ${group.name}`,
    index: group.choices.map(choice => {
      const terms = searchTerms(choice, group.name, name)
      return { choice, terms, normalized: terms.map(normalize) }
    }),
  }
})))

const commandChoices = computed(() => {
  const seen = new Set<number>()
  return searchableGroups.value.flatMap(group => group.index.flatMap(({ choice, terms }) => {
    if (seen.has(choice.code)) return []
    seen.add(choice.code)
    return [{
      id: `keycode:${choice.code}`, group: 'keycodes' as const,
      label: t('picker.commandKeycode', { key: label(choice), code: codeText(choice) }),
      keywords: terms,
      run: () => pick(choice.code),
    }]
  }))
})
register(() => props.registerCommands && !props.disabled ? commandChoices.value : [])

const visibleGroups = computed(() => {
  const term = filter.value
  if (!term) return catalog.value[category.value].filter(group => group.id !== 'ansi')

  const matches = searchableGroups.value.flatMap(group => {
    const choices = group.index
      .filter(({ normalized }) => normalized.some(part => part.includes(term)))
      .map(({ choice }) => choice)
    return choices.length ? [{ ...group, choices }] : []
  })

  // The explicit QMK form may refer to a valid combination not shown in the catalog.
  const exact = query.value.trim()
  if (!exact.includes('(') && !/^0x[\da-f]+$|^[a-z][\da-z_]*_[\da-z_]+$/i.test(exact)) return matches
  try {
    const code = parseKeycode(exact)
    if (!issueForCode(code) && !matches.some(group => group.choices.some(choice => choice.code === code))) {
      return [{ id: 'exact', name: t('picker.qmkCode'), choices: [storedChoice(code)], index: [] }, ...matches]
    }
  } catch { /* Partial QMK input is still a useful search. */ }
  return matches
})

function selectCategory(tab: unknown) {
  if (typeof tab !== 'string' || !categories.includes(tab as Category)) return
  category.value = tab as Category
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
  advancedIssue.value = issueForCode(code)
  // A typed code is meant whole, so it does not keep the current hold.
  if (!advancedIssue.value) emitCode(code)
}

function issueForCode(code: number) {
  const targetLayer = layerOfKeycode(code)
  if (targetLayer !== undefined && targetLayer >= layers.value.length) {
    return { key: 'picker.hiddenLayer', params: { index: targetLayer } }
  }
  if (code >= QK_MACRO && code <= QK_MACRO_MAX) {
    if (macroCount.value === undefined) return { key: 'picker.macroCountUnavailable' }
    if (code - QK_MACRO >= macroCount.value) return { key: 'picker.macroUnavailable', params: { index: code - QK_MACRO } }
  }
}

function pick(code: number) {
  emitCode(withTapKey(props.current, code), code)
}

function emitCode(code: number, picked = code) {
  if (props.disabled || issueForCode(code)) return
  emit('pick', code, picked)
}
</script>

<template>
  <section class="min-w-0 rounded-xl border bg-card text-card-foreground" :aria-label="t('picker.title')">
    <TooltipProvider>
      <div class="flex min-w-0 flex-col gap-3 border-b p-3 sm:p-4">
        <Collapsible class="group/code flex min-w-0 flex-col gap-2">
          <FieldGroup class="flex-row flex-wrap items-center gap-2">
            <Field class="min-w-0 flex-1 basis-52">
              <FieldLabel class="sr-only" :for="`${formId}-search`">{{ t('picker.filter') }}</FieldLabel>
              <InputGroup>
                <InputGroupInput
                  :id="`${formId}-search`" v-model="query" type="search"
                  :placeholder="t('picker.filter')" autocomplete="off" spellcheck="false"
                />
                <InputGroupAddon><Search aria-hidden="true" /></InputGroupAddon>
              </InputGroup>
            </Field>
            <Field class="w-auto min-w-0 flex-none">
              <FieldLabel class="sr-only" :for="`${formId}-language`">{{ t('picker.language') }}</FieldLabel>
              <Select v-model="languageId">
                <SelectTrigger
                  :id="`${formId}-language`" :aria-label="t('picker.language')"
                  class="min-h-8 max-w-56 whitespace-normal py-1.5 text-start data-[size=default]:h-auto *:data-[slot=select-value]:line-clamp-none"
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
            <CollapsibleTrigger as-child>
              <Button type="button" variant="outline">
                {{ t('picker.qmkCode') }}
                <ChevronDown aria-hidden="true" data-icon="inline-end" class="group-data-[state=open]/code:rotate-180" />
              </Button>
            </CollapsibleTrigger>
            <slot name="text" />
          </FieldGroup>
          <CollapsibleContent class="max-w-sm">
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
        <div v-if="recentChoices.length" class="flex min-w-0 flex-wrap items-baseline gap-x-3 gap-y-2" role="group" :aria-label="t('picker.recent')"
          @pointerenter="recentDemand = recentCodes.some(code => code >= QK_MACRO && code <= QK_MACRO_MAX)"
          @focusin="recentDemand = recentCodes.some(code => code >= QK_MACRO && code <= QK_MACRO_MAX)">
          <span class="text-xs font-medium text-muted-foreground">{{ t('picker.recent') }}</span>
          <div class="flex min-w-0 flex-wrap items-center gap-1.5">
            <KbPickerChoice
              v-for="choice in recentChoices" :key="choice.code" :code="choice.code" :title="choiceTitle(choice)"
              :disabled="disabled || !!issueForCode(choice.code)" :allow-drag="allowKeycodeDrag && !issueForCode(choice.code)"
              @pick="pick"
            >
              <span class="wrap-anywhere font-mono text-xs">{{ label(choice) }}</span>
            </KbPickerChoice>
          </div>
        </div>
        <div class="-m-1 min-w-0 overflow-x-auto p-1">
          <ToggleGroup
            type="single" size="sm" :spacing="1" :model-value="filter ? '' : category"
            class="bg-muted p-1" :aria-label="t('picker.categories')" @update:model-value="selectCategory"
          >
            <ToggleGroupItem
              v-for="tab in categories" :key="tab" :value="tab"
              class="whitespace-nowrap data-[state=on]:bg-background data-[state=on]:text-primary"
            >
              {{ groupName(tab) }}
            </ToggleGroupItem>
          </ToggleGroup>
        </div>
        <p v-if="allowKeycodeDrag" class="hidden text-xs text-muted-foreground md:block">{{ t('picker.dragHint') }}</p>
      </div>

      <div class="picker-results flex min-w-0 flex-col gap-4 p-3 sm:p-4">
        <KbPickerAnsi v-if="!filter && category === 'basic'" :disabled="disabled" :allow-drag="allowKeycodeDrag" @pick="pick" />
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
            <Badge
              v-for="(name, index) in layers" :key="index" variant="outline"
              class="h-7 gap-1.5 rounded-full px-2.5 whitespace-nowrap" :style="{ '--layer-color': `var(--layer-${index % 8})` }"
            >
              <span class="size-2 shrink-0 rounded-full bg-(--layer-color)" aria-hidden="true" />
              <span class="font-mono text-xs">{{ index }}</span>
              <!-- Same as the layer pills above the board: unnamed layers show only their number. -->
              <span v-if="name && name !== t('keymap.layerNumber', { index })" class="text-foreground">{{ name }}</span>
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
            <KbPickerChoice
              v-for="choice in group.choices" :key="choice.code" :code="choice.code" :title="choiceTitle(choice)"
              :disabled="disabled" :allow-drag="allowKeycodeDrag" @pick="pick"
            >
              {{ label(choice) }}
            </KbPickerChoice>
          </div>
        </div>
      </div>
    </TooltipProvider>
  </section>
</template>
