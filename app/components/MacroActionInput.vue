<script setup lang="ts">
import { decodeKeycode } from '~/lib/keycodes'
import { MAX_MACRO_DELAY, type MacroAction } from '~/utils/macros'

const action = defineModel<MacroAction>({ required: true })
defineProps<{ label: string; position: number }>()
defineEmits<{ pickKey: [event: MouseEvent] }>()

function updateDelay(ms: number | null | undefined) {
  if (action.value.kind === 'delay' && ms != null && ms !== action.value.ms) {
    action.value = { kind: 'delay', ms }
  }
}
</script>

<template>
  <UTextarea
    v-if="action.kind === 'text'"
    :aria-label="`Text for action ${position}`"
    :model-value="action.text"
    placeholder="ASCII text"
    :rows="1"
    autoresize
    class="w-full"
    @update:model-value="text => action = { kind: 'text', text: String(text ?? '') }"
  />
  <UInputNumber
    v-else-if="action.kind === 'delay'"
    :model-value="action.ms"
    :aria-label="`Delay in milliseconds for action ${position}`"
    :min="0"
    :max="MAX_MACRO_DELAY"
    :format-options="{ useGrouping: false }"
    disable-wheel-change
    class="w-36 tabular-nums"
    @update:model-value="updateDelay"
  />
  <div v-else-if="action.kind === 'raw'" class="min-w-0 space-y-1">
    <code class="text-sm wrap-anywhere">{{ Array.from(action.bytes, b => b.toString(16).toUpperCase().padStart(2, '0')).join(' ') }}</code>
    <p v-if="action.endsMacro" class="text-xs text-muted">Incomplete command. Keep it last or remove it.</p>
  </div>
  <UButton
    v-else
    color="neutral"
    variant="outline"
    :aria-label="`${label} key for action ${position}: ${decodeKeycode(action.keycode).text}`"
    @click="$emit('pickKey', $event)"
  >
    <code>{{ decodeKeycode(action.keycode).text }}</code>
  </UButton>
</template>
