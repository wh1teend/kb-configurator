<script setup lang="ts">
import { keyLegend } from '~/lib/legends'
import type { ArgosTapDanceActions } from '~/lib/protocol/argos'

type Action = keyof ArgosTapDanceActions
const props = defineProps<{
  actions: readonly { key: Action; label: string }[]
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
const { language } = useKeyboardLanguage()
const termId = useId()
const rows = computed(() => props.actions.map(action => ({
  ...action,
  legend: props.codes[action.key] ? keyLegend(props.codes[action.key], language.value, props.layerNames) : undefined,
})))
</script>

<template>
  <form class="bg-base-200/50 px-2 py-3" @submit.prevent="emit('save')">
    <h2 class="mb-2 px-2 text-sm font-semibold text-base-content/75">Action → Result</h2>
    <fieldset :disabled="disabled" class="space-y-1">
      <div
        v-for="{ key, label, legend } in rows" :key="key" class="flex items-center gap-1 rounded-field pr-1.5"
        :class="active === key ? 'bg-primary text-primary-content' : ''"
      >
        <button
          type="button" class="flex min-h-10 min-w-0 flex-1 items-center justify-between gap-2 rounded-field px-2 text-left text-sm font-medium enabled:cursor-pointer enabled:hover:bg-base-content/10 disabled:opacity-50"
          :aria-pressed="active === key" :aria-label="`${label}: ${legend?.title ?? 'No action'}`" @click="active = key"
        >
          <span class="whitespace-nowrap">{{ label }} <span aria-hidden="true">→</span></span>
          <span
            class="flex h-8 max-w-24 min-w-12 shrink-0 items-center justify-center gap-1 rounded-field bg-base-300 px-1.5 text-xs text-base-content"
            :title="legend?.title"
          >
            <Icon v-if="legend?.icon" :name="legend.icon" class="shrink-0" aria-hidden="true" />
            <span class="truncate">{{ legend?.label || legend?.badge || '—' }}</span>
            <span v-if="legend?.label && legend.badge" class="truncate text-base-content/75">{{ legend.badge }}</span>
          </span>
        </button>
        <button
          type="button" class="grid size-8 shrink-0 place-items-center rounded-field enabled:cursor-pointer enabled:hover:bg-base-content/10 disabled:opacity-40"
          :aria-label="`Clear ${label}`" :disabled="!legend"
          @click="emit('clear', key)"
        >
          <Icon name="lucide:x" class="size-4" aria-hidden="true" />
        </button>
      </div>
      <div class="space-y-2 px-2 pt-3">
        <div class="flex items-center justify-between gap-2">
          <label :for="termId" class="text-sm">Tapping term</label>
          <input
            :id="termId" v-model.number="term" type="number" min="0" max="65535" step="1"
            class="input input-sm w-21 tabular-nums" :aria-invalid="invalidTerm" :aria-describedby="`${termId}-help`"
          >
        </div>
        <p :id="`${termId}-help`" class="text-xs" :class="invalidTerm ? 'text-error' : 'text-base-content/75'">
          {{ invalidTerm ? 'Enter a whole number from 0 to 65,535 ms.' : '0 means default tapping term.' }}
        </p>
        <p v-if="needsAction" class="text-xs text-base-content/75">Choose at least one action to save.</p>
        <div class="flex flex-wrap gap-1.5">
          <button type="submit" class="btn btn-sm btn-primary" :disabled="!canSave">Confirm</button>
          <button v-if="canRemove" type="button" class="btn btn-sm btn-ghost text-error" @click="emit('remove')">
            Remove tap dance
          </button>
        </div>
      </div>
    </fieldset>
    <p role="status" class="mt-3 px-2 text-sm text-base-content/75">
      <template v-if="reading">Reading key actions…</template>
      <code v-else-if="keyName" class="font-mono">{{ keyName }}</code>
      <template v-else>Select a key to edit its actions.</template>
    </p>
  </form>
</template>
