<script setup lang="ts">
import type { Layout, LayoutKey } from '~/lib/keyboards'
import type { DecodedKeycode } from '~/lib/keycodes'

/** Draws a KLE layout; keys are addressed as `row,col`. */
const props = defineProps<{
  layout: Layout
  /** Keycap legends by `row,col`. Missing keys render blank. */
  legends?: ReadonlyMap<string, DecodedKeycode>
  /** Currently selected key (`row,col`). */
  selected?: string | null
  /** Extra highlighted keys (`row,col`), e.g. combo members. */
  highlighted?: ReadonlySet<string>
  /** Key unit in pixels. */
  unit?: number
}>()

const emit = defineEmits<{ select: [key: LayoutKey] }>()

const u = computed(() => props.unit ?? 56)
const gap = 4

function keyStyle(k: LayoutKey) {
  return {
    left: `${k.x * u.value}px`,
    top: `${k.y * u.value}px`,
    width: `${k.w * u.value - gap}px`,
    height: `${k.h * u.value - gap}px`,
    transform: k.r ? `rotate(${k.r}deg)` : undefined,
    transformOrigin: k.r ? `${(k.rx - k.x) * u.value}px ${(k.ry - k.y) * u.value}px` : undefined,
  }
}
</script>

<template>
  <div class="relative" :style="{ width: `${layout.width * u}px`, height: `${layout.height * u}px` }">
    <button
      v-for="k in layout.keys"
      :key="`${k.row},${k.col}`"
      type="button"
      class="absolute flex flex-col items-center justify-center overflow-hidden border text-center text-xs leading-tight transition-colors"
      :class="[
        k.encoder !== undefined ? 'rounded-full' : 'rounded-md',
        selected === `${k.row},${k.col}`
          ? 'border-primary bg-primary/15 ring-2 ring-primary'
          : highlighted?.has(`${k.row},${k.col}`)
            ? 'border-secondary bg-secondary/15'
            : 'border-default bg-elevated hover:border-primary/60',
      ]"
      :style="keyStyle(k)"
      :title="legends?.get(`${k.row},${k.col}`)?.text"
      @click="emit('select', k)"
    >
      <span class="px-0.5 font-medium break-words">{{ legends?.get(`${k.row},${k.col}`)?.label ?? '' }}</span>
      <span v-if="legends?.get(`${k.row},${k.col}`)?.sub" class="text-[10px] text-muted">
        {{ legends?.get(`${k.row},${k.col}`)?.sub }}
      </span>
    </button>
  </div>
</template>
