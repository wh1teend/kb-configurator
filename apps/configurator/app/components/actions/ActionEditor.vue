<script setup lang="ts">
import { XIcon } from '@lucide/vue'
import KbLegendIcon from '~/components/kb/KbLegendIcon.vue'
import { Badge } from '~/components/ui/badge'
import { Button } from '~/components/ui/button'
import { Card, CardContent, CardFooter, CardHeader, CardTitle } from '~/components/ui/card'
import { Field, FieldDescription, FieldGroup, FieldLabel } from '~/components/ui/field'
import { Input } from '~/components/ui/input'
import { Skeleton } from '~/components/ui/skeleton'
import { ToggleGroup, ToggleGroupItem } from '~/components/ui/toggle-group'
import { keyLegend } from '~/lib/legends'
import type { ArgosTapDanceActions } from '~/lib/protocol/argos'

type Action = keyof ArgosTapDanceActions
const props = defineProps<{
  actions: readonly Action[]
  codes: ArgosTapDanceActions
  layerNames: readonly string[]
  disabled: boolean
  canSave: boolean
  canRemove: boolean
  invalidTerm: boolean
  keyName: string
  reading: boolean
  needsAction: boolean
}>()
const emit = defineEmits<{ clear: [action: Action]; save: []; remove: [] }>()
const active = defineModel<Action>('active', { required: true })
const term = defineModel<number | string>('term', { required: true })
const { t } = useI18n()
const { language } = useKeyboardLanguage()
const termId = useId()
const actionsId = useId()
const rows = computed(() => props.actions.map(key => ({
  key,
  label: t(`actions.gesture.${key}`),
  legend: props.codes[key] ? keyLegend(props.codes[key], language.value, props.layerNames, undefined, t) : undefined,
})))

function selectAction(value: unknown) {
  const action = props.actions.find(key => key === value)
  if (action) active.value = action
}
</script>

<template>
  <form class="min-w-0" @submit.prevent="emit('save')">
    <Card size="sm">
      <CardHeader>
        <CardTitle :id="actionsId" role="heading" aria-level="2">{{ t('actions.editorTitle') }}</CardTitle>
      </CardHeader>
      <CardContent class="flex min-w-0 flex-col gap-4">
        <ToggleGroup
          type="single" orientation="vertical" :spacing="1" :model-value="active" :disabled="disabled" :aria-labelledby="actionsId"
          class="w-full flex-col items-stretch gap-1 p-0.5" @update:model-value="selectAction"
        >
          <div v-for="{ key, label, legend } in rows" :key="key" class="flex min-w-0 items-center gap-1">
            <ToggleGroupItem
              :value="key" :aria-label="t('actions.actionResult', { action: label, result: legend?.title ?? t('actions.noAction') })"
              class="h-auto min-h-9 min-w-0 flex-1 justify-between gap-2 rounded-lg px-2 py-1 text-start whitespace-normal focus-visible:ring-inset data-[state=on]:ring-1 data-[state=on]:ring-primary/60 data-[state=on]:ring-inset"
            >
              <span class="min-w-0 truncate" :title="label">{{ label }}</span>
              <Badge variant="secondary" class="max-w-24 min-w-12 justify-center" :title="legend?.title">
                <KbLegendIcon v-if="legend?.icon" :name="legend.icon" class="shrink-0" aria-hidden="true" />
                <span class="truncate">{{ legend?.label || legend?.badge || '—' }}</span>
                <span v-if="legend?.label && legend.badge" class="truncate text-muted-foreground">{{ legend.badge }}</span>
              </Badge>
            </ToggleGroupItem>
            <Button
              type="button" variant="ghost" size="icon-sm" :aria-label="t('actions.clearAction', { action: label })"
              :disabled="disabled || !legend" @click="emit('clear', key)"
            >
              <XIcon aria-hidden="true" />
            </Button>
          </div>
        </ToggleGroup>
        <FieldGroup>
          <Field :data-invalid="invalidTerm || undefined">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <FieldLabel :for="termId">{{ t('actions.tappingTerm') }}</FieldLabel>
              <Input
                :id="termId" v-model.number="term" type="number" min="0" max="65535" step="1"
                class="w-24 tabular-nums" :aria-invalid="invalidTerm" :aria-describedby="`${termId}-help`" :disabled="disabled"
              />
            </div>
            <FieldDescription :id="`${termId}-help`" :class="{ 'text-destructive': invalidTerm }">
              {{ t(invalidTerm ? 'actions.invalidTerm' : 'actions.defaultTerm') }}
            </FieldDescription>
            <FieldDescription v-if="needsAction">{{ t('actions.needsAction') }}</FieldDescription>
          </Field>
        </FieldGroup>
        <div role="status" class="text-sm text-muted-foreground">
          <template v-if="reading">
            <Skeleton class="h-4 w-32" />
            <span class="sr-only">{{ t('actions.reading') }}</span>
          </template>
          <code v-else-if="keyName" class="wrap-anywhere font-mono">{{ keyName }}</code>
          <template v-else>{{ t('actions.selectKey') }}</template>
        </div>
      </CardContent>
      <CardFooter class="flex-wrap gap-2">
        <Button type="submit" size="sm" :disabled="!canSave">{{ t('common.confirm') }}</Button>
        <Button v-if="canRemove" type="button" size="sm" variant="destructive" :disabled="disabled" @click="emit('remove')">
          {{ t('actions.remove') }}
        </Button>
      </CardFooter>
    </Card>
  </form>
</template>
