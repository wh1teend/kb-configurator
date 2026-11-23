<script setup lang="ts">
import { keyLegend } from '~/lib/legends'

const { disabled } = defineProps<{ disabled?: boolean }>()
const emit = defineEmits<{ pick: [code: number] }>()
const { language } = useKeyboardLanguage()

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
  return { code, width, face: code === null ? undefined : keyLegend(code, language.value) }
}))))
</script>

<template>
  <div class="ansi-frame" role="group" aria-label="ANSI keyboard keycodes">
    <div class="ansi-board">
      <div v-for="(group, n) in rows" :key="n">
        <div v-for="(row, r) in group" :key="r" class="ansi-row" :class="{ 'ansi-function-row': r === 0 }">
          <template v-for="(key, k) in row" :key="k">
            <button
              v-if="key.code !== null && key.face" type="button" class="btn ansi-key"
              :style="{ '--w': key.width }" :title="key.face.title" :aria-label="key.face.title"
              :disabled="disabled" @click="emit('pick', key.code)"
            >
              <span>{{ key.face.label }}<sup v-if="key.face.shift"> {{ key.face.shift }}</sup></span>
            </button>
            <span v-else class="ansi-gap" :style="{ '--w': key.width }" />
          </template>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.ansi-frame { container-type: inline-size; overflow-x: auto; }
.ansi-board {
  --unit: clamp(2rem, calc(100cqi / 18.6), 2.9rem);
  display: flex;
  gap: calc(var(--unit) * .6);
  width: max-content;
  padding-block: 2px;
}
.ansi-row { display: flex; height: var(--unit); }
.ansi-function-row { margin-bottom: calc(var(--unit) * .5); }
.ansi-key, .ansi-gap {
  width: calc(var(--unit) * var(--w) - 4px);
  margin-inline-end: 4px;
}
.ansi-key {
  height: calc(var(--unit) - 4px);
  min-height: 0;
  padding: 1px;
  border: 0;
  background: color-mix(in oklab, var(--color-base-content) 11%, var(--color-base-200));
  box-shadow: none;
  font-size: clamp(.6rem, calc(var(--unit) * .26), .8125rem);
  font-weight: 500;
  line-height: 1.05;
  gap: 1px;
  white-space: normal;
  overflow-wrap: break-word;
}
.ansi-key:not(:disabled):hover { background: var(--color-primary); color: var(--color-primary-content); }
.ansi-key sup { font-size: .82em; }
</style>
