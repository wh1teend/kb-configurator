<script setup lang="ts">
import { Button } from '~/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '~/components/ui/card'
import { parseKeycode } from '~/lib/keycodes'

const props = defineProps<{ ccw: number; cw: number; disabled?: boolean }>()
const emit = defineEmits<{ apply: [ccw: number, cw: number] }>()
const { t } = useI18n()

// The encoder sends plain keys, so shortcut modes use this computer's modifier (⌘ on Apple, Ctrl elsewhere).
const mod = import.meta.client && /Mac|iPhone|iPad/.test(navigator.platform) ? 'G' : 'C'
// [mode, counter-clockwise, clockwise]; clockwise scrolls down, as in the stock keymap.
const modes = ([
  ['volume', 'KC_VOLD', 'KC_VOLU'],
  ['scroll', 'MS_WHLU', 'MS_WHLD'],
  ['hscroll', 'MS_WHLL', 'MS_WHLR'],
  ['brightness', 'KC_BRID', 'KC_BRIU'],
  ['zoom', `${mod}(KC_MINS)`, `${mod}(KC_EQL)`],
  ['tabs', 'C(S(KC_TAB))', 'C(KC_TAB)'],
  ['history', `${mod}(KC_Z)`, `${mod}(S(KC_Z))`],
  ['arrowsHorizontal', 'KC_LEFT', 'KC_RGHT'],
  ['arrowsVertical', 'KC_UP', 'KC_DOWN'],
] as const).map(([id, ccw, cw]) => ({ id, ccw: parseKeycode(ccw), cw: parseKeycode(cw) }))
</script>

<template>
  <Card size="sm" class="gap-2">
    <CardHeader class="px-3">
      <CardTitle role="heading" aria-level="2">{{ t('keymap.encoderModes.title') }}</CardTitle>
      <CardDescription class="text-xs text-pretty">{{ t('keymap.encoderModes.description') }}</CardDescription>
    </CardHeader>
    <CardContent class="grid grid-cols-2 gap-1 px-3">
      <Button
        v-for="mode in modes" :key="mode.id" type="button" size="sm"
        :variant="mode.ccw === props.ccw && mode.cw === props.cw ? 'default' : 'secondary'"
        :aria-pressed="mode.ccw === props.ccw && mode.cw === props.cw"
        class="h-auto min-h-7 py-1 whitespace-normal" :disabled="disabled"
        @click="emit('apply', mode.ccw, mode.cw)"
      >
        {{ t(`keymap.encoderModes.${mode.id}`) }}
      </Button>
    </CardContent>
  </Card>
</template>
