<script setup lang="ts">
import KbPicker from '~/components/kb/KbPicker.vue'
import KeymapBoard from '~/components/keymap/KeymapBoard.vue'
import KeymapKeyInfo from '~/components/keymap/KeymapKeyInfo.vue'
import KeymapTextEditor from '~/components/keymap/KeymapTextEditor.vue'
import SettingsTrackball from '~/components/settings/SettingsTrackball.vue'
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
const { cache: textSlots, load: loadTextSlots, save: saveTextSlot } = useTextSlots()
const layer = ref(0)
const selected = ref<string | null>(null)
const copyTarget = ref<number>()
const busy = ref(false)
const layerOperation = ref('')
const addPreview = shallowRef<AddLayerPlan>()
const addDialog = useTemplateRef<HTMLDialogElement>('addDialog')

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
  copyTarget.value = undefined
  if (addPreview.value) cancelAdd()
})
watch(layer, () => {
  selected.value = null
  copyTarget.value = undefined
}, { flush: 'sync' })
watch(addPreview, preview => {
  const dialog = addDialog.value
  if (!dialog) return
  if (preview && !dialog.open) dialog.showModal()
  else if (!preview && dialog.open) dialog.close()
}, { flush: 'post' })

onBeforeRouteLeave(async () => {
  if (busy.value && session.value) return false
  await trackball.value?.flushWrites()
})

function reportError(message: string, error: unknown) {
  notify.error(`${message}: ${error instanceof Error ? error.message : String(error)}`)
}

async function pick(code: number) {
  const id = selected.value
  const before = current.value
  if (pickerDisabled.value || !id || before === undefined || code === before) return

  busy.value = true
  try {
    await assignWithHistory(layer.value, id, before, code)
  } catch (error) {
    reportError('Could not write the keycode', error)
  } finally {
    busy.value = false
  }
}

function inspectTextSlots(board: NonNullable<typeof session.value>) {
  const matrix = board.info.matrix ?? definition.value?.matrix
  if (!matrix) throw new Error('The keyboard matrix size is unknown.')
  return readTextSlotUsage(board, matrix, layout.value, layerNames.value, () => session.value === board && status.value === 'connected')
}

async function textSlotReferenceCount(slot: number) {
  const board = session.value
  if (!board) throw new Error('No keyboard connected.')
  return (await inspectTextSlots(board)).get(slot)?.length ?? 0
}

async function submitText(text: string, mode: 'assign' | 'edit' | 'split', clearHistory = false) {
  const board = session.value
  const id = selected.value
  const before = current.value
  const targetLayer = layer.value
  if (pickerDisabled.value || !board?.textSlots || !id || before === undefined) throw new Error('Select a key or encoder to edit.')
  const previous = textSlotIndex(before)
  if (previous === undefined && mode !== 'assign') throw new Error('This key no longer has a text slot.')
  const sameTarget = () => session.value === board && status.value === 'connected' && layer.value === targetLayer && selected.value === id

  busy.value = true
  try {
    await loadTextSlots()
    const state = textSlots.value
    if (!state?.info || state.texts.size !== state.info.slotCount) throw new Error(state?.error || 'Could not read the text slots.')
    if (!sameTarget()) throw new Error('The selected key changed.')
    let pinned = pinnedTextSlots()
    let usage: TextSlotUsage | undefined
    let slot: number
    if (mode === 'edit' && previous !== undefined) {
      slot = previous
    } else {
      usage = await inspectTextSlots(board)
      if (!sameTarget()) throw new Error('The selected key changed.')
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
          if (!sameTarget() || textSlots.value !== state) throw new Error('The selected key changed.')
          await saveTextSlot(index, value)
        },
      })
    }
    if (mode === 'edit') return
    if (!sameTarget()) throw new Error('The selected key changed.')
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
    reportError('Could not rename layer', error)
  } finally {
    busy.value = false
  }
}

async function startAdd() {
  if (locked.value) return
  const board = session.value
  busy.value = true
  layerOperation.value = 'Checking the next layer…'
  try {
    const preview = await prepareAddLayer()
    if (session.value !== board) return
    if (preview.hasOldAssignments || preview.leds.length || preview.rgbUnavailable) addPreview.value = preview
    else await applyAdd(preview, false)
  } catch (error) {
    reportError('Could not add layer', error)
  } finally {
    layerOperation.value = ''
    if (!addPreview.value) busy.value = false
  }
}

async function applyAdd(preview: AddLayerPlan, keep: boolean) {
  const board = session.value
  addPreview.value = undefined
  layerOperation.value = 'Adding layer…'
  try {
    await addLayer(preview, keep)
    if (session.value === board) {
      layer.value = preview.index
      notify.success('Layer added. Keymap undo history was cleared.')
    }
  } catch (error) {
    reportError('Could not add layer', error)
  } finally {
    layerOperation.value = ''
    busy.value = false
  }
}

function cancelAdd() {
  addPreview.value = undefined
  busy.value = false
}

async function removeLayer(index: number) {
  const board = session.value
  if (locked.value || !board?.layerMeta) return
  busy.value = true
  layerOperation.value = 'Checking affected layers…'
  try {
    await trackball.value?.flushWrites()
    const plan = await prepareDeleteLayer(index)
    const following = layerNames.value.slice(index + 1).map((name, offset) => `${name} → ${index + offset}`)
    const move = following.length > 4
      ? `Move layers ${index + 1}–${plan.visibleCount} down one position.`
      : following.length ? `Move layers down: ${following.join(', ')}.` : ''
    const message = [
      move,
      `Clear the old layer ${plan.visibleCount} and hide it. References to the deleted layer become KC_NO; higher references move down.`,
      `Affected keymap references: ${plan.keyReferences} matrix, ${plan.encoderReferences} encoder.`,
      plan.combos.length ? `Combos: ${plan.combos.map(change => `#${change.index}${change.after.keys.length === 0 && change.before.keys.some(Boolean) ? ' (remove)' : ''}`).join(', ')}.` : '',
      plan.tapDances.length ? `Tap dances: ${plan.tapDances.map(change => `TD(${change.index})`).join(', ')}.` : '',
      plan.pointerModes.length ? `Pointing modes: ${plan.pointerModes.map(change => trackball.value?.modeNames[change.index] ?? `#${change.index}`).join(', ')}.` : '',
      plan.rgbUnavailable ? 'Per-key RGB overrides could not be read from this firmware and will stay at their existing layer numbers.'
        : plan.leds.length ? `Move and clear per-key RGB overrides (${plan.leds.length} LED records will change).` : '',
      plan.autoMouse ? `The firmware’s auto mouse layer stays at index ${plan.autoMouse.index}, which ${plan.autoMouse.name ? `will now be ${plan.autoMouse.name}` : 'will be hidden'}.` : '',
      'This clears keymap undo history.',
    ].filter(Boolean).join(' ')
    layerOperation.value = ''
    if (session.value !== board || !await confirm({
      title: `Delete layer ${index} · ${layerNames.value[index]}?`,
      message, confirmLabel: 'Delete layer', danger: true,
    }) || session.value !== board) return

    layerOperation.value = 'Moving and updating affected layers…'
    await deleteLayer(plan)
    if (session.value !== board) return
    layer.value = Math.min(layer.value > index ? layer.value - 1 : layer.value, plan.visibleCount - 1)
    selected.value = null
    copyTarget.value = undefined
    await trackball.value?.load()
    notify.success('Layer deleted. Keymap undo history was cleared.')
  } catch (error) {
    reportError('Could not delete layer', error)
  } finally {
    layerOperation.value = ''
    busy.value = false
  }
}

async function copyLayer() {
  const board = session.value
  const source = layer.value
  const target = copyTarget.value
  if (locked.value || !board || !data.value || target === undefined || target === source) return

  const destination = `${target} ${layerNames.value[target]}`
  busy.value = true
  try {
    const accepted = await confirm({
      title: `Copy layer to ${destination}?`,
      message: 'This overwrites all keys and encoder assignments on the destination layer.',
      confirmLabel: 'Copy layer',
      danger: true,
    })
    if (!accepted || session.value !== board || status.value !== 'connected') return

    await copyWithHistory(source, target)
    if (session.value !== board) return
    layer.value = target
    notify.success(`Copied to ${destination}.`)
  } catch (error) {
    reportError('Layer copy failed', error)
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
    reportError(direction === 'undo' ? 'Could not undo keymap edit' : 'Could not redo keymap edit', error)
  } finally {
    busy.value = false
  }
}

function deselect() {
  if (!locked.value) selected.value = null
}

function onShortcut(event: KeyboardEvent) {
  if (event.defaultPrevented || event.isComposing) return
  if (event.key === 'Escape' && selected.value && !locked.value && !document.querySelector('dialog[open], :popover-open')) {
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
  <section v-if="session && layout" class="space-y-2" aria-label="Keymap">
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
              trigger-class="btn btn-sm w-full bg-base-content/10 hover:bg-base-content/15"
            />
          </template>
        </KeymapKeyInfo>
      </template>
    </KeymapBoard>
    <div class="flex flex-wrap items-center justify-between gap-2 px-2">
      <p class="text-sm text-base-content/75" aria-live="polite">
        <span v-if="layerOperation">{{ layerOperation }}</span>
        <code v-else-if="currentCode" class="font-mono">{{ currentCode }}</code>
        <span v-else-if="pointerSelected">Pointing device settings</span>
        <template v-else>{{ session.info.encoders ? 'Select a key or encoder slot to edit.' : 'Select a key to edit.' }}</template>
      </p>
      <div class="flex flex-wrap items-center gap-2">
        <div class="join" role="group" aria-label="Edit history">
          <button
            type="button" class="btn btn-sm btn-square join-item" aria-label="Undo" title="Undo (Ctrl / ⌘ Z)"
            aria-keyshortcuts="Control+Z Meta+Z" :disabled="locked || !canUndo" @click="replay('undo')"
          >
            <Icon name="lucide:undo-2" aria-hidden="true" />
          </button>
          <button
            type="button" class="btn btn-sm btn-square join-item" aria-label="Redo" title="Redo (Ctrl / ⌘ Shift Z or Ctrl Y)"
            aria-keyshortcuts="Control+Shift+Z Meta+Shift+Z Control+Y" :disabled="locked || !canRedo" @click="replay('redo')"
          >
            <Icon name="lucide:redo-2" aria-hidden="true" />
          </button>
        </div>
        <form v-if="copyTargets.length" class="join" @submit.prevent="copyLayer">
          <select v-model="copyTarget" class="select select-sm join-item w-auto" aria-label="Copy to layer" :disabled="locked || !data">
            <option :value="undefined" disabled>Copy to…</option>
            <option v-for="{ name, index } in copyTargets" :key="index" :value="index">{{ index }} {{ name }}</option>
          </select>
          <button type="submit" class="btn btn-sm join-item" :disabled="locked || !data || copyTarget === undefined">
            <Icon name="lucide:copy" aria-hidden="true" />
            Copy layer
          </button>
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
          trigger-class="btn border-0 bg-base-content/10 px-3 font-medium shadow-none hover:bg-primary hover:text-primary-content"
        />
      </template>
    </KbPicker>
    <dialog ref="addDialog" class="modal" aria-labelledby="add-layer-title" @cancel.prevent="cancelAdd">
      <div v-if="addPreview" class="modal-box">
        <h2 id="add-layer-title" class="text-lg font-bold text-balance">
          {{ addPreview.hasOldAssignments ? `Layer ${addPreview.index} has old assignments` : `Add layer ${addPreview.index}?` }}
        </h2>
        <p v-if="addPreview.hasOldAssignments" class="mt-2 text-sm text-pretty">
          Keep its keys and encoder assignments or clear them to transparent before adding the layer.
        </p>
        <p v-if="addPreview.leds.length" class="mt-2 text-sm">Its per-key RGB overrides will be cleared.</p>
        <p v-else-if="addPreview.rgbUnavailable" class="mt-2 text-sm">This firmware’s per-key RGB overrides could not be read and will not be reset.</p>
        <p class="mt-2 text-sm">This clears keymap undo history.</p>
        <div class="modal-action flex-wrap">
          <button type="button" class="btn" autofocus @click="cancelAdd">Cancel</button>
          <button v-if="addPreview.hasOldAssignments" type="button" class="btn" @click="applyAdd(addPreview, true)">Keep assignments</button>
          <button type="button" class="btn" :class="addPreview.hasOldAssignments ? 'btn-error' : 'btn-primary'" @click="applyAdd(addPreview, false)">
            {{ addPreview.hasOldAssignments ? 'Clear and add' : 'Add layer' }}
          </button>
        </div>
      </div>
    </dialog>
  </section>
</template>
