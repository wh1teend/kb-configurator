<script setup lang="ts">
import { CombineIcon, CopyIcon, KeyboardIcon, ListVideoIcon, TimerIcon, TypeIcon, Redo2Icon, Undo2Icon } from '@lucide/vue'
import { TabsIndicator } from 'reka-ui'
import type { LocationQueryRaw } from 'vue-router'
import TapDancePanel from '~/components/actions/TapDancePanel.vue'
import CombosPanel from '~/components/combos/CombosPanel.vue'
import MacrosPanel from '~/components/macros/MacrosPanel.vue'
import { rememberPickedKeycode } from '~/components/kb/pickedKeycodes'
import KbPicker from '~/components/kb/KbPicker.vue'
import KeymapBoard from '~/components/keymap/KeymapBoard.vue'
import KeymapEncoderPanel from '~/components/keymap/KeymapEncoderPanel.vue'
import KeymapKeyInfo from '~/components/keymap/KeymapKeyInfo.vue'
import KeymapTextEditor from '~/components/keymap/KeymapTextEditor.vue'
import KeymapTextPanel from '~/components/keymap/KeymapTextPanel.vue'
import SettingsTrackball from '~/components/settings/SettingsTrackball.vue'
import { Button } from '~/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '~/components/ui/dialog'
import { Field, FieldGroup, FieldLabel } from '~/components/ui/field'
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from '~/components/ui/select'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '~/components/ui/tabs'
import type { WorkbenchCommand } from '~/composables/useCommands'
import { nextLayoutKey } from '~/lib/keyboards'
import { decodeKeycode, withTapKey } from '~/lib/keycodes'
import type { AddLayerPlan } from '~/lib/layerOps'
import { textSlotIndex } from '~/lib/legends'
import { createOwnedQueue } from '~/lib/ownedQueue'
import { TEXT_SLOT_KEYCODE_BASE } from '~/lib/protocol/textSlots'
import { allocateTextSlot, readTextSlotUsage, TextSlotsFull, writeTextSlotWithReclaim, type TextSlotUsage } from '~/lib/textSlotAllocation'

definePageMeta({ alias: ['/combos', '/macros', '/key-actions'] })

const tabIcons = {
  keys: KeyboardIcon, combos: CombineIcon, macros: ListVideoIcon, tapdance: TimerIcon, text: TypeIcon,
} as const
type WorkspaceTab = keyof typeof tabIcons
const tabs = Object.keys(tabIcons) as WorkspaceTab[]
const isWorkspaceTab = (value: unknown): value is WorkspaceTab => tabs.some(tab => tab === value)
const route = useRoute()
const router = useRouter()
const tab = computed(() => isWorkspaceTab(route.query.tab) ? route.query.tab : 'keys')
const visited = reactive(new Set<WorkspaceTab>())
const tabViewport = useTemplateRef<HTMLDivElement>('tabViewport')
watch(tab, value => visited.add(value), { immediate: true })
watch([tab, tabViewport], () => {
  const viewport = tabViewport.value
  const trigger = viewport?.querySelector('[role="tab"][aria-selected="true"]')
  if (!viewport || !trigger) return
  const bounds = viewport.getBoundingClientRect()
  const item = trigger.getBoundingClientRect()
  if (item.left < bounds.left) viewport.scrollLeft += item.left - bounds.left
  else if (item.right > bounds.right) viewport.scrollLeft += item.right - bounds.right
}, { flush: 'post' })

const { session, layout, status, definition } = useKeyboard()
const {
  layers, layerNames, assignWithHistory, assignKeysWithHistory, copyWithHistory, swapKeys, replayEdit, canUndo, canRedo,
  pinnedTextSlots, clearEditHistory,
  renameLayer, prepareAddLayer, prepareDeleteLayer, addLayer, deleteLayer, layerMetadata, loadLayer,
} = useKeymap()
const { notify } = useNotify()
const { confirm } = useConfirm()
const { t } = useI18n()
const { cache: textSlots, load: loadTextSlots, save: saveTextSlot } = useTextSlots()
const layer = ref(0)
const selected = ref<string | null>(null)
const copyTarget = ref<number | null>(null)
const busy = ref(false)
// Single-key writes run one after another without locking the board, so fast picks are not dropped.
// Each belongs to the session it was picked on: after a reconnect, writes still queued are dropped.
const keyWrites = ref(0)
const queueKeyWrite = createOwnedQueue(() => session.value)
// Keycode taken with Ctrl/⌘ C from the selected key; Ctrl/⌘ V writes it to the selected key.
const copiedCode = ref<number>()
const layerOperation = ref<'checkingNext' | 'adding' | 'checkingAffected' | 'moving' | ''>('')
const addPreview = shallowRef<AddLayerPlan>()
const textRevision = ref(0)
const comboRevision = ref(0)
const combosPanel = useTemplateRef<InstanceType<typeof CombosPanel>>('combos')
const macrosPanel = useTemplateRef<InstanceType<typeof MacrosPanel>>('macros')
const tapDancePanel = useTemplateRef<InstanceType<typeof TapDancePanel>>('tapDance')
const copyTargetId = useId()
const addCancel = useTemplateRef<InstanceType<typeof Button>>('addCancel')
let addTrigger: Element | null = null

const data = computed(() => layers.value.get(layer.value))
const panelBusy = computed(() => combosPanel.value?.busy || macrosPanel.value?.busy || tapDancePanel.value?.busy)
// Key picks only wait for whole-page operations; everything else also waits for queued key writes.
const keyLocked = computed(() => busy.value || !!panelBusy.value || status.value !== 'connected')
const locked = computed(() => keyLocked.value || keyWrites.value > 0)
const canAddLayer = computed(() => !!session.value?.layerMeta && !!layerMetadata.value
  && layerMetadata.value.visibleCount < layerMetadata.value.maxLayers)
const trackball = useTemplateRef<InstanceType<typeof SettingsTrackball>>('trackball')
const pointerSelected = computed(() => selected.value === 'pointer:general')
function codeAt(id: string, layerIndex: number) {
  const layerData = layers.value.get(layerIndex)
  const encoder = /^enc:(\d+):(ccw|cw)$/.exec(id)
  if (!encoder) return layerData?.keys.get(id)
  const codes = layerData?.encoders.get(Number(encoder[1]))
  return encoder[2] === 'cw' ? codes?.cw : codes?.ccw
}

const current = computed(() => selected.value ? codeAt(selected.value, layer.value) : undefined)
// Encoder behind the selection: one of its rotation slots, or the knob's push key.
const selectedEncoder = computed(() => {
  const id = selected.value
  const slot = id && /^enc:(\d+):(ccw|cw)$/.exec(id)
  const index = slot ? Number(slot[1]) : layout.value?.keys.find(key => `${key.row},${key.col}` === id)?.encoder
  const codes = index === undefined ? undefined : data.value?.encoders.get(index)
  return codes && index !== undefined ? { index, direction: slot ? slot[2] as 'ccw' | 'cw' : undefined, ...codes } : undefined
})
// With an encoder selected its panel replaces the key picker; the picker stays one click away.
const encoderPicker = ref(false)

async function editEncoderRotation(index: number, direction: 'ccw' | 'cw') {
  selected.value = `enc:${index}:${direction}`
  encoderPicker.value = true
  await nextTick()
  // The picker opens below the panel, usually below the fold. Instant: the freshly mounted picker
  // keeps laying out for a few frames and cuts a smooth scroll short.
  requestAnimationFrame(() => document.querySelector('[data-key-picker]')?.scrollIntoView({ block: 'start' }))
}
const boardSelection = computed(() => tab.value === 'tapdance' ? tapDancePanel.value?.selected
  : tab.value === 'combos' ? null : selected.value)
const boardDisabledSlots = computed(() => {
  if (tab.value === 'tapdance') return tapDancePanel.value?.disabledSlots
  if (tab.value !== 'combos') return
  const blocked = new Set<string>()
  for (const [id, code] of data.value?.keys ?? []) {
    if (!code || combosPanel.value?.triggerDisabled !== false) blocked.add(id)
  }
  for (const index of data.value?.encoders.keys() ?? []) {
    blocked.add(`enc:${index}:ccw`)
    blocked.add(`enc:${index}:cw`)
  }
  return blocked
})
const currentCode = computed(() => current.value === undefined ? '' : decodeKeycode(current.value).text)
const pickerDisabled = computed(() => keyLocked.value || current.value === undefined)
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
  if ((busy.value || panelBusy.value) && session.value) return false
  await trackball.value?.flushWrites()
})
onBeforeRouteUpdate(async (to, from) => {
  if ((busy.value || panelBusy.value) && to.fullPath !== from.fullPath) return false
  if (to.query.tab !== from.query.tab) await trackball.value?.flushWrites()
})

function selectTab(value: unknown) {
  if (!isWorkspaceTab(value) || value === tab.value || busy.value || panelBusy.value) return
  const query: LocationQueryRaw = { ...route.query, tab: value === 'keys' ? undefined : value }
  delete query.layer
  delete query.key
  delete query.dance
  return router.push({ query })
}

function selectKey(id: string) {
  if (keyLocked.value) return
  if (tab.value === 'tapdance') void tapDancePanel.value?.selectKey(id)
  else if (tab.value === 'combos') {
    if (data.value?.keys.has(id)) combosPanel.value?.toggleTrigger(id)
  } else selected.value = id
}

function reportError(message: string, error: unknown) {
  notify.error(t('keymap.errorDetail', { message, reason: error instanceof Error ? error.message : String(error) }))
}

async function pick(code: number, picked = code) {
  const id = selected.value
  if (!id) return
  const owner = session.value
  const advance = tab.value === 'keys'
  // Move on to the next key before the write lands, so a row can be filled as fast as you click.
  const next = advance && layout.value ? nextLayoutKey(layout.value, id) : undefined
  if (next) selected.value = next
  const written = await assignKey(id, code, advance ? picked : undefined)
  if (!written && next && selected.value === next && session.value === owner) selected.value = id
}

function dropKeycode(id: string, code: number) {
  if (keyLocked.value || (tab.value !== 'keys' && tab.value !== 'text') || codeAt(id, layer.value) === undefined) return
  selected.value = id
  return assignKey(id, withTapKey(codeAt(id, layer.value), code), code)
}

async function dropBoardKey(from: string, to: string, copy: boolean) {
  if (locked.value || tab.value !== 'keys' || from === to) return
  const index = layer.value
  const fromCode = codeAt(from, index)
  const toCode = codeAt(to, index)
  if (fromCode === undefined || toCode === undefined) return
  selected.value = to
  if (fromCode === toCode) return

  busy.value = true
  try {
    if (await swapKeys(index, from, to, copy) && textSlotIndex(fromCode) !== textSlotIndex(toCode)) textRevision.value++
  } catch (error) {
    reportError(t(copy ? 'keymap.keyCopyError' : 'keymap.keySwapError'), error)
  } finally {
    busy.value = false
  }
}

/** Writes both rotation directions of a preset on the current layer, undone as one step. */
function applyEncoderMode(index: number, ccw: number, cw: number) {
  return writeKeys([{ id: `enc:${index}:ccw`, code: ccw }, { id: `enc:${index}:cw`, code: cw }])
}

/**
 * False when nothing could be written (locked, unknown key, or a write error). `remember` goes to
 * the picker's recent list: the user's choice, not the code merged with a hold.
 */
function assignKey(id: string, code: number, remember?: number) {
  return writeKeys([{ id, code }], remember)
}

/**
 * Queues the writes as one task (and one undo step) on the layer and keyboard current at the call, so
 * switching layers or reconnecting while earlier writes are pending cannot send the rest elsewhere.
 */
async function writeKeys(writes: { id: string; code: number }[], remember?: number) {
  const index = layer.value
  const owner = session.value
  if (keyLocked.value || writes.some(({ id }) => codeAt(id, index) === undefined)) return false
  keyWrites.value++
  try {
    return await queueKeyWrite(async () => {
      // Read the old codes only now, after earlier queued writes, so undo history stays exact.
      const edits = writes.map(({ id, code }) => ({ id, before: codeAt(id, index), after: code }))
      if (edits.some(edit => edit.before === undefined)) return false
      const changed = edits.filter(edit => edit.before !== edit.after) as { id: string; before: number; after: number }[]
      // Re-checked before each write: a reconnect can land while the previous one was on the wire.
      const current = () => session.value === owner && status.value === 'connected'
      if (!current()) return false
      try {
        if (changed.length && !await assignKeysWithHistory(index, changed, current)) return false
      } catch (error) {
        reportError(t('keymap.writeError'), error)
        return false
      } finally {
        if (changed.some(edit => textSlotIndex(edit.before) !== textSlotIndex(edit.after))) textRevision.value++
      }
      if (remember !== undefined) rememberPickedKeycode(remember)
      return true
    })
  } finally {
    keyWrites.value--
  }
}

function inspectTextSlots(board: NonNullable<typeof session.value>, shouldContinue?: () => boolean) {
  const matrix = board.info.matrix ?? definition.value?.matrix
  if (!matrix) throw new Error(t('keymap.unknownMatrix'))
  return readTextSlotUsage(board, matrix, layout.value, layerNames.value, () =>
    session.value === board && status.value === 'connected' && (shouldContinue?.() ?? true))
}

function inspectCurrentTextSlots(shouldContinue?: () => boolean) {
  const board = session.value
  if (!board) throw new Error(t('keymap.noKeyboard'))
  return inspectTextSlots(board, shouldContinue)
}

async function textSlotReferenceCount(slot: number) {
  return (await inspectCurrentTextSlots()).get(slot)?.length ?? 0
}

type TextMode = 'assign' | 'edit' | 'split'
function submitText(text: string, mode: TextMode, clearHistory = false) {
  const id = selected.value
  if (!id) throw new Error(t('keymap.selectTextTarget'))
  return saveTextAssignment(layer.value, id, text, mode, clearHistory)
}

function editListedText(targetLayer: number, id: string, slot: number, text: string, mode: TextMode, clearHistory = false) {
  return saveTextAssignment(targetLayer, id, text, mode, clearHistory, slot)
}

async function saveTextAssignment(targetLayer: number, id: string, text: string, mode: TextMode, clearHistory: boolean, listedSlot?: number) {
  const board = session.value
  if (locked.value || !board?.textSlots) throw new Error(t('keymap.selectTextTarget'))
  const sameTarget = () => session.value === board && status.value === 'connected'
    && (listedSlot !== undefined ? tab.value === 'text' : layer.value === targetLayer && selected.value === id)
  busy.value = true
  try {
    if (listedSlot !== undefined) await loadLayer(targetLayer)
    const before = codeAt(id, targetLayer)
    if (before === undefined) throw new Error(t('keymap.selectTextTarget'))
    if (!sameTarget() || (listedSlot !== undefined && textSlotIndex(before) !== listedSlot)) {
      throw new Error(t('keymap.textTargetChanged'))
    }
    const previous = textSlotIndex(before)
    if (previous === undefined && mode !== 'assign') throw new Error(t('keymap.textSlotMissing'))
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
    if (code !== before) {
      await assignWithHistory(targetLayer, id, before, code)
      textRevision.value++
    }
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
  if (locked.value || !canAddLayer.value) return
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
      message, confirmLabel: t('keymap.deleteLayer'), danger: true, skipKey: 'keymap.deleteLayer',
    }) || session.value !== board) return

    layerOperation.value = 'moving'
    await deleteLayer(plan)
    if (session.value !== board) return
    comboRevision.value++
    tapDancePanel.value?.resetSelection()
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
      skipKey: 'keymap.copyLayer',
    })
    if (!accepted || session.value !== board || status.value !== 'connected') return

    await copyWithHistory(source, target)
    if (session.value !== board) return
    layer.value = target
    textRevision.value++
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
    textRevision.value++
    selected.value = restored.id
    if (tab.value === 'tapdance') tapDancePanel.value?.resetSelection()
  } catch (error) {
    reportError(t(direction === 'undo' ? 'keymap.undoError' : 'keymap.redoError'), error)
  } finally {
    busy.value = false
  }
}

function deselect() {
  if (!keyLocked.value && tab.value !== 'combos' && tab.value !== 'tapdance') selected.value = null
}

function onShortcut(event: KeyboardEvent) {
  if (event.defaultPrevented || event.isComposing) return
  if (event.key === 'Escape' && tab.value === 'keys' && selected.value && !keyLocked.value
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
  if ((key === 'c' || key === 'v') && !event.shiftKey && tab.value === 'keys' && selected.value && !keyLocked.value) {
    // Leave copying selected page text alone.
    if (key === 'c' && window.getSelection()?.toString()) return
    event.preventDefault()
    if (event.repeat) return
    if (key === 'c') {
      const code = codeAt(selected.value, layer.value)
      if (code === undefined) return
      copiedCode.value = code
      notify.info(t('keymap.keyCopied'))
    } else if (copiedCode.value !== undefined) {
      void pick(copiedCode.value)
    }
    return
  }
  if (key !== 'z' && !(key === 'y' && event.ctrlKey && !event.shiftKey)) return
  event.preventDefault()
  if (!event.repeat) void replay(key === 'y' || event.shiftKey ? 'redo' : 'undo')
}

useCommands().register((): WorkbenchCommand[] => {
  if (!session.value || !layout.value) return []
  return [
    ...layerNames.value.map((name, index): WorkbenchCommand => ({
      id: `keymap.layer.${index}`, group: 'layers', label: t('keymap.jumpLayer', { index, name }),
      disabled: locked.value, run: () => { if (!locked.value) layer.value = index },
    })),
    { id: 'keymap.addLayer', group: 'layers', label: t('keymap.addLayer'), disabled: locked.value || !canAddLayer.value, run: startAdd },
    { id: 'keymap.undo', group: 'actions', label: t('keymap.undo'), shortcut: 'Ctrl/⌘ Z', disabled: locked.value || !canUndo.value, run: () => replay('undo') },
    { id: 'keymap.redo', group: 'actions', label: t('keymap.redo'), shortcut: 'Ctrl/⌘ Shift Z', disabled: locked.value || !canRedo.value, run: () => replay('redo') },
  ]
})

onMounted(() => window.addEventListener('keydown', onShortcut))
onBeforeUnmount(() => window.removeEventListener('keydown', onShortcut))
</script>

<template>
  <section v-if="session && layout" class="flex min-w-0 flex-col gap-3" :aria-label="t('keymap.title')">
    <h1 class="text-xl font-semibold">{{ t('keymap.title') }}</h1>
    <KeymapBoard
      v-model="layer" :selected="boardSelection" :busy="keyLocked" :pointer-dpi="trackball?.normalDpi"
      :pointer-editor="tab === 'keys'" :accept-keycode-drop="(tab === 'keys' || tab === 'text') && !!data"
      :highlights="tab === 'combos' ? combosPanel?.triggerHighlights : undefined" :disabled-slots="boardDisabledSlots"
      @select="selectKey" @assign="dropKeycode" @rearrange="dropBoardKey"
      @blank="deselect" @rename="rename" @add="startAdd" @delete="removeLayer"
    >
      <template #inspector>
        <KeymapKeyInfo v-if="tab === 'keys' && selected && current !== undefined" :code="current" :slot="selected" :layer="layer" :disabled="pickerDisabled" @pick="pick">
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
        <template v-else-if="tab === 'keys' || tab === 'macros'">
          <code v-if="currentCode" class="wrap-anywhere font-mono">{{ currentCode }}</code>
          <span v-else-if="tab === 'keys' && pointerSelected">{{ t('keymap.pointerSettings') }}</span>
          <template v-else>{{ t(session.info.encoders ? 'keymap.selectKeyOrEncoder' : 'keymap.selectKey') }}</template>
        </template>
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
    <Tabs :model-value="tab" activation-mode="manual" class="min-w-0 gap-3" @update:model-value="selectTab">
      <div ref="tabViewport" class="min-w-0 overflow-x-auto border-b">
        <TabsList variant="line" class="relative h-10 min-w-max justify-start gap-1 px-1" :aria-label="t('keymap.workspaceTabs')">
          <TabsTrigger
            v-for="item in tabs" :key="item" :value="item"
            class="h-full flex-none gap-2 px-2.5 after:hidden sm:px-3.5" :disabled="busy || !!panelBusy"
          >
            <component :is="tabIcons[item]" aria-hidden="true" />{{ t(`keymap.tabs.${item}`) }}
          </TabsTrigger>
          <TabsIndicator
            aria-hidden="true"
            class="workbench-tab-indicator pointer-events-none absolute bottom-0 left-0 h-0.5 w-(--reka-tabs-indicator-size) translate-x-(--reka-tabs-indicator-position) rounded-full bg-primary"
          />
        </TabsList>
      </div>
      <TabsContent value="keys" force-mount v-show="tab === 'keys'">
        <SettingsTrackball
          v-if="session.pointer" v-show="pointerSelected" ref="trackball"
          :blocked="locked"
        />
        <div v-if="tab === 'keys' && selectedEncoder" class="flex flex-col gap-3" :class="{ 'mb-3': encoderPicker }">
          <!-- Keyed by layer and encoder: a Custom choice belongs to that pair, not to the next one shown. -->
          <KeymapEncoderPanel
            :key="`${layer}:${selectedEncoder.index}`"
            :ccw="selectedEncoder.ccw" :cw="selectedEncoder.cw" :direction="selectedEncoder.direction"
            :layer-names="layerNames" :disabled="pickerDisabled"
            @apply="(ccw, cw) => applyEncoderMode(selectedEncoder!.index, ccw, cw)"
            @select="direction => editEncoderRotation(selectedEncoder!.index, direction)"
          />
          <Button type="button" variant="outline" class="self-start" :aria-expanded="encoderPicker" @click="encoderPicker = !encoderPicker">
            {{ t(encoderPicker ? 'keymap.encoderModes.hidePicker' : selectedEncoder.direction ? 'keymap.encoderModes.showRotationPicker' : 'keymap.encoderModes.showPressPicker') }}
          </Button>
        </div>
        <KbPicker
          data-key-picker
          v-if="tab === 'keys' && !pointerSelected && (!selectedEncoder || encoderPicker)" register-commands :allow-keycode-drag="!keyLocked && !!data"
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
      </TabsContent>
      <TabsContent value="combos" force-mount v-show="tab === 'combos'">
        <fieldset :disabled="busy" class="min-w-0">
          <CombosPanel v-if="visited.has('combos')" ref="combos" :keycodes="data?.keys" :active-tab="tab === 'combos'"
            :revision="comboRevision" @changed="textRevision++" />
        </fieldset>
      </TabsContent>
      <TabsContent value="macros" force-mount v-show="tab === 'macros'">
        <fieldset :disabled="busy" class="min-w-0">
          <MacrosPanel v-if="visited.has('macros')" ref="macros" :can-assign="!pickerDisabled" :active-tab="tab === 'macros'" @assign="pick" />
        </fieldset>
      </TabsContent>
      <TabsContent value="tapdance" force-mount v-show="tab === 'tapdance'">
        <TapDancePanel v-if="visited.has('tapdance')" ref="tapDance" v-model="layer" :active-tab="tab === 'tapdance'"
          :blocked="busy" @changed="textRevision++" />
      </TabsContent>
      <TabsContent value="text" force-mount v-show="tab === 'text'">
        <KeymapTextPanel v-if="visited.has('text')" :active-tab="tab === 'text'" :can-assign="!pickerDisabled" :disabled="locked" :layer-names="layerNames" :revision="textRevision"
          :inspect="inspectCurrentTextSlots" :submit="editListedText" @assign="pick" />
      </TabsContent>
    </Tabs>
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
