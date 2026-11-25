<script setup lang="ts">
import { TypeIcon } from '@lucide/vue'
import KeymapTextEditor from '~/components/keymap/KeymapTextEditor.vue'
import { Alert, AlertDescription } from '~/components/ui/alert'
import { Badge } from '~/components/ui/badge'
import KbPickerChoice from '~/components/kb/KbPickerChoice.vue'
import { TooltipProvider } from '~/components/ui/tooltip'
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '~/components/ui/empty'
import { Skeleton } from '~/components/ui/skeleton'
import { layoutEncoderIndices } from '~/lib/keyboards'
import { TEXT_SLOT_KEYCODE_BASE } from '~/lib/protocol/textSlots'
import type { TextSlotUsage } from '~/lib/textSlotAllocation'

type TextMode = 'assign' | 'edit' | 'split'
const props = defineProps<{
  activeTab: boolean
  /** A key is selected on the board, so clicking a text tile puts it on that key. */
  canAssign: boolean
  disabled: boolean
  revision: number
  layerNames: readonly string[]
  inspect: (isCurrent: () => boolean) => Promise<TextSlotUsage>
  submit: (layer: number, id: string, slot: number, text: string, mode: TextMode, clearHistory?: boolean) => Promise<void>
}>()
const emit = defineEmits<{ assign: [code: number] }>()
const { t } = useI18n()
const { session, layout } = useKeyboard()
const { cache, slots, problem, loading } = useTextAssignmentInventory(
  () => props.activeTab, () => props.revision, () => props.layerNames.length, props.inspect,
)

const rows = computed(() => {
  if (!slots.value || !cache.value?.info) return []
  const keys = new Set(layout.value?.keys.map(({ row, col }) => `${row},${col}`))
  const encoders = new Set(layoutEncoderIndices(layout.value))
  return Array.from(slots.value.entries()).sort(([a], [b]) => a - b).flatMap(([slot, references]) =>
    references.flatMap(location => {
      if (location.kind !== 'key' && location.kind !== 'encoder') return []
      const { layer } = location
      if (layer >= props.layerNames.length) return []
      const id = location.kind === 'key' ? `${location.row},${location.col}` : `enc:${location.encoder}:${location.direction}`
      if (location.kind === 'key' ? !keys.has(id) : !encoders.has(location.encoder)) return []
      const layerLabel = `${layer} · ${props.layerNames[layer]}`
      const label = location.kind === 'key'
        ? t('picker.text.location.key', { layer: layerLabel, row: location.row, col: location.col })
        : t('picker.text.location.encoder', { layer: layerLabel, encoder: location.encoder, direction: location.direction.toUpperCase() })
      return [{ layer, id, slot, label, references: references.length, text: cache.value?.texts.get(slot) }]
    }),
  )
})
// One tile per text; several keys can share a slot.
const texts = computed(() => [...new Map(rows.value.map(row => [row.slot, row.text])).entries()]
  .map(([slot, text]) => ({ slot, code: TEXT_SLOT_KEYCODE_BASE + slot, text })))
</script>

<template>
  <section class="rounded-xl border bg-card p-3 sm:p-4" :aria-label="t('keymap.textWorkspace.title')">
    <Alert v-if="!session?.textSlots" role="status">
      <AlertDescription>{{ t('keymap.textWorkspace.unsupported') }}</AlertDescription>
    </Alert>
    <Alert v-else-if="problem" variant="destructive" role="alert">
      <AlertDescription>{{ problem.cause
        ? t('keymap.errorDetail', { message: t('keymap.textWorkspace.readError'), reason: String(problem.cause) })
        : t('keymap.textSlotsReadError') }}</AlertDescription>
    </Alert>
    <div v-else-if="loading" role="status" class="flex flex-col gap-2">
      <span class="sr-only">{{ t('keymap.textWorkspace.reading') }}</span>
      <Skeleton class="h-12 w-full" />
      <Skeleton class="h-12 w-full" />
    </div>
    <Empty v-else-if="!rows.length">
      <EmptyHeader>
        <EmptyMedia variant="icon"><TypeIcon aria-hidden="true" /></EmptyMedia>
        <EmptyTitle>{{ t('keymap.textWorkspace.empty') }}</EmptyTitle>
        <EmptyDescription>{{ t('keymap.textWorkspace.emptyHint') }}</EmptyDescription>
      </EmptyHeader>
    </Empty>
    <div v-else class="flex flex-col gap-4">
      <div class="flex flex-col gap-2">
        <h2 class="text-sm font-semibold">{{ t('keymap.textWorkspace.palette') }}</h2>
        <p class="text-sm text-pretty text-muted-foreground">{{ t('keymap.textWorkspace.assignHint') }}</p>
        <TooltipProvider>
          <div class="flex flex-wrap gap-1.5">
            <KbPickerChoice
              v-for="item in texts" :key="item.slot" :code="item.code" :title="item.text || t('keymap.empty')"
              :disabled="disabled || !canAssign" :allow-drag="!disabled" @pick="emit('assign', $event)"
            >
              <span class="flex max-w-48 flex-col items-start gap-0.5 py-1 text-start">
                <span dir="auto" class="line-clamp-2 wrap-anywhere">{{ item.text || t('keymap.empty') }}</span>
                <span class="font-mono text-[0.625rem] text-muted-foreground">TS_{{ item.slot }}</span>
              </span>
            </KbPickerChoice>
          </div>
        </TooltipProvider>
      </div>
      <div class="flex flex-col gap-1">
        <h2 class="text-sm font-semibold">{{ t('keymap.textWorkspace.title') }}</h2>
        <ul class="divide-y">
          <li v-for="row in rows" :key="`${row.layer}:${row.id}`" class="flex flex-wrap items-start justify-between gap-3 py-3">
            <div class="flex min-w-0 flex-1 basis-48 flex-col gap-1">
              <div class="flex flex-wrap items-center gap-x-2 gap-y-1">
                <Badge variant="outline" class="font-mono">TS_{{ row.slot }}</Badge>
                <span class="text-sm text-muted-foreground">{{ row.label }}</span>
              </div>
              <p dir="auto" class="max-h-36 overflow-auto text-sm wrap-anywhere whitespace-pre-wrap">{{ row.text || t('keymap.empty') }}</p>
            </div>
            <KeymapTextEditor
              :target="`${row.layer}:${row.id}`" :slot="row.slot" :disabled="disabled"
              :inspect="async () => row.references"
              :submit="(text, mode, clear) => submit(row.layer, row.id, row.slot, text, mode, clear)"
            />
          </li>
        </ul>
      </div>
    </div>
  </section>
</template>
