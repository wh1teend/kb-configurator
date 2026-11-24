<script setup lang="ts">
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
const removeMods = computed(() => decoded.value.kind === 'mods' ? basicKeycode(props.code) : undefined)
const canEditDance = computed(() => tapDance.value !== undefined && tapDance.value < (session.value?.info.argos?.tapDanceCount ?? 0))

function keyName(code: number): string {
  if (code === 0) return 'None'
  if (code === 1) return 'Transparent'
  const slot = textSlotIndex(code)
  if (slot !== undefined) return `Text slot ${slot}`
  const kind = decodeKeycode(code).kind
  if (kind === 'tap-dance') return `Tap Dance ${code & 0xff}`
  if (kind === 'macro' || lookup(code)?.group === 'macro') return `Macro ${code & 0x7f}`
  const { label, badge, secondary } = keyLegend(code, language.value, layerNames.value)
  const hold = badge?.replace('.', ' ') || 'None'
  if (kind === 'mod-tap' || kind === 'layer-tap') {
    const type = kind === 'mod-tap' ? 'Mod-Tap' : 'Layer-Tap'
    return `${type}: ${hold} / ${label || 'None'}`
  }
  if (kind === 'mods' && badge) return `${hold} + ${label}`
  if (kind === 'layer') return secondary ?? label
  if (kind === 'one-shot-mod') return `One-shot: ${hold}`
  return label
}

function macroPreview(actions: MacroAction[]) {
  const labels = actions.slice(0, 3).map((step) => {
    if (step.kind === 'text') return `“${textSlotPreview(step.text, 32)}”`
    if (step.kind === 'delay') return `${step.ms} ms delay`
    if (step.kind === 'raw') return 'Raw bytes'
    const verb = { tap: 'Tap', down: 'Press', up: 'Release' }[step.kind]
    return `${verb} ${keyName(step.keycode)}`
  })
  return labels.length ? labels.join(' · ') + (actions.length > labels.length ? ' …' : '') : 'Empty'
}

const details = computed<{ label: string; value: string }[]>(() => {
  const dance = tapDanceData.value
  if (tapDance.value !== undefined) {
    return dance ? [
      { label: 'Single tap', value: keyName(dance.onTap) },
      { label: 'Hold', value: keyName(dance.onHold) },
      { label: 'Double tap', value: keyName(dance.onDoubleTap) },
      { label: 'Tap and hold', value: keyName(dance.onTapHold) },
    ] : [{ label: 'Actions', value: readProblem.value || 'Reading…' }]
  }
  if (textSlot.value !== undefined) {
    const slots = textSlots.value
    const text = slots?.texts.get(textSlot.value)
    const value = !slots || (slots.info && textSlot.value >= slots.info.slotCount) ? 'Unavailable on this keyboard'
      : text !== undefined ? (text || 'Empty') : slots.error ? 'Could not read the text slot' : 'Reading…'
    return [{ label: 'Text', value }]
  }
  if (macro.value !== undefined) {
    return [{ label: 'Macro', value: macroActions.value ? macroPreview(macroActions.value) : readProblem.value || 'Loading…' }]
  }
  const { code } = props
  const { kind } = decoded.value
  const target = layerOfKeycode(code)
  const layer = target === undefined ? '' : layerNames.value[target] || `Layer ${target}`
  if (kind === 'mod-tap' || kind === 'layer-tap') {
    return [
      { label: 'Tap', value: keyName(basicKeycode(code) ?? 0) },
      { label: 'Hold', value: layer || keyLegend(code, language.value).badge?.replace('.', ' ') || 'None' },
    ]
  }
  return layer ? [{ label: 'Layer', value: layer }] : []
})

watch([session, status, tapDance, macro], async ([device, connection, danceIndex, macroIndex], _, onCleanup) => {
  let active = true
  onCleanup(() => { active = false })
  tapDanceData.value = undefined
  macroActions.value = undefined
  readProblem.value = ''
  if (danceIndex === undefined && macroIndex === undefined) return
  if (!device || connection !== 'connected') {
    readProblem.value = 'Keyboard unavailable'
    return
  }
  try {
    if (danceIndex !== undefined) {
      if (!device.argos || danceIndex >= (device.info.argos?.tapDanceCount ?? 0)) {
        readProblem.value = 'Unavailable on this keyboard'
        return
      }
      const dance = await device.argos.getTapDance(danceIndex)
      if (active) tapDanceData.value = dance
    } else if (macroIndex !== undefined) {
      const stored = await readStoredMacros(device)
      if (!active) return
      if (macroIndex >= stored.macros.length) readProblem.value = 'Unavailable on this keyboard'
      else if (stored.interrupted) readProblem.value = 'The last macro write was interrupted'
      else macroActions.value = stored.macros[macroIndex]
    }
  } catch {
    if (active) readProblem.value = danceIndex === undefined ? 'Could not read the macro' : 'Could not read the tap dance'
  }
}, { immediate: true })
</script>

<template>
  <section data-key-inspector :aria-labelledby="heading" class="grid rounded-box bg-base-300" :class="tapDance === undefined ? 'gap-2 p-3' : 'gap-1 p-2.5'">
    <h2 :id="heading" class="text-base leading-5 font-bold text-balance wrap-anywhere" aria-live="polite">Key: {{ keyName(code) }}</h2>
    <dl v-if="details.length" class="grid gap-0.5 text-sm leading-4 text-base-content/85" aria-live="polite">
      <div v-for="{ label, value } in details" :key="label">
        <dt class="inline">{{ label }}:</dt>
        <dd
          :dir="label === 'Text' ? 'auto' : undefined" class="wrap-anywhere"
          :class="label === 'Text' ? 'max-h-20 overflow-auto whitespace-pre-wrap' : 'ml-1 inline'"
        >{{ value }}</dd>
      </div>
    </dl>
    <div class="grid" :class="tapDance === undefined ? 'gap-2' : 'gap-1'">
      <slot v-if="textSlot !== undefined" name="text" :slot="textSlot" />
      <button v-if="removeMods !== undefined" type="button" class="btn btn-sm bg-base-content/10 hover:bg-base-content/15" :disabled="disabled" @click="emit('pick', removeMods)">Remove mods</button>
      <button type="button" class="btn btn-sm bg-base-content/10 hover:bg-base-content/15" :class="{ 'h-7': tapDance !== undefined }" :disabled="disabled || code === 1" @click="emit('pick', 1)">Make transparent</button>
      <button type="button" class="btn btn-sm bg-base-content/10 hover:bg-base-content/15 hover:text-error" :class="{ 'h-7': tapDance !== undefined }" :disabled="disabled || code === 0" @click="emit('pick', 0)">Delete key</button>
      <NuxtLink
        v-if="canEditDance" class="link link-primary rounded-field py-0.5 text-center text-xs leading-5 font-semibold"
        :class="{ 'pointer-events-none opacity-60': disabled }" :aria-disabled="disabled || undefined"
        :to="{ path: '/key-actions', query: { layer, key: slot, dance: tapDance } }" @click="disabled && $event.preventDefault()"
      >
        Edit tap dance
      </NuxtLink>
    </div>
  </section>
</template>
