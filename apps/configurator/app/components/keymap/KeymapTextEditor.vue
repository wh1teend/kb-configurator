<script setup lang="ts">
import { Check, ChevronDown, Copy, Type, X } from '@lucide/vue'
import { Alert, AlertDescription, AlertTitle } from '~/components/ui/alert'
import { Badge } from '~/components/ui/badge'
import { Button } from '~/components/ui/button'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '~/components/ui/collapsible'
import { Field, FieldDescription, FieldGroup, FieldLabel } from '~/components/ui/field'
import { Popover, PopoverContent, PopoverHeader, PopoverTitle, PopoverTrigger } from '~/components/ui/popover'
import { Textarea } from '~/components/ui/textarea'
import { cn } from '~/lib/utils'
import { BASTARD_AGENT_PATH } from '~/lib/bastardAgent'
import { TextSlotOutOfSpaceError } from '~/lib/protocol/textSlots'
import { TextSlotsFull, type TextSlotLocation } from '~/lib/textSlotAllocation'

type TextMode = 'assign' | 'edit' | 'split'

const props = defineProps<{
  target: string
  slot?: number
  disabled: boolean
  triggerClass?: string
  inspect: (slot: number) => Promise<number>
  submit: (text: string, mode: TextMode, clearHistory?: boolean) => Promise<void>
}>()
const { session } = useKeyboard()
const { cache, load } = useTextSlots()
const { notify } = useNotify()
const { t, locale } = useI18n()
const id = useId()
const open = ref(false)
const setupOpen = ref(false)
const scope = (key: string) => `picker.text.${key}`
const title = computed(() => t(scope(props.slot === undefined ? 'assignTitle' : 'editTitle')))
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
const kb = computed(() => new Intl.NumberFormat(locale.value, { maximumFractionDigits: 2 }))
const capacityLabel = computed(() => {
  const space = heapFree.value
  const count = t(scope('capacity'), { bytes: bytes.value, limit: maxLen.value })
  return space === undefined ? count : `${count} · ${t(scope('heapFreeKb'), { count: kb.value.format(space / 1024) })}`
})
const canSave = computed(() => !props.disabled && ready.value && !saving.value && maxLen.value > 0
  && bytes.value <= maxLen.value && (props.slot !== undefined || bytes.value > 0) && available.value)

watch(() => [props.target, props.slot], () => { open.value = false })

function formatLocation(location: TextSlotLocation) {
  switch (location.kind) {
    case 'key':
    case 'encoder': {
      const { layer, layerName } = location
      const label = layerName
        ? t(scope('location.namedLayer'), { layer, name: layerName })
        : t(scope('location.hiddenLayer'), { layer })
      return location.kind === 'key'
        ? t(scope('location.key'), { layer: label, row: location.row, col: location.col })
        : t(scope('location.encoder'), { layer: label, encoder: location.encoder, direction: location.direction.toUpperCase() })
    }
    case 'comboResult': return t(scope('location.comboResult'), { index: location.index })
    case 'comboTrigger': return t(scope('location.comboTrigger'), { index: location.index, trigger: location.trigger })
    case 'tapDance': return t(scope('location.tapDance'), { index: location.index, action: t(scope(`location.${location.action}`)) })
    case 'pointer': return t(scope('location.pointer'), { mode: location.mode, direction: t(scope(`location.${location.direction}`)) })
  }
}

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
      throw new Error(t(scope('readError'), { detail: cache.value?.error ?? '' }))
    }
    if (slot !== undefined) {
      const original = cache.value.texts.get(slot)
      if (original === undefined) throw new Error(t(scope('slotUnavailable')))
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

watch(open, isOpen => {
  if (!isOpen) {
    generation++
    return
  }
  let showSetup = !guideSeen
  try {
    showSetup &&= localStorage.getItem(setupKey) !== 'true'
    localStorage.setItem(setupKey, 'true')
  } catch { /* Remember the first visit for this editor when storage is blocked. */ }
  setupOpen.value = showSetup
  guideSeen = true
  text.value = ''
  void prepare()
}, { flush: 'sync' })

async function submitText(mode: TextMode, clearHistory = false) {
  if (!canSave.value) return
  problem.value = ''
  heapFull.value = false
  full.value = undefined
  saving.value = true
  try {
    await props.submit(text.value, mode, clearHistory)
    open.value = false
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
    notify.success(t(scope('copied')))
  } catch {
    notify.error(t(scope('copyFailed')))
  }
}
</script>

<template>
  <Popover v-model:open="open">
    <span :title="!supported ? t(scope('unsupported')) : !available ? t(scope('slotUnavailable')) : undefined">
      <PopoverTrigger as-child>
        <Button type="button" variant="secondary" size="sm" :class="triggerClass" :disabled="disabled || !available">
          <Type aria-hidden="true" data-icon="inline-start" />
          {{ t(scope(slot === undefined ? 'trigger' : 'editTitle')) }}
        </Button>
      </PopoverTrigger>
    </span>
    <PopoverContent
      align="start" :side-offset="6" :aria-labelledby="`${id}-title`" data-text-editor
      class="max-h-(--reka-popover-content-available-height) w-96 gap-3 overflow-y-auto p-4"
    >
      <PopoverHeader class="flex flex-wrap items-center gap-2">
        <PopoverTitle :id="`${id}-title`" class="text-balance">{{ title }}</PopoverTitle>
        <Badge v-if="references > 1" variant="secondary">{{ t(scope('references'), references) }}</Badge>
      </PopoverHeader>
      <form class="flex flex-col gap-3" @submit.prevent="submitText(slot === undefined ? 'assign' : 'edit')">
        <FieldGroup class="gap-2">
          <Field class="gap-2" :data-invalid="maxLen > 0 && bytes > maxLen">
            <FieldLabel class="sr-only" :for="`${id}-text`">{{ title }}</FieldLabel>
            <Textarea
              :id="`${id}-text`" v-model="text" dir="auto" rows="3" :placeholder="t(scope('placeholder'))"
              class="resize-y whitespace-pre-wrap" :readonly="saving || (loading && slot !== undefined)"
              :aria-describedby="`${id}-size`" :aria-invalid="maxLen > 0 && bytes > maxLen"
            />
            <FieldDescription :id="`${id}-size`" :class="cn('text-xs tabular-nums', maxLen && bytes > maxLen && 'text-destructive')">
              {{ loading ? t(scope('reading')) : capacityLabel }}
            </FieldDescription>
          </Field>
        </FieldGroup>
        <div class="flex flex-wrap justify-end gap-2">
          <Button v-if="references > 1" type="button" variant="outline" size="sm" :disabled="!canSave" @click="submitText('split')">
            {{ t(scope('onlyThisKey')) }}
          </Button>
          <Button type="submit" size="sm" :disabled="!canSave">
            {{ t(scope(saving ? 'saving' : slot === undefined ? 'assign' : references > 1 ? 'changeAll' : 'save')) }}
          </Button>
        </div>
        <Alert v-if="problem" variant="destructive" role="alert">
          <AlertDescription class="wrap-anywhere">
            {{ problem }}
            <Button v-if="!ready" type="button" variant="link" size="sm" class="w-fit px-0" @click="prepare">{{ t(scope('retry')) }}</Button>
          </AlertDescription>
        </Alert>
        <Alert v-if="heapFull" variant="destructive" role="alert">
          <AlertTitle>{{ t(scope('heapFull')) }}</AlertTitle>
          <AlertDescription>
            <p v-if="heapFree !== undefined">{{ t(scope('heapFreeBytes'), heapFree) }}</p>
            <p>{{ t(scope('heapHelp')) }}</p>
          </AlertDescription>
        </Alert>
        <Alert v-if="full" variant="destructive" role="alert">
          <AlertTitle>{{ full.error.heldByHistory ? t(scope('usedByHistory')) : t(scope('allUsed'), { count: full.error.count }) }}</AlertTitle>
          <AlertDescription class="flex flex-col gap-2">
            <template v-if="full.error.heldByHistory">
              <p>{{ t(scope('clearHistoryHelp')) }}</p>
              <Button type="button" variant="outline" size="sm" class="h-auto min-h-7 w-fit whitespace-normal" :disabled="!canSave" @click="submitText(full.mode, true)">
                {{ t(scope('clearHistory')) }}
              </Button>
            </template>
            <ul v-if="full.error.usage.size" class="flex max-h-24 list-disc flex-col gap-1 overflow-y-auto ps-4 text-xs">
              <li v-for="[index, locations] in full.error.usage" :key="index" class="wrap-anywhere">
                <code>TS_{{ index }}</code>: {{ locations.map(formatLocation).join('; ') }}
              </li>
            </ul>
          </AlertDescription>
        </Alert>
      </form>
      <Collapsible v-model:open="setupOpen" class="group/setup flex flex-col gap-2 border-t border-border pt-2">
        <CollapsibleTrigger as-child>
          <Button type="button" variant="ghost" size="sm" class="h-auto min-h-7 justify-between whitespace-normal text-start">
            {{ t(scope('setup')) }}
            <ChevronDown aria-hidden="true" data-icon="inline-end" class="group-data-[state=open]/setup:rotate-180" />
          </Button>
        </CollapsibleTrigger>
        <CollapsibleContent class="flex flex-col gap-2 text-pretty text-muted-foreground">
          <p class="flex flex-wrap items-center gap-2">
            {{ t(scope('firmware')) }}
            <Badge :variant="supported ? 'secondary' : 'destructive'">
              <component :is="supported ? Check : X" aria-hidden="true" data-icon="inline-start" />
              {{ t(scope(supported ? 'detected' : 'notDetected')) }}
            </Badge>
          </p>
          <p>{{ t(scope('macos')) }}</p>
          <div class="flex flex-wrap items-center gap-1">
            <code class="min-w-0 wrap-anywhere rounded-md bg-muted px-1.5 py-1 text-xs">{{ BASTARD_AGENT_PATH }}</code>
            <Button type="button" variant="ghost" size="xs" @click="copyPath">
              <Copy aria-hidden="true" data-icon="inline-start" />
              {{ t(scope('copyPath')) }}
            </Button>
          </div>
          <p>{{ t(scope('otherPlatforms')) }}</p>
        </CollapsibleContent>
      </Collapsible>
    </PopoverContent>
  </Popover>
</template>
