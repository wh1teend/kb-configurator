<script setup lang="ts">
import KeymapTapHoldEditor from '~/components/keymap/KeymapTapHoldEditor.vue'
import { Button } from '~/components/ui/button'
import { Card, CardContent, CardFooter, CardHeader, CardTitle } from '~/components/ui/card'
import { cn } from '~/lib/utils'
import { basicKeycode, decodeKeycode, lookup } from '~/lib/keycodes'
import { layerOfKeycode } from '~/lib/layerOps'
import { keyLegend, textSlotIndex, textSlotPreview } from '~/lib/legends'
import type { ArgosTapDance } from '~/lib/protocol/argos'
import { readStoredMacros } from '~/lib/storedMacros'
import type { MacroAction } from '~/utils/macros'

const props = defineProps<{ code: number; slot: string; layer: number; disabled: boolean }>()
const emit = defineEmits<{ pick: [code: number] }>()
const { session, status } = useKeyboard()
const { layerNames } = useKeymap()
const { t } = useI18n()
const { language } = useKeyboardLanguage()
const { cache: textSlots } = useTextSlots()
const heading = useId()
const decoded = computed(() => decodeKeycode(props.code))
const textSlot = computed(() => textSlotIndex(props.code))
const tapDance = computed(() => decoded.value.kind === 'tap-dance' ? props.code & 0xff : undefined)
const macro = computed(() => decoded.value.kind === 'macro' || lookup(props.code)?.group === 'macro'
  ? props.code & 0x7f : undefined)
const tapDanceData = shallowRef<ArgosTapDance>()
const macroActions = shallowRef<MacroAction[]>()
const readProblem = ref('')
const removeMods = computed(() => ['mods', 'mod-tap', 'layer-tap'].includes(decoded.value.kind) ? basicKeycode(props.code) : undefined)
const canEditDance = computed(() => tapDance.value !== undefined && tapDance.value < (session.value?.info.argos?.tapDanceCount ?? 0))

function keyName(code: number): string {
  if (code === 0) return t('common.none')
  if (code === 1) return t('keymap.transparent')
  const slot = textSlotIndex(code)
  if (slot !== undefined) return t('keymap.textSlotNumber', { index: slot })
  const kind = decodeKeycode(code).kind
  if (kind === 'tap-dance') return t('keymap.tapDanceNumber', { index: code & 0xff })
  if (kind === 'macro' || lookup(code)?.group === 'macro') return t('keymap.macroNumber', { index: code & 0x7f })
  const { label, badge, secondary } = keyLegend(code, language.value, layerNames.value, undefined, t)
  const hold = badge?.replace('.', ' ') || t('common.none')
  if (kind === 'mod-tap' || kind === 'layer-tap') {
    return t(kind === 'mod-tap' ? 'keymap.modTap' : 'keymap.layerTap', { hold, tap: label || t('common.none') })
  }
  if (kind === 'mods' && badge) return `${hold} + ${label}`
  if (kind === 'layer') return secondary ?? label
  if (kind === 'one-shot-mod') return t('keymap.oneShot', { hold })
  return label
}

function macroPreview(actions: MacroAction[]) {
  const labels = actions.slice(0, 3).map((step) => {
    if (step.kind === 'text') return t('keymap.macroText', { text: textSlotPreview(step.text, 32) })
    if (step.kind === 'delay') return t('keymap.macroDelay', { ms: step.ms })
    if (step.kind === 'raw') return t('keymap.macroRaw')
    return t(`keymap.macroSteps.${step.kind}`, { key: keyName(step.keycode) })
  })
  return labels.length ? labels.join(' · ') + (actions.length > labels.length ? ' …' : '') : t('keymap.empty')
}

const details = computed<{ label: string; value: string }[]>(() => {
  const dance = tapDanceData.value
  if (tapDance.value !== undefined) {
    return dance ? [
      { label: 'actions.gesture.onTap', value: keyName(dance.onTap) },
      { label: 'actions.gesture.onHold', value: keyName(dance.onHold) },
      { label: 'actions.gesture.onDoubleTap', value: keyName(dance.onDoubleTap) },
      { label: 'actions.gesture.onTapHold', value: keyName(dance.onTapHold) },
    ] : [{ label: 'keymap.actionsLabel', value: t(readProblem.value || 'keymap.readingValue') }]
  }
  if (textSlot.value !== undefined) {
    const slots = textSlots.value
    const text = slots?.texts.get(textSlot.value)
    const value = !slots || (slots.info && textSlot.value >= slots.info.slotCount) ? t('keymap.unavailable')
      : text !== undefined ? (text || t('keymap.empty')) : t(slots.error ? 'keymap.textSlotReadError' : 'keymap.readingValue')
    return [{ label: 'keymap.textLabel', value }]
  }
  if (macro.value !== undefined) {
    return [{ label: 'keymap.macroLabel', value: macroActions.value ? macroPreview(macroActions.value) : t(readProblem.value || 'keymap.loading') }]
  }
  const { code } = props
  const { kind } = decoded.value
  const target = layerOfKeycode(code)
  const layer = target === undefined ? '' : layerNames.value[target] || t('keymap.layerNumber', { index: target })
  if (kind === 'mod-tap' || kind === 'layer-tap') {
    return [
      { label: 'keymap.tapLabel', value: keyName(basicKeycode(code) ?? 0) },
      { label: 'actions.gesture.onHold', value: layer || keyLegend(code, language.value).badge?.replace('.', ' ') || t('common.none') },
    ]
  }
  return layer ? [{ label: 'keymap.layerLabel', value: layer }] : []
})

watch([session, status, tapDance, macro], async ([device, connection, danceIndex, macroIndex], _, onCleanup) => {
  let active = true
  onCleanup(() => { active = false })
  tapDanceData.value = undefined
  macroActions.value = undefined
  readProblem.value = ''
  if (danceIndex === undefined && macroIndex === undefined) return
  if (!device || connection !== 'connected') {
    readProblem.value = 'keymap.keyboardUnavailable'
    return
  }
  try {
    if (danceIndex !== undefined) {
      if (!device.argos || danceIndex >= (device.info.argos?.tapDanceCount ?? 0)) {
        readProblem.value = 'keymap.unavailable'
        return
      }
      const dance = await device.argos.getTapDance(danceIndex)
      if (active) tapDanceData.value = dance
    } else if (macroIndex !== undefined) {
      const stored = await readStoredMacros(device)
      if (!active) return
      if (macroIndex >= stored.macros.length) readProblem.value = 'keymap.unavailable'
      else if (stored.interrupted) readProblem.value = 'keymap.macroInterrupted'
      else macroActions.value = stored.macros[macroIndex]
    }
  } catch {
    if (active) readProblem.value = danceIndex === undefined ? 'keymap.macroReadError' : 'actions.readError'
  }
}, { immediate: true })
</script>

<template>
  <Card role="region" size="sm" data-key-inspector :aria-labelledby="heading" class="@container gap-2">
    <CardHeader class="px-3">
      <CardTitle :id="heading" role="heading" aria-level="2" class="text-balance wrap-anywhere" aria-live="polite">
        <!-- Tap and hold are listed below, so the title names only the kind. -->
        {{ t('keymap.keyTitle', { name: decoded.kind === 'mod-tap' ? t('keymap.modTapTitle') : decoded.kind === 'layer-tap' ? t('keymap.layerTapTitle') : keyName(code) }) }}
      </CardTitle>
    </CardHeader>
    <CardContent v-if="details.length" class="px-3">
      <dl class="flex flex-col gap-1 text-xs text-muted-foreground" aria-live="polite">
        <div v-for="{ label, value } in details" :key="label">
          <dt class="inline">{{ t('keymap.detailLabel', { label: t(label) }) }}</dt>
          <dd
            :dir="label === 'keymap.textLabel' ? 'auto' : undefined"
            :class="cn('wrap-anywhere', label === 'keymap.textLabel' ? 'max-h-20 overflow-auto whitespace-pre-wrap' : 'ml-1 inline')"
          >{{ value }}</dd>
        </div>
      </dl>
    </CardContent>
    <!-- On a wide card (between the halves) two columns keep it short enough to clear the thumb keys. -->
    <CardFooter class="grid gap-1 px-3 @[14rem]:grid-cols-2 *:[[data-slot=button]]:h-auto *:[[data-slot=button]]:min-h-7 *:[[data-slot=button]]:py-1 *:[[data-slot=button]]:whitespace-normal">
      <div v-if="textSlot !== undefined" class="@[14rem]:col-span-2">
        <slot name="text" :slot="textSlot" />
      </div>
      <KeymapTapHoldEditor
        v-if="decoded.kind === 'mod-tap' || decoded.kind === 'layer-tap'"
        :key="slot" :slot="slot" :disabled="disabled"
      />
      <Button v-if="removeMods !== undefined" type="button" size="sm" variant="secondary" :disabled="disabled" @click="emit('pick', removeMods)">
        {{ t(decoded.kind === 'mods' ? 'keymap.removeMods' : 'keymap.removeHold') }}
      </Button>
      <Button type="button" size="sm" variant="secondary" :disabled="disabled || code === 1" @click="emit('pick', 1)">
        {{ t('keymap.makeTransparent') }}
      </Button>
      <Button type="button" size="sm" variant="destructive" :disabled="disabled || code === 0" @click="emit('pick', 0)">
        {{ t('keymap.deleteKey') }}
      </Button>
      <Button v-if="canEditDance" as-child size="sm" variant="link" class="@[14rem]:col-span-2">
        <NuxtLink
          :class="cn(disabled && 'pointer-events-none opacity-60')" :aria-disabled="disabled || undefined"
          :to="{ path: '/keymap', query: { tab: 'tapdance', layer, key: slot, dance: tapDance } }"
          @click="disabled && $event.preventDefault()"
        >
          {{ t('keymap.editTapDance') }}
        </NuxtLink>
      </Button>
    </CardFooter>
  </Card>
</template>
