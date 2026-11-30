<script setup lang="ts">
import { RotateCcw, RotateCw } from '@lucide/vue'
import { Button } from '~/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '~/components/ui/card'
import { parseKeycode } from '~/lib/keycodes'
import { keyLegend } from '~/lib/legends'

type Direction = 'ccw' | 'cw'
const props = defineProps<{ ccw: number; cw: number; direction?: Direction; disabled?: boolean; layerNames: readonly string[] }>()
const emit = defineEmits<{ apply: [ccw: number, cw: number]; select: [direction: Direction] }>()
const { t } = useI18n()
const { language } = useKeyboardLanguage()
const headingId = useId()
const { session } = useKeyboard()

// Firmware with OS keys sends ⌘ or Ctrl for whichever host it is plugged into; older firmware gets this computer's modifier.
const osKeys = ref(false)
watch(() => session.value?.osProfile, async (client) => {
  osKeys.value = false
  const info = await client?.info().catch(() => undefined)
  if (client === session.value?.osProfile) osKeys.value = info?.osKeys ?? false
}, { immediate: true })
const mod = import.meta.client && /Mac|iPhone|iPad/.test(navigator.platform) ? 'G' : 'C'
// [mode, counter-clockwise, clockwise]; clockwise scrolls down, as in the stock keymap.
const modes = computed(() => ([
  ['volume', 'KC_VOLD', 'KC_VOLU'],
  ['scroll', 'MS_WHLU', 'MS_WHLD'],
  ['hscroll', 'MS_WHLL', 'MS_WHLR'],
  ['brightness', 'KC_BRID', 'KC_BRIU'],
  ['zoom', ...osKeys.value ? ['OS_ZOOM_OUT', 'OS_ZOOM_IN'] : [`${mod}(KC_MINS)`, `${mod}(KC_EQL)`]],
  ['tabs', 'C(S(KC_TAB))', 'C(KC_TAB)'],
  ['history', ...osKeys.value ? ['OS_UNDO', 'OS_REDO'] : [`${mod}(KC_Z)`, `${mod}(S(KC_Z))`]],
  ['arrowsHorizontal', 'KC_LEFT', 'KC_RGHT'],
  ['arrowsVertical', 'KC_UP', 'KC_DOWN'],
] as const).map(([id, ccw, cw]) => ({ id, ccw: parseKeycode(ccw), cw: parseKeycode(cw) })))
const preset = computed(() => modes.value.find(mode => mode.ccw === props.ccw && mode.cw === props.cw)?.id)
// Choosing Custom keeps it marked even while the keys still match a preset, until a preset is picked.
const custom = ref(false)
const active = computed(() => custom.value ? undefined : preset.value)
const rotations = computed(() => ([['ccw', RotateCcw, props.ccw], ['cw', RotateCw, props.cw]] as const).map(([id, icon, code]) => ({
  id, icon, legend: keyLegend(code, language.value, props.layerNames, undefined, t),
})))
</script>

<template>
  <!-- A container query cannot style its own element, so the grid sits inside the container. -->
  <div class="@container/encoder min-w-0 text-sm">
    <div class="grid min-w-0 gap-4 @2xl/encoder:grid-cols-[minmax(20rem,1fr)_minmax(0,2fr)]">
      <Card role="region" :aria-labelledby="headingId">
        <CardHeader>
          <CardTitle><h2 :id="headingId">{{ t('keymap.encoderModes.title') }}</h2></CardTitle>
          <CardDescription>{{ t('keymap.encoderModes.description') }}</CardDescription>
        </CardHeader>
        <CardContent>
          <ul class="grid grid-cols-2 gap-1">
            <li v-for="mode in modes" :key="mode.id" class="min-w-0">
              <Button
                type="button" variant="ghost" :disabled="disabled" :aria-pressed="mode.id === active"
                class="h-full min-h-8 w-full justify-start py-1.5 text-start whitespace-normal wrap-anywhere aria-pressed:border-primary/30 aria-pressed:bg-primary/10 aria-pressed:text-primary"
                @click="custom = false; emit('apply', mode.ccw, mode.cw)"
              >
                {{ t(`keymap.encoderModes.${mode.id}`) }}
              </Button>
            </li>
            <li class="min-w-0">
              <Button
                type="button" variant="ghost" :disabled="disabled" :aria-pressed="!active"
                class="h-full min-h-8 w-full justify-start py-1.5 text-start whitespace-normal wrap-anywhere aria-pressed:border-primary/30 aria-pressed:bg-primary/10 aria-pressed:text-primary"
                @click="custom = true; emit('select', direction ?? 'ccw')"
              >
                {{ t('keymap.encoderModes.custom') }}
              </Button>
            </li>
          </ul>
        </CardContent>
      </Card>
      <Card role="region" :aria-labelledby="`${headingId}-rotations`">
        <CardHeader>
          <CardTitle><h2 :id="`${headingId}-rotations`">{{ t('keymap.encoderModes.rotations') }}</h2></CardTitle>
          <CardDescription>{{ t('keymap.encoderModes.rotationsDescription') }}</CardDescription>
        </CardHeader>
        <CardContent class="grid gap-2 sm:grid-cols-2">
          <Button
            v-for="rotation in rotations" :key="rotation.id" type="button" variant="outline" :disabled="disabled"
            :aria-pressed="direction === rotation.id"
            class="h-auto justify-start gap-3 py-2 text-start whitespace-normal aria-pressed:border-primary aria-pressed:bg-primary/10"
            @click="emit('select', rotation.id)"
          >
            <component :is="rotation.icon" aria-hidden="true" class="size-5 shrink-0 text-muted-foreground" />
            <span class="flex min-w-0 flex-col">
              <span class="text-xs text-muted-foreground">{{ t(`keymap.encoderModes.${rotation.id}`) }}</span>
              <span class="font-medium wrap-anywhere">{{ rotation.legend.title.split(' · ')[0] || rotation.legend.label }}</span>
            </span>
          </Button>
        </CardContent>
      </Card>
    </div>
  </div>
</template>
