<script setup lang="ts">
import KbPicker from '~/components/kb/KbPicker.vue'
import KeymapBoard from '~/components/keymap/KeymapBoard.vue'
import SettingsRange from '~/components/settings/SettingsRange.vue'
import { decodeKeycode } from '~/lib/keycodes'
import type { PointerModeInfo } from '~/lib/protocol/pointer'

const { session, layout, status } = useKeyboard()
const { layers, layerNames, assignWithHistory, copyWithHistory, replayEdit, canUndo, canRedo } = useKeymap()
const { notify } = useNotify()
const { confirm } = useConfirm()
const layer = ref(0)
const selected = ref<string | null>(null)
const copyTarget = ref<number>()
const busy = ref(false)

const data = computed(() => layers.value.get(layer.value))
const locked = computed(() => busy.value || status.value !== 'connected')
const { changeDpi, flushWrites, pending } = useSettingWrites(locked)

const pointerSettings = [
  { id: 'pointer:dpi', mode: 0, label: 'Default DPI', icon: 'lucide:mouse-pointer-2' },
  { id: 'pointer:precision', mode: 1, label: 'Precision DPI', icon: 'lucide:crosshair' },
  { id: 'pointer:scroll', mode: 2, label: 'Dragscroll DPI', icon: 'lucide:scroll' },
] as const
const modes = ref<PointerModeInfo[]>([])
const trackballSlots = computed(() => pointerSettings.flatMap(setting => {
  const mode = modes.value[setting.mode]
  return mode ? [{ ...setting, value: mode.dpi }] : []
}))
const pointerEditor = computed(() => {
  const setting = pointerSettings.find(option => option.id === selected.value)
  const mode = setting && modes.value[setting.mode]
  return setting && mode ? { setting, mode } : undefined
})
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
const copyTargets = computed(() => layerNames.value.flatMap((name, index) => index === layer.value ? [] : [{ name, index }]))

watch(session, () => {
  layer.value = 0
  selected.value = null
  copyTarget.value = undefined
})
watch(layer, () => {
  selected.value = null
  copyTarget.value = undefined
}, { flush: 'sync' })

watch([session, status], async ([board, connection], _, onCleanup) => {
  const pointer = board?.pointer
  if (!pointer || connection !== 'connected') {
    modes.value = []
    return
  }
  let active = true
  onCleanup(() => { active = false })
  modes.value = []
  try {
    const settings: PointerModeInfo[] = []
    for (const { mode } of pointerSettings) {
      settings[mode] = await pointer.getModeInfo(mode)
      if (!active) return
    }
    modes.value = settings
  } catch (error) {
    if (active) reportError('Could not read trackball settings', error)
  }
}, { immediate: true })

onBeforeRouteLeave(async () => {
  if (busy.value && session.value) return false
  await flushWrites()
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

function onShortcut(event: KeyboardEvent) {
  if (event.defaultPrevented || event.isComposing || event.altKey || !(event.ctrlKey || event.metaKey)) return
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
    <KeymapBoard v-model="layer" :selected="selected" :busy="busy" :trackball-slots="trackballSlots" @select="selected = $event" />
    <div class="flex flex-wrap items-center justify-between gap-2 px-2">
      <p class="text-sm text-base-content/75" aria-live="polite">
        <code v-if="currentCode" class="font-mono">{{ currentCode }}</code>
        <span v-else-if="pointerEditor">{{ pointerEditor.setting.label }}</span>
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
    <section v-if="pointerEditor" class="rounded-box bg-base-200 p-4 sm:p-6" aria-label="Trackball editor">
      <div class="mx-auto max-w-2xl space-y-3 text-sm">
        <div class="grid items-center gap-x-6 gap-y-4 sm:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
          <SettingsRange
            :label="pointerEditor.setting.label" :value="pointerEditor.mode.dpi" :min="pointerEditor.mode.minDpi"
            :max="pointerEditor.mode.maxDpi" :step="pointerEditor.mode.dpiStep"
            :disabled="locked || !pointerEditor.mode.dpiStep || pending.has(`${pointerEditor.setting.mode}:dpi`)"
            @change="value => pointerEditor && changeDpi(pointerEditor.setting.mode, pointerEditor.mode, value)"
          />
        </div>
        <div class="text-right">
          <NuxtLink to="/settings#trackball-heading" class="link link-hover text-base-content/75">All trackball settings</NuxtLink>
        </div>
      </div>
    </section>
    <KbPicker v-else
      :layer-count="layerNames.length" :layer-names="layerNames" :current="current"
      :disabled="pickerDisabled" @pick="pick"
    />
  </section>
</template>
