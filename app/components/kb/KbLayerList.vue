<script setup lang="ts">
import { PencilIcon, PlusIcon, Trash2Icon } from '@lucide/vue'
import { Button } from '~/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '~/components/ui/dialog'
import { Field, FieldDescription, FieldGroup, FieldLabel } from '~/components/ui/field'
import { Input } from '~/components/ui/input'
import { cn } from '~/lib/utils'

const props = defineProps<{
  names: readonly string[]
  storedNames?: readonly string[]
  disabled?: boolean
  manage?: boolean
  nameMax?: number
  localOnly?: boolean
  canAdd?: boolean
  canDelete?: boolean
}>()
const emit = defineEmits<{ rename: [index: number, name: string]; add: []; delete: [index: number] }>()
const layer = defineModel<number>({ required: true })
const { t } = useI18n()
const editing = ref<number>()
const draft = ref('')
const nameId = useId()
let renameTrigger: HTMLElement | undefined
const encoder = new TextEncoder()
const byteCount = computed(() => encoder.encode(draft.value).length)
const counterId = useId()
const invalidName = computed(() => props.nameMax !== undefined && byteCount.value > props.nameMax)
const removeTitle = computed(() => t(props.localOnly ? 'keymap.layerMetaRequired'
  : layer.value === 0 ? 'keymap.baseLayerProtected' : 'keymap.deleteSelectedLayer'))
const scrollable = computed(() => props.names.length > 8)
const list = useTemplateRef<HTMLDivElement>('list')

watch([layer, () => props.names.length], () => {
  const panel = list.value
  const row = panel?.querySelector(`[data-layer-index="${layer.value}"]`)
  if (!scrollable.value || !panel || !row) return
  const item = row.getBoundingClientRect()
  const bounds = panel.getBoundingClientRect()
  if (item.top < bounds.top) panel.scrollTop += item.top - bounds.top
  else if (item.bottom > bounds.bottom) panel.scrollTop += item.bottom - bounds.bottom
}, { flush: 'post' })

function storedName(index: number) {
  return props.storedNames?.[index] ?? ''
}

function startRename(index: number, event: MouseEvent) {
  if (!props.manage || props.disabled || props.nameMax === undefined) return
  if (event.currentTarget instanceof HTMLElement) renameTrigger = event.currentTarget
  layer.value = index
  draft.value = storedName(index)
  editing.value = index
}

function focusName(event: Event) {
  const input = document.getElementById(nameId)
  if (!(input instanceof HTMLInputElement)) return
  event.preventDefault()
  input.focus()
  input.select()
}

function restoreRenameFocus(event: Event) {
  if (!renameTrigger) return
  event.preventDefault()
  renameTrigger.focus()
}

function finishRename() {
  const index = editing.value
  if (index === undefined) return
  if (props.disabled || props.nameMax === undefined || invalidName.value) return
  editing.value = undefined
  if (draft.value !== storedName(index)) emit('rename', index, draft.value)
}

watch(layer, index => { if (index !== editing.value) editing.value = undefined })
</script>

<template>
  <div class="flex w-max max-w-full flex-col items-center gap-2" role="group" :aria-label="t('keymap.layers')">
    <h2 class="text-sm font-semibold text-muted-foreground">{{ t('keymap.layers') }}</h2>
    <div
      ref="list"
      :class="cn('flex w-28 max-w-full flex-col gap-1 rounded-lg bg-muted/50 p-1 sm:w-32',
        scrollable && 'max-h-72 overflow-y-auto overscroll-y-contain [scrollbar-gutter:stable]')"
    >
      <Button
        v-for="(name, index) in names" :key="index" type="button" size="sm"
        :variant="layer === index ? 'default' : 'ghost'"
        class="justify-start tabular-nums"
        :data-layer-index="index" :title="name || t('keymap.layerNumber', { index })"
        :aria-pressed="layer === index" :disabled="disabled"
        @click="layer = index" @dblclick="startRename(index, $event)"
      >
        <span class="w-5 shrink-0 text-right">{{ index }}</span>
        <span class="min-w-0 truncate">{{ name || t('keymap.layerNumber', { index }) }}</span>
      </Button>
    </div>
    <div v-if="manage" class="flex max-w-32 flex-wrap items-center justify-center gap-1">
      <Button
        type="button" variant="ghost" size="icon-sm"
        :aria-label="t('keymap.renameSelectedLayer')" :title="t('keymap.renameSelectedLayer')"
        :disabled="disabled || nameMax === undefined" @click="startRename(layer, $event)"
      >
        <PencilIcon aria-hidden="true" />
      </Button>
      <span :title="removeTitle">
        <Button
          type="button" variant="ghost" size="icon-sm" :aria-label="t('keymap.deleteSelectedLayer')"
          :disabled="disabled || !canDelete || layer === 0" @click="emit('delete', layer)"
        >
          <Trash2Icon aria-hidden="true" />
        </Button>
      </span>
      <span v-if="localOnly || canAdd" :title="localOnly ? t('keymap.layerMetaRequired') : undefined">
        <Button type="button" variant="ghost" size="sm" :disabled="disabled || !canAdd" @click="emit('add')">
          <PlusIcon data-icon="inline-start" aria-hidden="true" />
          {{ t('keymap.addLayer') }}
        </Button>
      </span>
    </div>
    <p v-if="manage && localOnly" class="max-w-28 text-center text-xs text-muted-foreground sm:max-w-32">
      {{ t('keymap.localNames') }}
    </p>
    <Dialog :open="editing !== undefined" @update:open="open => { if (!open) editing = undefined }">
      <DialogContent v-if="editing !== undefined" :show-close-button="false" @open-auto-focus="focusName" @close-auto-focus="restoreRenameFocus">
        <DialogHeader>
          <DialogTitle>{{ t('keymap.renameLayerTitle', { index: editing }) }}</DialogTitle>
          <DialogDescription>{{ t(localOnly ? 'keymap.localNames' : 'keymap.renameLayerDescription') }}</DialogDescription>
        </DialogHeader>
        <form class="flex flex-col gap-4" @submit.prevent="finishRename">
          <FieldGroup>
            <Field :data-invalid="invalidName || undefined">
              <FieldLabel :for="nameId">{{ t('keymap.layerName') }}</FieldLabel>
              <Input
                :id="nameId" v-model="draft" type="text" :placeholder="names[editing]"
                :aria-describedby="counterId" :aria-invalid="invalidName" :disabled="disabled"
              />
              <FieldDescription :id="counterId" :class="cn('tabular-nums', invalidName && 'text-destructive')">
                {{ t('keymap.nameBytes', { count: byteCount, max: nameMax }) }}
              </FieldDescription>
            </Field>
          </FieldGroup>
          <DialogFooter>
            <Button type="button" variant="outline" @click="editing = undefined">{{ t('common.cancel') }}</Button>
            <Button type="submit" :disabled="disabled || invalidName">{{ t('keymap.renameLayer') }}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  </div>
</template>
