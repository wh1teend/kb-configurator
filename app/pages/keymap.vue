<script setup lang="ts">
import { CopyIcon, Redo2Icon, Undo2Icon } from '@lucide/vue'
import KbPicker from '~/components/kb/KbPicker.vue'
import KeymapBoard from '~/components/keymap/KeymapBoard.vue'
import KeymapKeyInfo from '~/components/keymap/KeymapKeyInfo.vue'
import KeymapTextEditor from '~/components/keymap/KeymapTextEditor.vue'
import SettingsTrackball from '~/components/settings/SettingsTrackball.vue'
import { Button } from '~/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '~/components/ui/dialog'
import { Field, FieldGroup, FieldLabel } from '~/components/ui/field'
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from '~/components/ui/select'
import { decodeKeycode } from '~/lib/keycodes'
import type { AddLayerPlan } from '~/lib/layerOps'
import { textSlotIndex } from '~/lib/legends'
import { TEXT_SLOT_KEYCODE_BASE } from '~/lib/protocol/textSlots'
import { allocateTextSlot, readTextSlotUsage, TextSlotsFull, writeTextSlotWithReclaim, type TextSlotUsage } from '~/lib/textSlotAllocation'

const { session, layout, status, definition } = useKeyboard()
const {
  layers, layerNames, assignWithHistory, copyWithHistory, replayEdit, canUndo, canRedo,
  pinnedTextSlots, clearEditHistory,
  renameLayer, prepareAddLayer, prepareDeleteLayer, addLayer, deleteLayer,
} = useKeymap()
const { notify } = useNotify()
const { confirm } = useConfirm()
const { t } = useI18n()
const { cache: textSlots, load: loadTextSlots, save: saveTextSlot } = useTextSlots()
const layer = ref(0)
const selected = ref<string | null>(null)
const copyTarget = ref<number | null>(null)
const busy = ref(false)
const layerOperation = ref<'checkingNext' | 'adding' | 'checkingAffected' | 'moving' | ''>('')
const addPreview = shallowRef<AddLayerPlan>()
const copyTargetId = useId()
const addCancel = useTemplateRef<InstanceType<typeof Button>>('addCancel')
let addTrigger: Element | null = null

const data = computed(() => layers.value.get(layer.value))
const locked = computed(() => busy.value || status.value !== 'connected')
const trackball = useTemplateRef<InstanceType<typeof SettingsTrackball>>('trackball')
const pointerSelected = computed(() => selected.value === 'pointer:general')
const current = computed(() => {
  const id = selected.value
  if (!id) return undefined
  const encoder = /^enc:(\d+):(ccw|cw)$/.exec(id)
  if (!encoder) return data.value?.keys.get(id)
  const codes = data.value?.encoders.get(Number(encoder[1]))
  return encoder[2] === 'cw' ? codes?.cw : codes?.ccw
})
const currentCode = computed(() => current.value === undefined ? '' : decodeKeycode(current.value).text)
const pickerDisabled = computed(() => locked.value || current.value === undefined)
const editTarget = computed(() => `${layer.value}:${selected.value ?? ''}`)
const copyTargets = computed(() => layerNames.value.flatMap((name, index) => index === layer.value ? [] : [{ name, index }]))

watch(session, () => {
  layer.value = 0
  selected.value = null
  copyTarget.value = null
  if (addPreview.value) cancelAdd()
})
watch(layer, () => {
  selected.value = null
  copyTarget.value = null
}, { flush: 'sync' })

onBeforeRouteLeave(async () => {
  if (busy.value && session.value) return false
  await trackball.value?.flushWrites()
})

function reportError(message: string, error: unknown) {
  notify.error(t('keymap.errorDetail', { message, reason: error instanceof Error ? error.message : String(error) }))
}

async function pick(code: number) {
  const id = selected.value
  const before = current.value
  if (pickerDisabled.value || !id || before === undefined || code === before) return

  busy.value = true
  try {
    await assignWithHistory(layer.value, id, before, code)
  } catch (error) {
    reportError(t('keymap.writeError'), error)
  } finally {
    busy.value = false
  }
}

function inspectTextSlots(board: NonNullable<typeof session.value>) {
  const matrix = board.info.matrix ?? definition.value?.matrix
  if (!matrix) throw new Error(t('keymap.unknownMatrix'))
  return readTextSlotUsage(board, matrix, layout.value, layerNames.value, () => session.value === board && status.value === 'connected')
}

async function textSlotReferenceCount(slot: number) {
  const board = session.value
  if (!board) throw new Error(t('keymap.noKeyboard'))
  return (await inspectTextSlots(board)).get(slot)?.length ?? 0
}

async function submitText(text: string, mode: 'assign' | 'edit' | 'split', clearHistory = false) {
  const board = session.value
  const id = selected.value
  const before = current.value
  const targetLayer = layer.value
  if (pickerDisabled.value || !board?.textSlots || !id || before === undefined) throw new Error(t('keymap.selectTextTarget'))
  const previous = textSlotIndex(before)
  if (previous === undefined && mode !== 'assign') throw new Error(t('keymap.textSlotMissing'))
  const sameTarget = () => session.value === board && status.value === 'connected' && layer.value === targetLayer && selected.value === id

  busy.value = true
  try {
    await loadTextSlots()
    const state = textSlots.value
    if (!state?.info || state.texts.size !== state.info.slotCount) throw new Error(state?.error || t('keymap.textSlotsReadError'))
    if (!sameTarget()) throw new Error(t('keymap.textTargetChanged'))
    let pinned = pinnedTextSlots()
    let usage: TextSlotUsage | undefined
    let slot: number
    if (mode === 'edit' && previous !== undefined) {
      slot = previous
    } else {
      usage = await inspectTextSlots(board)
      if (!sameTarget()) throw new Error(t('keymap.textTargetChanged'))
      const { slotCount } = state.info
      const splitFrom = mode === 'split' ? previous : undefined
      try {
        slot = allocateTextSlot(text, slotCount, state.texts, usage, splitFrom, pinned)
      } catch (error) {
        if (!clearHistory || !(error instanceof TextSlotsFull) || !error.heldByHistory) throw error
        slot = allocateTextSlot(text, slotCount, state.texts, usage, splitFrom)
        clearEditHistory()
        pinned = pinnedTextSlots()
      }
    }
    if (state.texts.get(slot) !== text) {
      await writeTextSlotWithReclaim(slot, text, {
        texts: state.texts, pinned,
        readUsage: async () => usage ?? await inspectTextSlots(board),
        write: async (index, value) => {
          if (!sameTarget() || textSlots.value !== state) throw new Error(t('keymap.textTargetChanged'))
          await saveTextSlot(index, value)
        },
      })
    }
    if (mode === 'edit') return
    if (!sameTarget()) throw new Error(t('keymap.textTargetChanged'))
    const code = TEXT_SLOT_KEYCODE_BASE + slot
    if (code !== before) await assignWithHistory(targetLayer, id, before, code)
  } finally {
    busy.value = false
  }
}

async function rename(index: number, name: string) {
  if (locked.value) return
  busy.value = true
  try {
    await renameLayer(index, name)
  } catch (error) {
    reportError(t('keymap.renameError'), error)
  } finally {
    busy.value = false
  }
}

async function startAdd() {
  if (locked.value) return
  const board = session.value
  addTrigger = document.activeElement
  busy.value = true
  layerOperation.value = 'checkingNext'
  try {
    const preview = await prepareAddLayer()
    if (session.value !== board) return
    if (preview.hasOldAssignments || preview.leds.length || preview.rgbUnavailable) addPreview.value = preview
    else await applyAdd(preview, false)
  } catch (error) {
    reportError(t('keymap.addError'), error)
  } finally {
    layerOperation.value = ''
    if (!addPreview.value) busy.value = false
  }
}

async function applyAdd(preview: AddLayerPlan, keep: boolean) {
  const board = session.value
  addPreview.value = undefined
  layerOperation.value = 'adding'
  try {
    await addLayer(preview, keep)
    if (session.value === board) {
      layer.value = preview.index
      notify.success(t('keymap.added'))
    }
  } catch (error) {
    reportError(t('keymap.addError'), error)
  } finally {
    layerOperation.value = ''
    busy.value = false
  }
}

function cancelAdd() {
  addPreview.value = undefined
  busy.value = false
}

function focusAddCancel(event: Event) {
  const button = addCancel.value?.$el
  if (!(button instanceof HTMLElement)) return
  event.preventDefault()
  button.focus()
}

function restoreAddFocus(event: Event) {
  if (!(addTrigger instanceof HTMLElement)) return
  event.preventDefault()
  addTrigger.focus()
}

async function removeLayer(index: number) {
  const board = session.value
  if (locked.value || !board?.layerMeta) return
  busy.value = true
  layerOperation.value = 'checkingAffected'
  try {
    await trackball.value?.flushWrites()
    const plan = await prepareDeleteLayer(index)
    const following = layerNames.value.slice(index + 1).map((name, offset) => `${name} → ${index + offset}`)
    const move = following.length > 4
      ? t('keymap.moveRange', { first: index + 1, last: plan.visibleCount })
      : following.length ? t('keymap.moveList', { layers: following.join(', ') }) : ''
    const message = [
      move,
      t('keymap.clearLayer', { index: plan.visibleCount }),
      t('keymap.affectedReferences', { keys: plan.keyReferences, encoders: plan.encoderReferences }),
      plan.combos.length ? t('keymap.affectedCombos', {
        combos: plan.combos.map(change => change.after.keys.length === 0 && change.before.keys.some(Boolean)
          ? t('keymap.removedCombo', { index: change.index }) : `#${change.index}`).join(', '),
      }) : '',
      plan.tapDances.length ? t('keymap.affectedDances', {
        dances: plan.tapDances.map(change => `TD(${change.index})`).join(', '),
      }) : '',
      plan.pointerModes.length ? t('keymap.affectedPointerModes', {
        modes: plan.pointerModes.map(change => trackball.value?.modeNames[change.index] ?? `#${change.index}`).join(', '),
      }) : '',
      plan.rgbUnavailable ? t('keymap.deleteRgbUnavailable')
        : plan.leds.length ? t('keymap.affectedLeds', plan.leds.length) : '',
      plan.autoMouse ? t(plan.autoMouse.name ? 'keymap.autoMouseMoved' : 'keymap.autoMouseHidden', plan.autoMouse) : '',
      t('keymap.clearUndo'),
    ].filter(Boolean).join(' ')
    layerOperation.value = ''
    if (session.value !== board || !await confirm({
      title: t('keymap.deleteTitle', { index, name: layerNames.value[index] }),
      message, confirmLabel: t('keymap.deleteLayer'), danger: true,
    }) || session.value !== board) return

    layerOperation.value = 'moving'
    await deleteLayer(plan)
    if (session.value !== board) return
    layer.value = Math.min(layer.value > index ? layer.value - 1 : layer.value, plan.visibleCount - 1)
    selected.value = null
    copyTarget.value = null
    await trackball.value?.load()
    notify.success(t('keymap.deleted'))
  } catch (error) {
    reportError(t('keymap.deleteError'), error)
  } finally {
    layerOperation.value = ''
    busy.value = false
  }
}

async function copyLayer() {
  const board = session.value
  const source = layer.value
  const target = copyTarget.value
  if (locked.value || !board || !data.value || target === null || target === source) return

  const destination = `${target} ${layerNames.value[target]}`
  busy.value = true
  try {
    const accepted = await confirm({
      title: t('keymap.copyTitle', { destination }),
      message: t('keymap.copyWarning'),
      confirmLabel: t('keymap.copyLayer'),
      danger: true,
    })
    if (!accepted || session.value !== board || status.value !== 'connected') return

    await copyWithHistory(source, target)
    if (session.value !== board) return
    layer.value = target
    notify.success(t('keymap.copied', { destination }))
  } catch (error) {
    reportError(t('keymap.copyError'), error)
  } finally {
    busy.value = false
  }
}

async function replay(direction: 'undo' | 'redo') {
  if (locked.value || (direction === 'undo' ? !canUndo.value : !canRedo.value)) return
  busy.value = true
  try {
    const restored = await replayEdit(direction)
    if (!restored) return
    layer.value = restored.layer
    selected.value = restored.id
  } catch (error) {
    reportError(t(direction === 'undo' ? 'keymap.undoError' : 'keymap.redoError'), error)
  } finally {
    busy.value = false
  }
}

function deselect() {
  if (!locked.value) selected.value = null
}

function onShortcut(event: KeyboardEvent) {
  if (event.defaultPrevented || event.isComposing) return
  if (event.key === 'Escape' && selected.value && !locked.value
    && !document.querySelector('[data-state="open"][role="dialog"], [data-state="open"][role="alertdialog"], [data-slot="select-content"][data-state="open"], :popover-open')) {
    if (document.activeElement?.closest('[data-key-inspector]')) {
      document.querySelector<HTMLElement>(`[data-key-id="${CSS.escape(selected.value)}"]`)?.focus({ preventScroll: true })
    }
    deselect()
    return
  }
  if (event.altKey || !(event.ctrlKey || event.metaKey)) return
  const target = event.target
  if (target instanceof HTMLElement && (target.isContentEditable || target.closest('input, textarea, select'))) return
  const key = event.key.toLowerCase()
  if (key !== 'z' && !(key === 'y' && event.ctrlKey && !event.shiftKey)) return
  event.preventDefault()
  if (!event.repeat) void replay(key === 'y' || event.shiftKey ? 'redo' : 'undo')
}

onMounted(() => window.addEventListener('keydown', onShortcut))
onBeforeUnmount(() => window.removeEventListener('keydown', onShortcut))
</script>

<template>
  <section v-if="session && layout" class="flex min-w-0 flex-col gap-3" :aria-label="t('keymap.title')">
    <KeymapBoard
      v-model="layer" :selected="selected" :busy="busy" :pointer-dpi="trackball?.normalDpi" manage-layers
      @select="selected = $event" @blank="deselect" @rename="rename" @add="startAdd" @delete="removeLayer"
    >
      <template #inspector>
        <KeymapKeyInfo v-if="selected && current !== undefined" :code="current" :slot="selected" :layer="layer" :disabled="pickerDisabled" @pick="pick">
          <template #text="{ slot: textSlot }">
            <KeymapTextEditor
              :target="editTarget" :slot="textSlot" :disabled="pickerDisabled"
              :inspect="textSlotReferenceCount" :submit="submitText"
              trigger-class="w-full"
            />
          </template>
        </KeymapKeyInfo>
      </template>
    </KeymapBoard>
    <div class="flex flex-wrap items-center justify-between gap-2 px-1">
      <p class="min-w-0 text-sm text-muted-foreground" aria-live="polite">
        <span v-if="layerOperation">{{ t(`keymap.operation.${layerOperation}`) }}</span>
        <code v-else-if="currentCode" class="wrap-anywhere font-mono">{{ currentCode }}</code>
        <span v-else-if="pointerSelected">{{ t('keymap.pointerSettings') }}</span>
        <template v-else>{{ t(session.info.encoders ? 'keymap.selectKeyOrEncoder' : 'keymap.selectKey') }}</template>
      </p>
      <div class="flex flex-wrap items-center gap-2">
        <div class="flex items-center gap-1" role="group" :aria-label="t('keymap.history')">
          <Button
            type="button" variant="outline" size="icon"
            :aria-label="t('keymap.undo')" :title="t('keymap.undoShortcut')"
            aria-keyshortcuts="Control+Z Meta+Z" :disabled="locked || !canUndo" @click="replay('undo')"
          >
            <Undo2Icon aria-hidden="true" />
          </Button>
          <Button
            type="button" variant="outline" size="icon"
            :aria-label="t('keymap.redo')" :title="t('keymap.redoShortcut')"
            aria-keyshortcuts="Control+Shift+Z Meta+Shift+Z Control+Y" :disabled="locked || !canRedo" @click="replay('redo')"
          >
            <Redo2Icon aria-hidden="true" />
          </Button>
        </div>
        <form v-if="copyTargets.length" class="flex flex-wrap items-center gap-1" @submit.prevent="copyLayer">
          <FieldGroup class="w-36 max-w-full sm:w-40">
            <Field orientation="horizontal">
              <FieldLabel :for="copyTargetId" class="sr-only">{{ t('keymap.copyTarget') }}</FieldLabel>
              <Select v-model="copyTarget" :disabled="locked || !data">
                <SelectTrigger :id="copyTargetId" class="w-full" :aria-label="t('keymap.copyTarget')">
                  <SelectValue :placeholder="t('keymap.copyTo')" />
                </SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    <SelectItem v-for="{ name, index } in copyTargets" :key="index" :value="index">{{ index }} {{ name }}</SelectItem>
                  </SelectGroup>
                </SelectContent>
              </Select>
            </Field>
          </FieldGroup>
          <Button type="submit" variant="secondary" :disabled="locked || !data || copyTarget === null">
            <CopyIcon data-icon="inline-start" aria-hidden="true" />
            {{ t('keymap.copyLayer') }}
          </Button>
        </form>
      </div>
    </div>
    <SettingsTrackball
      v-if="session.pointer" v-show="pointerSelected" ref="trackball"
      class="mx-auto max-w-[800px]" :blocked="locked"
    />
    <KbPicker v-if="!pointerSelected"
      :layer-count="layerNames.length" :layer-names="layerNames" :current="current"
      :disabled="pickerDisabled" @pick="pick"
    >
      <template #text>
        <KeymapTextEditor
          :target="editTarget" :disabled="pickerDisabled"
          :inspect="textSlotReferenceCount" :submit="submitText"
        />
      </template>
    </KbPicker>
    <Dialog :open="!!addPreview" @update:open="open => { if (!open) cancelAdd() }">
      <DialogContent
        v-if="addPreview" :show-close-button="false" class="sm:max-w-md"
        @open-auto-focus="focusAddCancel" @close-auto-focus="restoreAddFocus" @pointer-down-outside.prevent
      >
        <DialogHeader>
          <DialogTitle class="text-balance">
            {{ t(addPreview.hasOldAssignments ? 'keymap.addOldAssignmentsTitle' : 'keymap.addTitle', { index: addPreview.index }) }}
          </DialogTitle>
          <DialogDescription as="div" class="flex flex-col gap-2 text-pretty">
            <p v-if="addPreview.hasOldAssignments">{{ t('keymap.addOldAssignmentsWarning') }}</p>
            <p v-if="addPreview.leds.length">{{ t('keymap.addClearsRgb') }}</p>
            <p v-else-if="addPreview.rgbUnavailable">{{ t('keymap.addRgbUnavailable') }}</p>
            <p>{{ t('keymap.clearUndo') }}</p>
          </DialogDescription>
        </DialogHeader>
        <DialogFooter class="sm:flex-wrap">
          <Button ref="addCancel" type="button" variant="outline" @click="cancelAdd">{{ t('common.cancel') }}</Button>
          <Button v-if="addPreview.hasOldAssignments" type="button" variant="secondary" @click="applyAdd(addPreview, true)">
            {{ t('keymap.keepAssignments') }}
          </Button>
          <Button type="button" :variant="addPreview.hasOldAssignments ? 'destructive' : 'default'" @click="applyAdd(addPreview, false)">
            {{ t(addPreview.hasOldAssignments ? 'keymap.clearAndAdd' : 'keymap.addLayer') }}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  </section>
</template>
