<script setup lang="ts">
import { EllipsisIcon, PencilIcon, PlusIcon, Trash2Icon } from '@lucide/vue'
import { Button } from '~/components/ui/button'
import { ContextMenu, ContextMenuContent, ContextMenuGroup, ContextMenuItem, ContextMenuTrigger } from '~/components/ui/context-menu'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '~/components/ui/dialog'
import { DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuTrigger } from '~/components/ui/dropdown-menu'
import { Field, FieldDescription, FieldGroup, FieldLabel } from '~/components/ui/field'
import { Input } from '~/components/ui/input'
import { ToggleGroup, ToggleGroupItem } from '~/components/ui/toggle-group'
import { Tooltip, TooltipContent, TooltipProvider } from '~/components/ui/tooltip'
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
  /** Layers no key on another layer refers to; they render muted with a hollow dot. */
  unreferenced?: ReadonlySet<number>
  /** The firmware's auto-mouse layer: noted separately when no key refers to it. */
  autoLayer?: number
}>()

function referenceNote(index: number): 'keymap.layerUnreferenced' | 'keymap.layerAutoMouse' | undefined {
  if (!props.unreferenced?.has(index)) return undefined
  return index === props.autoLayer ? 'keymap.layerAutoMouse' : 'keymap.layerUnreferenced'
}

// Hover hint per pill, opened by hand and anchored to the hovered element: a TooltipTrigger inside the
// context menu would register with the menu's popper, leaving the tooltip with no anchor.
const hinted = shallowRef<{ index: number; anchor: Element }>()
let hintTimer: ReturnType<typeof setTimeout> | undefined
function hint(index?: number, event?: Event) {
  clearTimeout(hintTimer)
  const anchor = event?.currentTarget
  if (index === undefined || !(anchor instanceof Element)) hinted.value = undefined
  else hintTimer = setTimeout(() => { hinted.value = { index, anchor } }, 300)
}
onBeforeUnmount(() => clearTimeout(hintTimer))
const emit = defineEmits<{ rename: [index: number, name: string]; add: []; delete: [index: number] }>()
const layer = defineModel<number>({ required: true })
const { t } = useI18n()
const editing = ref<number>()
const draft = ref('')
const nameId = useId()
const encoder = new TextEncoder()
const byteCount = computed(() => encoder.encode(draft.value).length)
const counterId = useId()
const invalidName = computed(() => props.nameMax !== undefined && byteCount.value > props.nameMax)
const list = useTemplateRef<HTMLDivElement>('list')

watch([layer, () => props.names.length], () => {
  const panel = list.value
  const row = panel?.querySelector(`[data-layer-index="${layer.value}"]`)
  if (!panel || !row) return
  const item = row.getBoundingClientRect()
  const bounds = panel.getBoundingClientRect()
  if (item.left < bounds.left) panel.scrollLeft += item.left - bounds.left
  else if (item.right > bounds.right) panel.scrollLeft += item.right - bounds.right
}, { flush: 'post' })

function storedName(index: number) {
  return props.storedNames?.[index] ?? ''
}

function selectLayer(index: unknown) {
  if (typeof index === 'number' && !props.disabled) layer.value = index
}

function startRename(index: number) {
  if (!props.manage || props.disabled || props.nameMax === undefined) return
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
  const trigger = list.value?.querySelector<HTMLElement>(`[data-layer-index="${layer.value}"]`)
  if (!trigger) return
  event.preventDefault()
  trigger.focus({ preventScroll: true })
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
  <div class="flex min-w-0 flex-col gap-1">
    <div class="flex min-w-0 items-center gap-1.5">
      <h2 class="sr-only">{{ t('keymap.layers') }}</h2>
      <div ref="list" class="min-w-0 flex-1 overflow-x-auto overscroll-x-contain px-1 py-1.5">
        <TooltipProvider>
          <ToggleGroup
            type="single" :model-value="layer" :disabled="disabled" :aria-label="t('keymap.layers')"
            :spacing="1" class="mx-auto w-max" @update:model-value="selectLayer"
          >
            <Tooltip v-for="(name, index) in names" :key="index" :open="hinted?.index === index">
              <ContextMenu>
                <ContextMenuTrigger as-child :disabled="disabled || !manage">
                  <ToggleGroupItem
                    :value="index" :data-layer-index="index"
                    :data-unreferenced="referenceNote(index) === 'keymap.layerUnreferenced' ? '' : undefined"
                    class="h-8 max-w-44 shrink-0 gap-1.5 rounded-full border border-border bg-background px-2.5 aria-pressed:border-(--layer-color) aria-pressed:bg-accent aria-pressed:text-accent-foreground data-unreferenced:border-dashed data-unreferenced:text-muted-foreground"
                    :style="{ '--layer-color': `var(--layer-${index % 8})` }"
                    @dblclick="startRename(index)"
                    @pointerenter="hint(index, $event)" @pointerleave="hint()" @focus="hint(index, $event)" @blur="hint()"
                  >
                    <span
                      class="size-2 shrink-0 rounded-full"
                      :class="referenceNote(index) === 'keymap.layerUnreferenced' ? 'border border-(--layer-color)' : 'bg-(--layer-color)'" aria-hidden="true"
                    />
                    <span class="font-mono text-xs">{{ index }}</span>
                    <!-- Unnamed layers already show their number; skip the "Layer N" fallback text. -->
                    <span v-if="name && name !== t('keymap.layerNumber', { index })" class="truncate">{{ name }}</span>
                    <span v-if="referenceNote(index)" class="sr-only">{{ t(referenceNote(index)!) }}</span>
                  </ToggleGroupItem>
                </ContextMenuTrigger>
                <ContextMenuContent v-if="manage">
                  <ContextMenuGroup>
                    <ContextMenuItem :disabled="disabled || nameMax === undefined" @select="startRename(index)">
                      <PencilIcon aria-hidden="true" />{{ t('keymap.renameLayer') }}
                    </ContextMenuItem>
                    <ContextMenuItem variant="destructive" :disabled="disabled || !canDelete || index === 0" @select="emit('delete', index)">
                      <Trash2Icon aria-hidden="true" />{{ t('keymap.deleteLayer') }}
                    </ContextMenuItem>
                  </ContextMenuGroup>
                </ContextMenuContent>
              </ContextMenu>
              <TooltipContent :reference="hinted?.index === index ? hinted.anchor : undefined" class="flex max-w-64 flex-col items-start gap-0.5">
                <span class="font-medium">{{ name || t('keymap.layerNumber', { index }) }}</span>
                <span v-if="referenceNote(index)" class="opacity-80">{{ t(referenceNote(index)!) }}</span>
              </TooltipContent>
            </Tooltip>
          </ToggleGroup>
        </TooltipProvider>
      </div>
      <template v-if="manage">
        <DropdownMenu>
          <DropdownMenuTrigger as-child>
            <Button type="button" variant="ghost" size="icon" :disabled="disabled || !names.length"
              :aria-label="t('keymap.layerOptions')" :title="t('keymap.layerOptions')">
              <EllipsisIcon aria-hidden="true" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" class="w-max whitespace-nowrap">
            <DropdownMenuGroup>
              <DropdownMenuItem :disabled="nameMax === undefined" @select="startRename(layer)">
                <PencilIcon aria-hidden="true" />{{ t('keymap.renameSelectedLayer') }}
              </DropdownMenuItem>
              <DropdownMenuItem variant="destructive" :disabled="!canDelete || layer === 0" @select="emit('delete', layer)">
                <Trash2Icon aria-hidden="true" />{{ t('keymap.deleteSelectedLayer') }}
              </DropdownMenuItem>
            </DropdownMenuGroup>
          </DropdownMenuContent>
        </DropdownMenu>
        <span :title="t(localOnly ? 'keymap.layerMetaRequired' : !canAdd ? 'keymap.allLayersVisible' : 'keymap.addLayer')">
          <Button type="button" variant="outline" size="icon" :aria-label="t('keymap.addLayer')"
            :disabled="disabled || !canAdd" @click="emit('add')">
            <PlusIcon aria-hidden="true" />
          </Button>
        </span>
      </template>
    </div>
    <p v-if="manage && localOnly" class="text-xs text-muted-foreground">{{ t('keymap.localNames') }}</p>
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
