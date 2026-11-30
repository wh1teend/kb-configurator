<script setup lang="ts">
import { MousePointer2, RotateCcw, RotateCw } from '@lucide/vue'
import KbLegendIcon from './KbLegendIcon.vue'
import { boardKeyDragType, keycodeDragType, readDraggedKeycode, startBoardKeyDrag } from './keycodeDrag'
import { decodeKeycode } from '~/lib/keycodes'
import { layerOfKeycode } from '~/lib/layerOps'
import { keyLegend, textSlotIndex } from '~/lib/legends'
import { layoutKeyCenter, type Layout } from '~/lib/keyboards'

const props = defineProps<{
  layout: Layout
  keycodes: ReadonlyMap<string, number>
  selected?: string | null
  highlights?: ReadonlyMap<string, 'primary' | 'secondary' | 'warning' | 'error' | 'muted' | 'selected'>
  keyColors?: ReadonlyMap<string, string>
  tapHoldOverrides?: ReadonlySet<string>
  disabled?: ReadonlySet<string>
  layerNames?: readonly string[]
  encoderCodes?: ReadonlyMap<number, { ccw: number; cw: number }>
  pointerDpi?: number
  pointerEditor?: boolean
  activeLayer?: number
  acceptKeycodeDrop?: boolean
  flashPressed?: boolean
}>()
const emit = defineEmits<{
  select: [id: string]
  blank: []
  assign: [id: string, code: number]
  rearrange: [from: string, to: string, copy: boolean]
}>()
const draggedKey = ref<string>()
const dropTarget = shallowRef<{ id: string; mode: 'assign' | 'swap' | 'copy' }>()
const dragHintId = useId()

function clearDrag() {
  draggedKey.value = undefined
  dropTarget.value = undefined
}

watch([() => props.acceptKeycodeDrop, () => props.activeLayer, () => props.layout], clearDrag, { flush: 'sync' })
const { language } = useKeyboardLanguage()
const { session, handedness } = useKeyboard()
const { cache, load } = useTextSlots()
const { t } = useI18n()
const NuxtLink = resolveComponent('NuxtLink')
const hasEncoders = computed(() => session.value?.info.encoders === true)
const assignedTextSlots = computed(() => {
  const slots = new Set<number>()
  for (const code of props.keycodes.values()) {
    const slot = textSlotIndex(code)
    if (slot !== undefined) slots.add(slot)
  }
  if (hasEncoders.value && props.encoderCodes) {
    for (const { ccw, cw } of props.encoderCodes.values()) {
      for (const code of [ccw, cw]) {
        const slot = textSlotIndex(code)
        if (slot !== undefined) slots.add(slot)
      }
    }
  }
  return slots
})
watch([assignedTextSlots, cache], ([slots], _, onCleanup) => {
  if (!slots.size) return
  let visible = true
  onCleanup(() => { visible = false })
  void load(slots, () => visible)
}, { immediate: true })
const directions = [
  { id: 'ccw', short: 'CCW', icon: RotateCcw },
  { id: 'cw', short: 'CW', icon: RotateCw },
] as const

function describe(label: string, detail?: string) {
  return detail ? t('picker.physical.withDetail', { label, detail }) : label
}

function legend(code?: number) {
  if (code === undefined) return
  const layer = layerOfKeycode(code)
  return {
    ...keyLegend(code, language.value, props.layerNames, cache.value?.texts, t),
    layerColor: layer === undefined ? undefined : `var(--layer-${layer % 8})`,
  }
}

const deviceDiameter = 1.15
const capInset = .097
const slotGap = 0.1
const slotHeight = 0.53
const geometry = computed(() => props.layout.keys.map(key => ({
  ...key, ...layoutKeyCenter(key), id: `${key.row},${key.col}`,
  encoder: hasEncoders.value ? key.encoder : undefined,
})))
const keys = computed(() => geometry.value.map(key => {
  const color = props.keyColors?.get(key.id)
  const ledOff = color === '#000000'
  const face = legend(props.keycodes.get(key.id))
  const label = t(key.encoder === undefined ? 'picker.physical.key' : 'picker.physical.encoderPress', { id: key.id })
  return { ...key, color, ledOff, face, ariaLabel: [describe(label, face?.title), ledOff && t('picker.physical.ledOff')].filter(Boolean).join(' · ') }
}))
const rotary = computed(() => hasEncoders.value ? props.layout.rotary : [])
const encoders = computed(() => {
  const knobs = [...rotary.value]
  for (const key of geometry.value) {
    if (key.encoder !== undefined) {
      knobs.push({ index: key.encoder, x: key.x, y: key.y, size: Math.min(key.w, key.h) })
    }
  }
  return knobs.sort((a, b) => a.index - b.index).map(knob => {
    const codes = props.encoderCodes?.get(knob.index)
    return {
      ...knob,
      slotY: knob.y + knob.size / 2 + slotGap,
      slots: directions.map(direction => {
        const code = codes?.[direction.id]
        const face = legend(code)
        return {
          ...direction, id: `enc:${knob.index}:${direction.id}`,
          title: describe(t(`picker.physical.${direction.id}`), face?.title),
          ariaLabel: describe(t(`picker.physical.encoderDirection.${direction.id}`, { index: knob.index + 1 }), face?.title),
          // Slots have no badge strip, so a shortcut keeps its modifier in the label (Gui −, Ctrl Z).
          label: face?.short ?? (code !== undefined && decodeKeycode(code).kind === 'mods' && face?.badge
            ? `${face.badge.replace(/^[LR]\./, '')} ${face.label}` : face?.label || direction.short),
          layerColor: face?.layerColor,
        }
      }),
    }
  })
})
const contentHeight = computed(() => Math.max(props.layout.height, ...encoders.value.map(knob => knob.slotY + slotHeight + .02)))
const pointerEditable = computed(() => props.pointerEditor && !!session.value?.pointer)
const pointers = computed(() => {
  let { pointers } = props.layout
  if (!pointers.length && session.value?.pointer) {
    const size = Math.min(deviceDiameter, props.layout.width / 2)
    const side = handedness.value
    pointers = [{
      side, kind: 'trackball', x: props.layout.width * (side === 'left' ? .25 : .75),
      y: contentHeight.value + .15 + size / 2, w: size, h: size,
    }]
  }
  return pointers.map(pointer => {
    const kind = pointer.kind === 'trackball' ? 'trackball' : 'trackpad'
    const name = t(`picker.physical.pointer.${pointer.side}.${kind}`)
    const title = t(`picker.physical.pointer.${pointer.side}.${kind}Settings`)
    return { ...pointer, name, title, slotY: pointer.y + pointer.h / 2 + slotGap }
  })
})
const height = computed(() => Math.max(contentHeight.value, ...pointers.value.map(pointer =>
  pointerEditable.value ? pointer.slotY + slotHeight + .02 : pointer.y + pointer.h / 2,
)))

const boardElement = useTemplateRef<HTMLDivElement>('board')
const inspectorElement = useTemplateRef<HTMLDivElement>('inspector')
const inspectorPlace = ref<{ left: number; width: number }>()

watch([boardElement, inspectorElement, () => props.layout, hasEncoders, pointerEditable], ([board, inspector], _, onCleanup) => {
  if (!board || !inspector) return
  const place = () => {
    const boardBounds = board.getBoundingClientRect()
    const gutter = 8
    const middle = boardBounds.width / 2
    const parts = [...board.querySelectorAll('.kb-cap, .kb-rotary, .kb-trackball, .kb-slot')].map((element) => {
      const bounds = element.getBoundingClientRect()
      return { top: bounds.top - boardBounds.top, start: bounds.left - boardBounds.left, end: bounds.right - boardBounds.left }
    })
    // Free span around the middle for a top-aligned card of this height, including rotated caps and thumb hardware.
    const free = (height: number) => {
      let left = gutter
      let right = boardBounds.width - gutter
      for (const { top, start, end } of parts) {
        if (top >= height + gutter) continue
        if (end <= middle) left = Math.max(left, end + gutter)
        else if (start >= middle) right = Math.min(right, start - gutter)
        else return undefined
      }
      return { left, right }
    }
    const rem = Number.parseFloat(getComputedStyle(document.documentElement).fontSize) || 16
    const fallback = () => {
      inspector.style.width = ''
      inspectorPlace.value = undefined
    }
    // As wide as the gap between the halves allows: a wider card wraps less and fits above the thumbs.
    // Narrow to the gap left at the card's height until it fits; a narrower card only grows taller.
    let span = free(1)
    for (let attempt = 0; attempt < 4 && span; attempt++) {
      const width = Math.min(20 * rem, span.right - span.left)
      if (width < 12 * rem) break
      inspector.style.width = `${width}px`
      const height = inspector.getBoundingClientRect().height
      span = height && height <= boardBounds.height ? free(height) : undefined
      if (span && span.right - span.left >= width) {
        inspectorPlace.value = { left: Math.max(span.left, Math.min(middle - width / 2, span.right - width)), width }
        return
      }
    }
    fallback()
  }
  const observer = new ResizeObserver(place)
  observer.observe(board)
  observer.observe(inspector)
  onCleanup(() => observer.disconnect())
  place()
}, { flush: 'post' })

function boardClick(event: MouseEvent) {
  if (event.target instanceof Element && !event.target.closest('button, a, [role="img"]')) emit('blank')
}

function keyButton(event: DragEvent) {
  if (!props.acceptKeycodeDrop || !(event.target instanceof Element)) return
  const button = event.target.closest<HTMLButtonElement>('button[data-key-id]')
  if (!button || button.matches(':disabled')) return
  const id = button.dataset.keyId
  if (id && !id.startsWith('pointer:')) return id
}

function onDragStart(event: DragEvent) {
  const id = keyButton(event)
  if (!id || !event.dataTransfer) return
  startBoardKeyDrag(event.dataTransfer, id)
  draggedKey.value = id
}

function dropAt(event: DragEvent) {
  const id = keyButton(event)
  const types = event.dataTransfer?.types
  if (!id || !types) return
  if (types.includes(boardKeyDragType)) {
    if (draggedKey.value && draggedKey.value !== id) return { id, mode: event.altKey ? 'copy' : 'swap' } as const
  } else if (types.includes(keycodeDragType)) {
    return { id, mode: 'assign' } as const
  }
}

function onDragOver(event: DragEvent) {
  const target = dropAt(event)
  if (dropTarget.value?.id !== target?.id || dropTarget.value?.mode !== target?.mode) dropTarget.value = target
  if (!target || !event.dataTransfer) return
  event.preventDefault()
  event.dataTransfer.dropEffect = target.mode === 'swap' ? 'move' : 'copy'
}

function onDragLeave(event: DragEvent) {
  const target = event.relatedTarget
  if (!(target instanceof Element) || target.closest('button[data-key-id]')?.getAttribute('data-key-id') !== dropTarget.value?.id) {
    dropTarget.value = undefined
  }
}

function onDrop(event: DragEvent) {
  const target = dropAt(event)
  const source = draggedKey.value
  clearDrag()
  if (!target || !event.dataTransfer) return
  event.preventDefault()
  if (target.mode !== 'assign') {
    if (source && event.dataTransfer.getData(boardKeyDragType) === source) {
      emit('rearrange', source, target.id, target.mode === 'copy')
    }
  } else {
    const code = readDraggedKeycode(event.dataTransfer)
    if (code !== undefined) emit('assign', target.id, code)
  }
}
</script>

<template>
  <div class="kb-frame" :style="{ maxWidth: `${layout.width * 62}px` }">
    <div
      ref="board" class="kb-board"
      :style="{ '--layout-width': layout.width, '--layout-height': height, '--cap-inset': capInset, '--slot-height': slotHeight }"
      role="group" :aria-label="t('picker.physical.title')" :aria-describedby="acceptKeycodeDrop ? dragHintId : undefined"
      @click="boardClick" @dragstart="onDragStart" @dragend="clearDrag"
      @dragover="onDragOver" @dragleave="onDragLeave" @drop="onDrop"
    >
      <button
        v-for="key of keys" :key="key.id" type="button" class="kb-cap"
        :class="{
          'kb-knob kb-circular-device': key.encoder !== undefined,
          'workbench-key-flash': flashPressed && highlights?.get(key.id) === 'primary',
        }"
        :data-key-id="key.id"
        :data-highlight="highlights?.get(key.id)"
        :data-layer-key="key.face?.layerColor ? '' : undefined"
        :data-tap-hold-override="tapHoldOverrides?.has(key.id) ? '' : undefined"
        :data-led-off="key.ledOff ? '' : undefined"
        :draggable="acceptKeycodeDrop && !disabled?.has(key.id) ? true : undefined"
        :data-dragging-key="draggedKey === key.id ? '' : undefined"
        :data-drop-target="dropTarget?.id === key.id ? dropTarget.mode : undefined"
        :aria-pressed="selected === key.id || highlights?.get(key.id) === 'selected'"
        :aria-label="key.ariaLabel"
        :aria-description="tapHoldOverrides?.has(key.id) ? t('keymap.tapHold.overrideMarker') : undefined"
        :title="key.face?.title"
        :disabled="disabled?.has(key.id)"
        :style="{
          '--x': key.x, '--y': key.y, '--w': key.w, '--h': key.h,
          '--device-w': Math.min(key.w, key.h), '--device-h': Math.min(key.w, key.h),
          '--led-color': key.color, '--target-layer': key.face?.layerColor, rotate: `${key.r}deg`,
        }"
        @click="emit('select', key.id)"
      >
        <span
          v-if="key.face" :key="activeLayer" class="kb-legends" aria-hidden="true"
          :class="{ 'workbench-legend-enter': activeLayer !== undefined }"
        >
          <span class="kb-legend" :class="{ 'kb-small': key.face.icon || key.face.label.length > 4, 'kb-long': key.face.label.length > 8 }">
            <span v-if="key.face.shift" class="kb-shift">{{ key.face.shift }}</span>
            <KbLegendIcon v-if="key.face.icon" :name="key.face.icon" />
            <span :class="{ 'kb-layer-label': key.face.layerColor && !key.face.secondary }">{{ key.face.label }}</span>
          </span>
          <!-- Secondary actions (MO 1, LT 2, hold roles…) and badges render as the bottom strip, like Argos. -->
          <span v-if="key.face.badge || key.face.secondary" class="kb-badge" :class="{ 'kb-long': (key.face.badge || key.face.secondary || '').length > 8 }">
            {{ key.face.badge || key.face.secondary }}
          </span>
        </span>
      </button>
      <span
        v-for="knob in rotary" :key="knob.index" class="kb-knob kb-rotary kb-circular-device"
        role="img" :aria-label="t('picker.physical.encoderRotationOnly', { index: knob.index + 1 })"
        :title="t('picker.physical.encoderRotationOnly', { index: knob.index + 1 })"
        :style="{ '--x': knob.x, '--y': knob.y, '--device-w': knob.size, '--device-h': knob.size }"
      />
      <div
        v-for="knob in encoders" :key="knob.index" class="kb-encoder"
        :style="{ '--x': knob.x, '--y': knob.slotY }"
      >
        <button
          v-for="slot in knob.slots"
          :key="slot.id" type="button" class="kb-slot"
          :data-key-id="slot.id"
          :draggable="acceptKeycodeDrop && !disabled?.has(slot.id) ? true : undefined"
          :data-dragging-key="draggedKey === slot.id ? '' : undefined"
          :data-drop-target="dropTarget?.id === slot.id ? dropTarget.mode : undefined"
          :aria-pressed="selected === slot.id"
          :aria-label="slot.ariaLabel"
          :title="slot.title"
          :disabled="disabled?.has(slot.id)"
          :style="{ '--target-layer': slot.layerColor }"
          @click="emit('select', slot.id)"
        >
          <component :is="slot.icon" aria-hidden="true" />
          <span
            :key="activeLayer" class="kb-slot-label" aria-hidden="true"
            :class="{ 'workbench-legend-enter': activeLayer !== undefined }"
          >{{ slot.label }}</span>
        </button>
      </div>
      <template v-for="pointer in pointers" :key="pointer.side">
        <component
          :is="pointerEditable ? 'button' : (!pointerEditor && session?.pointer ? NuxtLink : 'span')"
          class="kb-trackball"
          :class="{ 'kb-circular-device': pointer.kind === 'trackball', 'kb-trackpad': pointer.kind !== 'trackball', 'kb-trackpad-circle': pointer.kind === 'cirque' }"
          :type="pointerEditable ? 'button' : undefined"
          :to="!pointerEditor && session?.pointer ? '/pointer' : undefined"
          :role="pointerEditable || session?.pointer ? undefined : 'img'"
          :data-key-id="pointerEditable ? `pointer:${pointer.side}` : undefined"
          :aria-pressed="pointerEditable ? selected === 'pointer:general' : undefined"
          :aria-label="pointerEditable ? pointer.title : pointer.name"
          :title="pointerEditable ? pointer.title : pointer.name"
          :style="{ '--x': pointer.x, '--y': pointer.y, '--device-w': pointer.w, '--device-h': pointer.h }"
          @click="pointerEditable && emit('select', 'pointer:general')"
        />
        <div v-if="pointerEditable" class="kb-encoder" :style="{ '--x': pointer.x, '--y': pointer.slotY }">
          <button
            type="button" class="kb-slot" :data-key-id="`pointer:${pointer.side}:dpi`"
            :aria-pressed="selected === 'pointer:general'"
            :aria-label="pointerDpi === undefined ? pointer.title : t('picker.physical.pointerDpi', { title: pointer.title, value: pointerDpi })"
            :title="pointer.title"
            @click="emit('select', 'pointer:general')"
          >
            <MousePointer2 aria-hidden="true" />
            <span class="kb-slot-label" aria-hidden="true">{{ pointerDpi ?? '–' }}</span>
          </button>
        </div>
      </template>
    </div>
    <div
      v-if="$slots.inspector" ref="inspector" class="kb-inspector"
      :class="{ 'kb-inspector-overlay': inspectorPlace }"
      :style="inspectorPlace && { left: `${inspectorPlace.left}px`, width: `${inspectorPlace.width}px` }"
    >
      <slot name="inspector" />
    </div>
    <p v-if="acceptKeycodeDrop" :id="dragHintId" class="mt-2 hidden text-xs text-muted-foreground md:block">
      {{ t('picker.physical.dragHint') }}
    </p>
  </div>
</template>

<style scoped>
.kb-frame {
  container-type: inline-size;
  width: 100%;
  margin-inline: auto;
  position: relative;
}
.kb-inspector {
  width: min(12rem, 100%);
  margin: .5rem auto 0;
}
.kb-inspector:empty { display: none; }
.kb-inspector-overlay {
  position: absolute;
  top: 0;
  margin: 0;
}
.kb-board {
  --unit: calc(100cqi / var(--layout-width));
  height: calc(var(--layout-height) * var(--unit));
  position: relative;
}
.kb-cap, .kb-slot, .kb-trackball, .kb-rotary {
  border: clamp(1px, calc(var(--unit) * .038), 2px) solid var(--keycap-border);
  border-radius: clamp(2px, calc(var(--unit) * .097), 6px);
  background: var(--keycap-face);
  color: var(--foreground);
  box-shadow: inset 0 1px var(--keycap-highlight), inset 0 -2px var(--keycap-edge);
  min-height: 0;
  padding: 0;
}
.kb-cap, .kb-trackball, .kb-rotary {
  position: absolute;
  left: calc(var(--x) * var(--unit));
  top: calc(var(--y) * var(--unit));
  translate: -50% -50%;
}
.kb-cap {
  width: calc((var(--w) - var(--cap-inset)) * var(--unit));
  height: calc((var(--h) - var(--cap-inset)) * var(--unit));
  display: flex;
  flex-direction: column;
  align-items: stretch;
  justify-content: center;
  gap: 0;
  overflow: hidden;
  line-height: 1.05;
  font-size: clamp(8px, calc(var(--unit) * .226), 14px);
  font-weight: 650;
  background: color-mix(in oklab, var(--led-color, var(--keycap-face)) 34%, var(--keycap-face));
}
.kb-cap[data-tap-hold-override]::after {
  content: '';
  position: absolute;
  inset-block-start: 11%;
  inset-inline-end: 12%;
  width: clamp(3px, calc(var(--unit) * .11), 6px);
  aspect-ratio: 1;
  border-radius: 50%;
  background: var(--primary);
}
.kb-circular-device {
  --device-color: color-mix(in oklab, var(--led-color, var(--keycap-face)) 34%, var(--keycap-face));
  width: calc(var(--device-w) * var(--unit));
  height: calc(var(--device-h) * var(--unit));
  border-radius: 50%;
  background: radial-gradient(circle at 34% 31%,
    color-mix(in oklab, var(--keycap-highlight) 28%, var(--device-color)),
    var(--device-color) 68%);
  box-shadow: inset 0 1px 2px var(--keycap-highlight), inset 0 -2px var(--keycap-edge);
}
.kb-trackpad {
  width: calc(var(--device-w) * var(--unit));
  height: calc(var(--device-h) * var(--unit));
  background: var(--muted);
  box-shadow: inset 0 1px 3px color-mix(in oklab, var(--foreground) 12%, transparent);
}
.kb-trackpad-circle { border-radius: 50%; }
.kb-cap:not(:disabled), .kb-slot:not(:disabled), .kb-trackball:is(a, button):not(:disabled) { cursor: pointer; }
.kb-cap[draggable='true'], .kb-slot[draggable='true'] { cursor: grab; }
.kb-cap[data-dragging-key], .kb-slot[data-dragging-key] { opacity: .42; cursor: grabbing; }
.kb-trackball:is(a, button):not(:disabled):hover { border-color: var(--primary); }
.kb-cap[data-led-off] { border-style: dashed; }
.kb-cap:is([data-highlight="primary"], [data-highlight="secondary"], [data-highlight="warning"], [data-highlight="error"]) {
  border-color: var(--highlight);
  background: color-mix(in oklab, var(--highlight) 37%, var(--keycap-face));
}
.kb-cap[data-highlight="primary"] { --highlight: var(--primary); }
.kb-cap[data-highlight="secondary"] { --highlight: var(--muted-foreground); }
.kb-cap[data-highlight="warning"] { --highlight: var(--ring); }
.kb-cap[data-highlight="error"] { --highlight: var(--destructive); }
.kb-cap[data-highlight="muted"], .kb-cap:disabled, .kb-slot:disabled { opacity: .5; }
.kb-cap:not(:disabled):hover, .kb-slot:not(:disabled):hover { border-color: var(--keycap-selected); }
.kb-cap:not(:disabled):active, .kb-slot:not(:disabled):active {
  background-color: color-mix(in oklab, var(--led-color, var(--keycap-pressed)) 34%, var(--keycap-pressed));
  box-shadow: inset 0 1px var(--keycap-edge);
}
.kb-cap[aria-pressed="true"], .kb-slot[aria-pressed="true"], .kb-trackball[aria-pressed="true"],
.kb-cap[data-drop-target], .kb-slot[data-drop-target] {
  border-color: var(--keycap-selected);
  z-index: 1;
  outline: 1px solid var(--keycap-selected);
}
.kb-cap[data-drop-target], .kb-slot[data-drop-target] {
  background-color: color-mix(in oklab, var(--keycap-selected) 24%, var(--keycap-face));
}
.kb-cap[data-drop-target='copy'], .kb-slot[data-drop-target='copy'] {
  outline-style: dashed;
  outline-offset: 1px;
}
.kb-cap:focus-visible, .kb-slot:focus-visible, .kb-trackball:focus-visible { outline: 2px solid var(--ring); outline-offset: 2px; z-index: 2; }
.kb-legends {
  display: flex;
  flex: 1;
  flex-direction: column;
  align-items: stretch;
  align-self: stretch;
  min-height: 0;
  min-width: 0;
  padding-bottom: 2px;
}
.kb-legend {
  min-width: 0;
  min-height: 0;
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  overflow: hidden;
  overflow-wrap: anywhere;
  gap: calc(var(--unit) * .035);
  padding-inline: 1px;
}
.kb-legend svg { width: calc(var(--unit) * .28); height: calc(var(--unit) * .28); flex: none; }
.kb-small { font-size: clamp(7px, calc(var(--unit) * .16), 10px); }
.kb-layer-label { color: var(--target-layer); }
.kb-legends:has(> .kb-badge) { padding-bottom: 0; }
/* Shifted symbol stacked above the base one, centered like printed keycaps, so glyph width never moves it. */
.kb-shift {
  font-size: .8em;
  line-height: 1;
  color: var(--muted-foreground);
}
/* Full-width strip flush with the keycap bottom (the cap clips its corners). */
.kb-badge {
  background: var(--target-layer, var(--primary));
  color: var(--primary-foreground);
  flex: none;
  min-width: 0;
  padding: calc(var(--unit) * .06) 2px;
  font-size: clamp(7px, calc(var(--unit) * .18), 11px);
  font-weight: 700;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.kb-cap[data-layer-key] .kb-badge { color: var(--background); font-family: var(--font-mono); }
.kb-long { font-size: clamp(5px, calc(var(--unit) * .14), 9px); }
/* On a round knob the bottom strip would hit the curve: center legend and pill as one group. */
.kb-knob .kb-legends { justify-content: center; gap: calc(var(--unit) * .05); padding-bottom: 0; }
.kb-knob .kb-legend { flex: none; }
/* With a hold pill the tap icon would push the pill down to where the circle narrows; the label is enough. */
.kb-knob .kb-legends:has(.kb-badge) .kb-legend > svg { display: none; }
.kb-knob .kb-badge {
  align-self: center;
  max-width: 86%;
  border-radius: 999px;
  padding: calc(var(--unit) * .025) calc(var(--unit) * .07);
  font-size: clamp(5px, calc(var(--unit) * .128), 8px);
}
.kb-knob .kb-badge.kb-long { font-size: clamp(5px, calc(var(--unit) * .11), 7px); }
.kb-encoder {
  position: absolute;
  left: calc(var(--x) * var(--unit));
  top: calc(var(--y) * var(--unit));
  translate: -50% 0;
  display: flex;
  gap: calc(var(--unit) * .05);
}
.kb-slot {
  width: calc(var(--unit) * .75);
  height: calc(var(--unit) * var(--slot-height));
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  padding-inline: 1px;
  border-width: clamp(1px, calc(var(--unit) * .032), 2px);
  gap: calc(var(--unit) * .025);
  font-size: clamp(5px, calc(var(--unit) * .15), 10px);
  line-height: 1;
}
.kb-slot-label {
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--target-layer, inherit);
  font-family: var(--font-mono);
}
.kb-slot svg { flex: none; width: clamp(7px, calc(var(--unit) * .2), 12px); height: clamp(7px, calc(var(--unit) * .2), 12px); }
</style>
