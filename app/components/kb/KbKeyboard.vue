<script lang="ts">
export interface TrackballSlot {
  id: string
  icon: string
  label: string
  value: string
  title: string
}
</script>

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
  trackballSlots?: readonly TrackballSlot[]
}>()
const emit = defineEmits<{ select: [id: string] }>()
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
const geometry = computed(() => {
  const { trackball, width, keys } = props.layout
  return keys.map(key => {
    const encoder = hasEncoders.value ? key.encoder : undefined
    const mirrored = encoder !== undefined && trackball
    const center = mirrored ? { x: width - mirrored.x, y: mirrored.y } : layoutKeyCenter(key)
    return { ...key, ...center, r: mirrored ? 0 : key.r, encoder, rotary: !!mirrored, id: `${key.row},${key.col}` }
  })
})
const keys = computed(() => geometry.value.map(key => {
  const color = props.keyColors?.get(key.id)
  return { ...key, color, ledOff: color === '#000000', face: legend(props.keycodes.get(key.id)) }
}))
const encoderOffset = 0.1
const slotHeight = 0.53
const encoders = computed(() => geometry.value.flatMap(key => {
  const index = key.encoder
  if (index === undefined) return []
  const codes = props.encoderCodes?.get(index)
  return [{
    id: key.id, index,
    x: key.rotary ? key.x : key.x - Math.sin(key.r * Math.PI / 180) * (key.h / 2 + encoderOffset + slotHeight / 2),
    y: key.rotary
      ? Math.max(props.layout.height, key.y + deviceDiameter / 2) + encoderOffset
      : key.y + key.h / 2 + encoderOffset,
    slots: directions.map(direction => {
      const code = codes?.[direction.id]
      const face = legend(code)
      return {
        ...direction, id: `enc:${index}:${direction.id}`, face,
        label: face?.short ?? (face?.label || direction.short),
      }
    }),
  }]
}))
const contentHeight = computed(() => Math.max(props.layout.height, ...encoders.value.map(key => key.y + slotHeight + 0.02)))
const trackballEditable = computed(() => props.trackballSlots !== undefined && !!session.value?.pointer)
const trackball = computed(() => {
  const { width, trackball } = props.layout
  if (!trackball && !session.value?.pointer) return
  const diameter = Math.min(deviceDiameter, width / 2)
  return {
    // VIA layouts without a known center put the ball below the keys.
    x: trackball?.x ?? width * (handedness.value === 'left' ? .25 : .75),
    y: trackball?.y ?? contentHeight.value + .15 + diameter / 2,
    diameter,
  }
})
const trackballChips = computed(() => {
  const ball = trackball.value
  const length = props.trackballSlots?.length
  if (!ball || !length) return
  const width = props.layout.width
  const columns = Math.max(1, Math.min(7, length, Math.floor(width / .8)))
  const radius = columns * .4
  const rows = Math.ceil(length / columns)
  // Built-in circular controls occupy opposite halves and can share a chip row.
  const capBottom = props.layout.trackball ? props.layout.height : contentHeight.value
  const y = Math.max(capBottom, ball.y + ball.diameter / 2) + encoderOffset
  const x = width < radius * 2 ? width / 2 : Math.min(width - radius, Math.max(radius, ball.x))
  return { columns, x, y, bottom: y + rows * (slotHeight + .05) }
})
const height = computed(() => Math.max(
  contentHeight.value, (trackball.value?.y ?? 0) + (trackball.value?.diameter ?? 0) / 2, trackballChips.value?.bottom ?? 0,
))
</script>

<template>
  <div class="kb-frame" :style="{ maxWidth: `${layout.width * 62}px` }">
    <div
      class="kb-board"
      :style="{ '--layout-width': layout.width, '--layout-height': height, '--slot-height': slotHeight }"
      role="group"
      aria-label="Physical keyboard"
    >
      <button
        v-for="key of keys" :key="key.id" type="button" class="btn btn-primary btn-soft kb-cap"
        :class="{ 'kb-knob': key.encoder !== undefined, 'kb-circular-device': key.rotary }"
        :data-key-id="key.id"
        :data-highlight="highlights?.get(key.id)"
        :data-led-off="key.ledOff ? '' : undefined"
        :aria-pressed="selected === key.id"
        :aria-label="`${key.encoder === undefined ? 'Key' : 'Encoder press'} ${key.id}${key.face ? `: ${key.face.title}` : ''}${key.ledOff ? ' · LED off' : ''}`"
        :title="key.face?.title"
        :disabled="disabled?.has(key.id)"
        :style="{ '--x': key.x, '--y': key.y, '--w': key.w, '--h': key.h, '--size': deviceDiameter, '--led-color': key.color, rotate: `${key.r}deg` }"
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
      <div
        v-for="key of encoders" :key="key.id" class="kb-encoder"
        :style="{ '--x': key.x, '--y': key.y }"
      >
        <button
          v-for="slot in key.slots"
          :key="slot.id" type="button" class="btn btn-soft kb-slot"
          :data-key-id="slot.id"
          :aria-pressed="selected === slot.id"
          :aria-label="`Encoder ${key.index} ${slot.name}${slot.face ? `: ${slot.face.title}` : ''}`"
          :title="slot.face ? `${slot.name}: ${slot.face.title}` : slot.name"
          :disabled="disabled?.has(slot.id)"
          @click="emit('select', slot.id)"
        >
          <Icon :name="slot.icon" aria-hidden="true" />
          <span class="kb-slot-label" aria-hidden="true">{{ slot.label }}</span>
        </button>
      </div>
      <component
        :is="trackballEditable ? 'button' : (trackballSlots === undefined && session?.pointer ? NuxtLink : 'span')"
        v-if="trackball"
        class="kb-trackball kb-circular-device"
        :type="trackballEditable ? 'button' : undefined"
        :to="trackballSlots === undefined && session?.pointer ? '/settings#trackball-heading' : undefined"
        :role="trackballEditable || (trackballSlots === undefined && session?.pointer) ? undefined : 'img'"
        :data-key-id="trackballEditable ? 'pointer:general' : undefined"
        :aria-pressed="trackballEditable ? selected === 'pointer:general' : undefined"
        :aria-label="trackballEditable ? 'Trackball: General' : 'Trackball'"
        :title="trackballEditable ? 'General trackball settings' : 'Trackball'"
        :style="{ '--x': trackball.x, '--y': trackball.y, '--size': trackball.diameter }"
        @click="trackballEditable && emit('select', 'pointer:general')"
      />
      <div
        v-if="trackballChips" class="kb-encoder kb-trackball-chips" role="group" aria-label="Trackball modes"
        :style="{ '--x': trackballChips.x, '--y': trackballChips.y, '--slot-columns': trackballChips.columns }"
      >
        <button
          v-for="slot in trackballSlots"
          :key="slot.id" type="button" class="btn btn-soft kb-slot"
          :data-key-id="slot.id" :aria-pressed="selected === slot.id"
          :aria-label="slot.title" :title="slot.title"
          @click="emit('select', slot.id)"
        >
          <Icon :name="slot.icon" aria-hidden="true" />
          <span class="kb-slot-label" aria-hidden="true">{{ slot.value }}</span>
        </button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.kb-frame {
  container-type: inline-size;
  width: 100%;
  margin-inline: auto;
}
.kb-board {
  --unit: calc(100cqi / var(--layout-width));
  height: calc(var(--layout-height) * var(--unit));
  position: relative;
}
.kb-cap, .kb-slot, .kb-trackball {
  --rim: color-mix(in oklab, var(--color-base-content) 13%, var(--color-base-300));
  border: clamp(1px, calc(var(--unit) * .0484), 3px) solid var(--rim);
  border-radius: clamp(2px, calc(var(--unit) * .097), 6px);
  background: var(--color-base-300);
  color: var(--color-base-content);
  box-shadow: none;
  min-height: 0;
  padding: 0;
}
.kb-cap, .kb-trackball {
  position: absolute;
  left: calc(var(--x) * var(--unit));
  top: calc(var(--y) * var(--unit));
  translate: -50% -50%;
}
.kb-cap {
  width: calc((var(--w) - .097) * var(--unit));
  height: calc((var(--h) - .097) * var(--unit));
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
.kb-knob { border-radius: 50%; }
.kb-circular-device {
  --device-color: color-mix(in oklab, var(--led-color, var(--color-base-300)) 34%, var(--color-base-300));
  width: calc(var(--size) * var(--unit));
  height: calc(var(--size) * var(--unit));
  border-radius: 50%;
  background: radial-gradient(circle at 34% 31%,
    color-mix(in oklab, var(--color-base-content) 26%, var(--device-color)),
    var(--device-color) 68%);
  box-shadow: inset 0 1px 3px color-mix(in oklab, var(--color-base-content) 16%, transparent);
}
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
.kb-trackball-chips {
  display: grid;
  grid-template-columns: repeat(var(--slot-columns), max-content);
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
