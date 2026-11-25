<script setup lang="ts">
import {
  ArrowDown, ArrowLeft, ArrowRight, ArrowRightToLine, ArrowUp, CaseUpper, Command, CornerDownLeft,
  Delete, Option, ShipWheel, Space, SquareArrowUp, Volume1, Volume2, VolumeX,
} from '@lucide/vue'

defineProps<{ name: string }>()

const icons = {
  'lucide:arrow-down': ArrowDown, 'lucide:arrow-left': ArrowLeft, 'lucide:arrow-right': ArrowRight,
  'lucide:arrow-right-to-line': ArrowRightToLine, 'lucide:arrow-up': ArrowUp, 'lucide:case-upper': CaseUpper,
  'lucide:command': Command, 'lucide:corner-down-left': CornerDownLeft, 'lucide:delete': Delete, 'lucide:option': Option,
  'lucide:ship-wheel': ShipWheel, 'lucide:space': Space, 'lucide:square-arrow-up': SquareArrowUp,
  'lucide:volume-1': Volume1, 'lucide:volume-2': Volume2, 'lucide:volume-x': VolumeX,
}
</script>

<template>
  <component :is="icons[name as keyof typeof icons]" aria-hidden="true" />
</template>
