<script setup lang="ts">
import { keyLegend, textSlotIndex } from '~/lib/legends'
import { layoutKeyCenter, type Layout } from '~/lib/keyboards'

const props = defineProps<{
  layout: Layout
  keycodes: ReadonlyMap<string, number>
  selected?: string | null
  highlights?: ReadonlyMap<string, 'primary' | 'secondary' | 'warning' | 'error' | 'muted'>
  keyColors?: ReadonlyMap<string, string>
  disabled?: ReadonlySet<string>
  layerNames?: readonly string[]
  encoderCodes?: ReadonlyMap<number, { ccw: number; cw: number }>
  pointerDpi?: number
  pointerEditor?: boolean
}>()
const emit = defineEmits<{ select: [id: string]; blank: [] }>()
const { language } = useKeyboardLanguage()
const { session, handedness } = useKeyboard()
const { cache, load } = useTextSlots()
const NuxtLink = resolveComponent('NuxtLink')
const hasEncoders = computed(() => session.value?.info.encoders === true)
const hasAssignedTextSlot = computed(() => {
  for (const code of props.keycodes.values()) {
    if (textSlotIndex(code) !== undefined) return true
  }
  if (hasEncoders.value && props.encoderCodes) {
    for (const { ccw, cw } of props.encoderCodes.values()) {
      if (textSlotIndex(ccw) !== undefined || textSlotIndex(cw) !== undefined) return true
    }
  }
  return false
})
watch([hasAssignedTextSlot, cache], ([hasSlot, state]) => {
  if (hasSlot && state) void load()
}, { immediate: true })
const directions = [
  { id: 'ccw', short: 'CCW', name: 'Counterclockwise', icon: 'lucide:rotate-ccw' },
  { id: 'cw', short: 'CW', name: 'Clockwise', icon: 'lucide:rotate-cw' },
] as const

function legend(code?: number) {
  return code === undefined ? undefined : keyLegend(code, language.value, props.layerNames, cache.value?.texts)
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
  return { ...key, color, ledOff: color === '#000000', face: legend(props.keycodes.get(key.id)) }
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
          ...direction, id: `enc:${knob.index}:${direction.id}`, face,
          label: face?.short ?? (face?.label || direction.short),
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
    const name = `${pointer.side === 'left' ? 'Left' : 'Right'} ${pointer.kind === 'trackball' ? 'trackball' : 'trackpad'}`
    return { ...pointer, name, title: `${name} settings`, slotY: pointer.y + pointer.h / 2 + slotGap }
  })
})
const height = computed(() => Math.max(contentHeight.value, ...pointers.value.map(pointer =>
  pointerEditable.value ? pointer.slotY + slotHeight + .02 : pointer.y + pointer.h / 2,
)))

const boardElement = useTemplateRef<HTMLDivElement>('board')
const inspectorElement = useTemplateRef<HTMLDivElement>('inspector')
const inspectorLeft = ref<number>()

watch([boardElement, inspectorElement, () => props.layout, hasEncoders, pointerEditable], ([board, inspector], _, onCleanup) => {
  if (!board || !inspector) return
  const place = () => {
    const boardBounds = board.getBoundingClientRect()
    const { width, height: cardHeight } = inspector.getBoundingClientRect()
    if (!cardHeight || cardHeight > boardBounds.height) {
      inspectorLeft.value = undefined
      return
    }
    const gutter = 8
    const middle = boardBounds.width / 2
    let left = gutter
    let right = boardBounds.width - gutter
    // Measure the whole top-aligned strip behind the card, including rotated caps and thumb hardware.
    for (const element of board.querySelectorAll('.kb-cap, .kb-rotary, .kb-trackball, .kb-slot')) {
      const bounds = element.getBoundingClientRect()
      if (bounds.top - boardBounds.top >= cardHeight + gutter) continue
      const start = bounds.left - boardBounds.left
      const end = bounds.right - boardBounds.left
      if (end <= middle) left = Math.max(left, end + gutter)
      else if (start >= middle) right = Math.min(right, start - gutter)
      else {
        inspectorLeft.value = undefined
        return
      }
    }
    inspectorLeft.value = right - left >= width
      ? Math.max(left, Math.min(middle - width / 2, right - width))
      : undefined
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
</script>

<template>
  <div class="kb-frame" :style="{ maxWidth: `${layout.width * 62}px` }">
    <div
      ref="board" class="kb-board"
      :style="{ '--layout-width': layout.width, '--layout-height': height, '--cap-inset': capInset, '--slot-height': slotHeight }"
      role="group" aria-label="Physical keyboard" @click="boardClick"
    >
      <button
        v-for="key of keys" :key="key.id" type="button" class="btn btn-primary btn-soft kb-cap"
        :class="{ 'kb-knob kb-circular-device': key.encoder !== undefined }"
        :data-key-id="key.id"
        :data-highlight="highlights?.get(key.id)"
        :data-led-off="key.ledOff ? '' : undefined"
        :aria-pressed="selected === key.id"
        :aria-label="`${key.encoder === undefined ? 'Key' : 'Encoder press'} ${key.id}${key.face ? `: ${key.face.title}` : ''}${key.ledOff ? ' · LED off' : ''}`"
        :title="key.face?.title"
        :disabled="disabled?.has(key.id)"
        :style="{ '--x': key.x, '--y': key.y, '--w': key.w, '--h': key.h, '--device-w': Math.min(key.w, key.h), '--device-h': Math.min(key.w, key.h), '--led-color': key.color, rotate: `${key.r}deg` }"
        @click="emit('select', key.id)"
      >
        <template v-if="key.face">
          <span v-if="key.face.shift" class="kb-shift" aria-hidden="true">{{ key.face.shift }}</span>
          <span class="kb-legend" :class="{ 'kb-small': key.face.icon || key.face.label.length > 4, 'kb-long': key.face.label.length > 8 }" aria-hidden="true">
            <Icon v-if="key.face.icon" :name="key.face.icon" />
            <span>{{ key.face.label }}</span>
            <span v-if="key.face.secondary" class="kb-secondary">{{ key.face.secondary }}</span>
          </span>
          <span v-if="key.face.badge" class="kb-badge" :class="{ 'kb-long': key.face.badge.length > 8 }" aria-hidden="true">{{ key.face.badge }}</span>
        </template>
      </button>
      <span
        v-for="knob in rotary" :key="knob.index" class="kb-knob kb-rotary kb-circular-device"
        role="img" :aria-label="`Encoder ${knob.index + 1} (rotation only)`" :title="`Encoder ${knob.index + 1} (rotation only)`"
        :style="{ '--x': knob.x, '--y': knob.y, '--device-w': knob.size, '--device-h': knob.size }"
      />
      <div
        v-for="knob in encoders" :key="knob.index" class="kb-encoder"
        :style="{ '--x': knob.x, '--y': knob.slotY }"
      >
        <button
          v-for="slot in knob.slots"
          :key="slot.id" type="button" class="btn btn-soft kb-slot"
          :data-key-id="slot.id"
          :aria-pressed="selected === slot.id"
          :aria-label="`Encoder ${knob.index + 1} ${slot.name}${slot.face ? `: ${slot.face.title}` : ''}`"
          :title="slot.face ? `${slot.name}: ${slot.face.title}` : slot.name"
          :disabled="disabled?.has(slot.id)"
          @click="emit('select', slot.id)"
        >
          <Icon :name="slot.icon" aria-hidden="true" />
          <span class="kb-slot-label" aria-hidden="true">{{ slot.label }}</span>
        </button>
      </div>
      <template v-for="pointer in pointers" :key="pointer.side">
        <component
          :is="pointerEditable ? 'button' : (!pointerEditor && session?.pointer ? NuxtLink : 'span')"
          class="kb-trackball"
          :class="{ 'kb-circular-device': pointer.kind === 'trackball', 'kb-trackpad': pointer.kind !== 'trackball', 'kb-trackpad-circle': pointer.kind === 'cirque' }"
          :type="pointerEditable ? 'button' : undefined"
          :to="!pointerEditor && session?.pointer ? '/settings#trackball-heading' : undefined"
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
            type="button" class="btn btn-soft kb-slot" :data-key-id="`pointer:${pointer.side}:dpi`"
            :aria-pressed="selected === 'pointer:general'"
            :aria-label="pointerDpi === undefined ? pointer.title : `${pointer.title}: ${pointerDpi} DPI`" :title="pointer.title"
            @click="emit('select', 'pointer:general')"
          >
            <Icon name="lucide:mouse-pointer-2" aria-hidden="true" />
            <span class="kb-slot-label" aria-hidden="true">{{ pointerDpi ?? '–' }}</span>
          </button>
        </div>
      </template>
    </div>
    <div
      v-if="$slots.inspector" ref="inspector" class="kb-inspector"
      :class="{ 'kb-inspector-overlay': inspectorLeft !== undefined }"
      :style="inspectorLeft === undefined ? undefined : { left: `${inspectorLeft}px` }"
    >
      <slot name="inspector" />
    </div>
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
  --rim: color-mix(in oklab, var(--color-base-content) 13%, var(--color-base-300));
  border: clamp(1px, calc(var(--unit) * .0484), 3px) solid var(--rim);
  border-radius: clamp(2px, calc(var(--unit) * .097), 6px);
  background: var(--color-base-300);
  color: var(--color-base-content);
  box-shadow: none;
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
  background: color-mix(in oklab, var(--led-color, var(--color-base-300)) 34%, var(--color-base-300));
}
.kb-circular-device {
  --device-color: color-mix(in oklab, var(--led-color, var(--color-base-300)) 34%, var(--color-base-300));
  width: calc(var(--device-w) * var(--unit));
  height: calc(var(--device-h) * var(--unit));
  border-radius: 50%;
  background: radial-gradient(circle at 34% 31%,
    color-mix(in oklab, var(--color-base-content) 26%, var(--device-color)),
    var(--device-color) 68%);
  box-shadow: inset 0 1px 3px color-mix(in oklab, var(--color-base-content) 16%, transparent);
}
.kb-trackpad {
  width: calc(var(--device-w) * var(--unit));
  height: calc(var(--device-h) * var(--unit));
  background: color-mix(in oklab, var(--color-base-content) 7%, var(--color-base-300));
  box-shadow: inset 0 1px 3px color-mix(in oklab, var(--color-base-content) 12%, transparent);
}
.kb-trackpad-circle { border-radius: 50%; }
.kb-trackball:is(a, button):not(:disabled) { cursor: pointer; }
.kb-trackball:is(a, button):not(:disabled):hover { border-color: var(--color-primary); }
.kb-cap[data-led-off] { border-style: dashed; }
.kb-cap:is([data-highlight="primary"], [data-highlight="secondary"], [data-highlight="warning"], [data-highlight="error"]) {
  border-color: var(--highlight);
  background: color-mix(in oklab, var(--highlight) 37%, var(--color-base-300));
}
.kb-cap[data-highlight="primary"] { --highlight: var(--color-primary); }
.kb-cap[data-highlight="secondary"] { --highlight: var(--color-secondary); }
.kb-cap[data-highlight="warning"] { --highlight: var(--color-warning); }
.kb-cap[data-highlight="error"] { --highlight: var(--color-error); }
.kb-cap[data-highlight="muted"], .kb-cap:disabled, .kb-slot:disabled { opacity: .5; }
.kb-cap:not(:disabled):hover, .kb-slot:not(:disabled):hover { border-color: var(--color-primary); }
.kb-cap[aria-pressed="true"], .kb-slot[aria-pressed="true"], .kb-trackball[aria-pressed="true"] {
  border-color: var(--color-primary);
  z-index: 1;
  outline: 1px solid var(--color-primary);
}
.kb-cap:focus-visible, .kb-slot:focus-visible, .kb-trackball:focus-visible { outline: 2px solid var(--color-primary); outline-offset: 2px; z-index: 2; }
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
.kb-legend .iconify { font-size: calc(var(--unit) * .28); flex: none; }
.kb-small { font-size: clamp(7px, calc(var(--unit) * .16), 10px); }
.kb-secondary {
  font-size: clamp(6px, calc(var(--unit) * .15), 9px);
  color: color-mix(in oklab, currentColor 78%, transparent);
  white-space: nowrap;
}
.kb-shift {
  position: absolute;
  top: calc(var(--unit) * .07);
  right: calc(var(--unit) * .08);
  font-size: .85em;
}
.kb-badge {
  background: var(--color-primary);
  color: var(--color-primary-content);
  flex: none;
  min-width: 0;
  padding: calc(var(--unit) * .045) 2px;
  font-size: clamp(6px, calc(var(--unit) * .16), 10px);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.kb-long { font-size: clamp(5px, calc(var(--unit) * .14), 9px); }
.kb-knob .kb-badge {
  align-self: center;
  width: 78%;
  margin-bottom: calc(var(--unit) * .17);
  border-radius: 999px;
  padding: calc(var(--unit) * .025) 1px;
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
  justify-content: center;
  padding-inline: 1px;
  border-width: clamp(1px, calc(var(--unit) * .032), 2px);
  gap: calc(var(--unit) * .025);
  font-size: clamp(5px, calc(var(--unit) * .15), 10px);
  line-height: 1;
}
.kb-slot-label { max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.kb-slot .iconify { flex: none; font-size: clamp(7px, calc(var(--unit) * .2), 12px); }
</style>
