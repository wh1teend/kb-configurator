<script setup lang="ts">
import { Button } from '~/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '~/components/ui/tooltip'
import { startKeycodeDrag } from './keycodeDrag'

const props = defineProps<{ code: number; title: string; disabled?: boolean; allowDrag?: boolean }>()
const emit = defineEmits<{ pick: [code: number] }>()

function pick() {
  if (!props.disabled) emit('pick', props.code)
}
</script>

<template>
  <Tooltip>
    <TooltipTrigger as-child>
      <Button
        type="button" variant="secondary" size="sm"
        class="h-auto min-h-8 max-w-full whitespace-normal [&[draggable=true]]:cursor-grab"
        :data-keycode="code" :draggable="allowDrag || undefined"
        :aria-disabled="disabled || undefined" :disabled="disabled && !allowDrag"
        @click="pick" @dragstart="startKeycodeDrag($event, code, !!allowDrag)"
      >
        <slot />
      </Button>
    </TooltipTrigger>
    <TooltipContent>{{ title }}</TooltipContent>
  </Tooltip>
</template>
