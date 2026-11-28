<script setup lang="ts">
import { startKeycodeDrag } from './keycodeDrag'
import { Button } from '~/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '~/components/ui/tooltip'
import { keyLegend } from '~/lib/legends'

const { disabled, allowDrag } = defineProps<{ disabled?: boolean; allowDrag?: boolean }>()
const emit = defineEmits<{ pick: [code: number] }>()
const { language } = useKeyboardLanguage()
const { t } = useI18n()

type Key = number | [code: number | null, width: number]
const ranges = (first: number, last: number) => Array.from({ length: last - first + 1 }, (_, index) => first + index)
const main: Key[][] = [
  [0x29, [null, 1], ...ranges(0x3a, 0x3d), [null, 0.5], ...ranges(0x3e, 0x41), [null, 0.5], ...ranges(0x42, 0x45)],
  [0x35, ...ranges(0x1e, 0x27), 0x2d, 0x2e, [0x2a, 2]],
  [[0x2b, 1.5], 0x14, 0x1a, 0x08, 0x15, 0x17, 0x1c, 0x18, 0x0c, 0x12, 0x13, 0x2f, 0x30, [0x31, 1.5]],
  [[0x39, 1.75], 0x04, 0x16, 0x07, 0x09, 0x0a, 0x0b, 0x0d, 0x0e, 0x0f, 0x33, 0x34, [0x28, 2.25]],
  [[0xe1, 2.25], 0x1d, 0x1b, 0x06, 0x19, 0x05, 0x11, 0x10, 0x36, 0x37, 0x38, [0xe5, 2.75]],
  [[0xe0, 1.25], [0xe3, 1.25], [0xe2, 1.25], [0x2c, 6.25], [0xe6, 1.25], [0xe7, 1.25], [0xe4, 2.5]],
]
const nav: Key[][] = [ranges(0x46, 0x48), ranges(0x49, 0x4b), ranges(0x4c, 0x4e), [[null, 3]], [[null, 1], 0x52, [null, 1]], [0x50, 0x51, 0x4f]]

const rows = computed(() => [main, nav].map(cluster => cluster.map(row => row.map(key => {
  const [code, width] = typeof key === 'number' ? [key, 1] : key
  return { code, width, face: code === null ? undefined : keyLegend(code, language.value, undefined, undefined, t) }
}))))

// Numpad as grid cells: [code, column, row, column span, row span]; grid row 2 aligns with the number row.
const padCells: [number, number, number, number, number][] = [
  [0x53, 1, 2, 1, 1], [0x54, 2, 2, 1, 1], [0x55, 3, 2, 1, 1], [0x56, 4, 2, 1, 1],
  [0x5f, 1, 3, 1, 1], [0x60, 2, 3, 1, 1], [0x61, 3, 3, 1, 1], [0x57, 4, 3, 1, 2],
  [0x5c, 1, 4, 1, 1], [0x5d, 2, 4, 1, 1], [0x5e, 3, 4, 1, 1],
  [0x59, 1, 5, 1, 1], [0x5a, 2, 5, 1, 1], [0x5b, 3, 5, 1, 1], [0x58, 4, 5, 1, 2],
  [0x62, 1, 6, 2, 1], [0x63, 3, 6, 1, 1],
]
const pad = computed(() => padCells.map(([code, column, row, columns, rowSpan]) => {
  const face = keyLegend(code, language.value, undefined, undefined, t)
  // Inside the numpad block the "Keypad" prefix is implied.
  return { code, face, short: face.label.replace(/^Keypad\s+/i, ''), area: `${row} / ${column} / span ${rowSpan} / span ${columns}` }
}))
</script>

<template>
  <div class="ansi-frame" role="group" :aria-label="t('picker.ansiLabel')">
    <div class="ansi-board">
      <div v-for="(group, n) in rows" :key="n">
        <div v-for="(row, r) in group" :key="r" class="ansi-row" :class="{ 'ansi-function-row': r === 0 }">
          <template v-for="(key, k) in row" :key="k">
            <Tooltip v-if="key.code !== null && key.face">
              <TooltipTrigger as-child>
                <Button
                  type="button" variant="secondary" class="ansi-key"
                  :style="{ '--w': key.width }" :aria-label="key.face.label"
                  :data-keycode="key.code" :draggable="allowDrag || undefined"
                  :aria-disabled="disabled || undefined" :disabled="disabled && !allowDrag"
                  @click="!disabled && emit('pick', key.code)"
                  @dragstart="startKeycodeDrag($event, key.code, !!allowDrag)"
                >
                  <span class="ansi-label">
                    <span v-if="key.face.shift" class="ansi-shift" aria-hidden="true">{{ key.face.shift }}</span>
                    <span>{{ key.face.label }}</span>
                  </span>
                </Button>
              </TooltipTrigger>
              <TooltipContent>{{ key.face.title }}</TooltipContent>
            </Tooltip>
            <span v-else class="ansi-gap" :style="{ '--w': key.width }" />
          </template>
        </div>
      </div>
      <div class="ansi-pad">
        <Tooltip v-for="key in pad" :key="key.code">
          <TooltipTrigger as-child>
            <Button
              type="button" variant="secondary" class="ansi-key ansi-pad-key"
              :style="{ gridArea: key.area }" :aria-label="key.face.label"
              :data-keycode="key.code" :draggable="allowDrag || undefined"
              :aria-disabled="disabled || undefined" :disabled="disabled && !allowDrag"
              @click="!disabled && emit('pick', key.code)"
              @dragstart="startKeycodeDrag($event, key.code, !!allowDrag)"
            >
              <span>{{ key.short }}</span>
            </Button>
          </TooltipTrigger>
          <TooltipContent>{{ key.face.title }}</TooltipContent>
        </Tooltip>
      </div>
    </div>
  </div>
</template>

<style scoped>
.ansi-frame { container-type: inline-size; overflow-x: auto; }
.ansi-board {
  --unit: clamp(2rem, calc(100cqi / 23.6), 2.9rem);
  display: flex;
  gap: calc(var(--unit) * .6);
  width: max-content;
  padding-block: 2px;
}
.ansi-row { display: flex; gap: 4px; height: var(--unit); }
.ansi-function-row { margin-bottom: calc(var(--unit) * .5); }
.ansi-key, .ansi-gap {
  width: calc(var(--unit) * var(--w) - 4px);
}
.ansi-key {
  height: calc(var(--unit) - 4px);
  padding-inline: 1px;
  border-color: var(--keycap-border);
  background-color: var(--keycap-face);
  box-shadow: inset 0 1px var(--keycap-highlight), inset 0 -2px var(--keycap-edge);
  font-size: clamp(.6rem, calc(var(--unit) * .26), .8125rem);
  font-weight: 500;
  line-height: 1.05;
  gap: 1px;
  white-space: normal;
  overflow-wrap: break-word;
}
.ansi-key[draggable='true'] { cursor: grab; }
.ansi-key:not(:disabled):hover { border-color: var(--keycap-selected); }
.ansi-key:not(:disabled):active {
  background-color: var(--keycap-pressed);
  box-shadow: inset 0 1px var(--keycap-edge);
}
/* Shifted symbol stacked above the base one, centered like printed keycaps, so glyph width never moves it. */
.ansi-label { display: flex; flex-direction: column; align-items: center; gap: 1px; }
.ansi-shift {
  font-size: .8em;
  line-height: 1;
  color: var(--muted-foreground);
}
/* First track mirrors the function row plus its extra spacing, so 7-8-9 lines up with the number row. */
.ansi-pad {
  display: grid;
  grid-template-columns: repeat(4, var(--unit));
  grid-template-rows: calc(var(--unit) * 1.5) repeat(5, var(--unit));
}
.ansi-pad-key { width: calc(100% - 4px); height: calc(100% - 4px); }
</style>
