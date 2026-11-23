<script setup lang="ts">
import ActionEditor from '~/components/actions/ActionEditor.vue'
import KbPicker from '~/components/kb/KbPicker.vue'
import KeymapBoard from '~/components/keymap/KeymapBoard.vue'
import { decodeKeycode } from '~/lib/keycodes'
import type { ArgosTapDance, ArgosTapDanceActions } from '~/lib/protocol/argos'

type Action = keyof ArgosTapDanceActions
// The action order is part of the Argos wire protocol.
const actions = [
  { key: 'onTap', label: 'Single tap' },
  { key: 'onHold', label: 'Hold' },
  { key: 'onDoubleTap', label: 'Double tap' },
  { key: 'onTapHold', label: 'Tap + hold' },
] as const
const tapDanceBase = 0x5700
const onlyTap = (onTap: number): ArgosTapDance => ({ onTap, onHold: 0, onDoubleTap: 0, onTapHold: 0, tappingTerm: 0 })

const { session, layout, status } = useKeyboard()
const { layers, layerNames, loadLayer, setKey, invalidate } = useKeymap()
const { notify } = useNotify()
const { confirm } = useConfirm()
const layer = ref(0)
const selected = ref<string | null>(null)
const active = ref<Action>('onTap')
const draft = ref(onlyTap(0))
const term = ref<number | string>(0)
const saved = ref<ArgosTapDance | null>(null)
const reading = ref(false)
const busy = ref(false)
let selection = 0

function indexOf(code: number) {
  const index = code - tapDanceBase
  return index >= 0 && index < (session.value?.info.argos?.tapDanceCount ?? 0) ? index : undefined
}

const currentCode = computed(() => selected.value === null ? undefined : layers.value.get(layer.value)?.keys.get(selected.value))
const currentName = computed(() => currentCode.value === undefined ? '' : decodeKeycode(currentCode.value).text)
const editorDisabled = computed(() => busy.value || reading.value || !saved.value || status.value !== 'connected')
const invalidTerm = computed(() => typeof term.value !== 'number' || !Number.isInteger(term.value) || term.value < 0 || term.value > 65535)
const firstAction = computed(() => actions.findIndex(({ key }) => draft.value[key] !== 0))
const dirty = computed(() => {
  const baseline = saved.value
  return baseline !== null && (baseline.tappingTerm !== term.value || actions.some(({ key }) => draft.value[key] !== baseline[key]))
})
const canSave = computed(() => !editorDisabled.value && !invalidTerm.value && dirty.value && firstAction.value >= 0)
const canRemove = computed(() => currentCode.value !== undefined && indexOf(currentCode.value) !== undefined)

function useDance(dance: ArgosTapDance) {
  saved.value = dance
  draft.value = { ...dance }
  term.value = dance.tappingTerm
}

watch(session, () => { layer.value = 0 })
watch([session, layer], () => {
  selection++
  selected.value = null
  saved.value = null
  draft.value = onlyTap(0)
  term.value = 0
  active.value = 'onTap'
  reading.value = false
})
onScopeDispose(() => { selection++ })
onBeforeRouteLeave(() => !busy.value || !session.value)

async function selectKey(id: string) {
  const argos = session.value?.argos
  const code = layers.value.get(layer.value)?.keys.get(id)
  if (!argos || code === undefined || busy.value || status.value !== 'connected') return
  if (selected.value === id && (saved.value || reading.value)) return

  const version = ++selection
  selected.value = id
  active.value = 'onTap'
  saved.value = null
  const index = indexOf(code)
  reading.value = index !== undefined
  if (index === undefined) {
    useDance(onlyTap(code))
    return
  }

  draft.value = onlyTap(0)
  term.value = 0
  try {
    const dance = await argos.getTapDance(index)
    if (version === selection) useDance(dance)
  } catch (error) {
    if (version === selection) reportError('Could not read the tap dance; select the key to retry', error)
  } finally {
    if (version === selection) reading.value = false
  }
}

function reportError(message: string, error: unknown) {
  notify.error(`${message}: ${error instanceof Error ? error.message : String(error)}`)
}

function pick(code: number) {
  if (!editorDisabled.value) draft.value[active.value] = code
}

async function save() {
  const board = session.value
  const id = selected.value
  const layerIndex = layer.value
  const argos = board?.argos
  const action = actions[firstAction.value]
  if (!canSave.value || !argos || !id || !action || typeof term.value !== 'number') return

  const [row, col] = id.split(',').map(Number) as [number, number]
  const dance = { ...draft.value, tappingTerm: term.value }
  busy.value = true
  let written = false
  try {
    // Seed with a nonzero action so command 0x13 cannot demote the new key to its single tap.
    const { index, assignedKeycode } = await argos.setTapDanceKeycode(layerIndex, row, col, dance[action.key], firstAction.value)
    if (session.value !== board) return
    if (indexOf(assignedKeycode) !== index) throw new Error('The firmware did not assign a tap dance to the key')
    await argos.setTapDance(index, dance)
    written = true
  } catch (error) {
    reportError('Could not save the tap dance', error)
  } finally {
    if (session.value === board) {
      invalidate()
      try {
        if (status.value === 'connected') await loadLayer(layerIndex)
        if (session.value === board) {
          if (written) {
            useDance(dance)
            notify.success('Tap dance saved.')
          } else if (currentCode.value !== undefined) {
            // 0x13 may have updated the key even if the rest of the save failed.
            const index = indexOf(currentCode.value)
            if (index !== undefined) {
              const stored = await argos.getTapDance(index)
              if (session.value === board) saved.value = stored
            }
          }
        }
      } catch (error) {
        if (session.value === board) {
          saved.value = null
          reportError('Could not reload the key after saving', error)
        }
      }
    }
    busy.value = false
  }
}

async function remove() {
  const board = session.value
  const argos = board?.argos
  const code = currentCode.value
  const index = code === undefined ? undefined : indexOf(code)
  const id = selected.value
  const layerIndex = layer.value
  const onTap = saved.value?.onTap
  if (editorDisabled.value || !board || !argos || index === undefined || !id || onTap === undefined) return

  const [row, col] = id.split(',').map(Number) as [number, number]
  busy.value = true
  let restored = false
  try {
    const accepted = await confirm({
      title: 'Remove tap dance?',
      message: `This key will be restored to ${decodeKeycode(onTap).text}, its saved single-tap action.`,
      confirmLabel: 'Remove tap dance',
      danger: true,
    })
    if (!accepted || session.value !== board || status.value !== 'connected') return

    // A layer copy can share a slot. Do not clear its actions if another key still uses it.
    let shared = false
    for (let i = 0; i < board.info.layerCount && !shared; i++) {
      const { keys, encoders } = await loadLayer(i)
      if (session.value !== board) return
      for (const [key, value] of keys) {
        if (value === code && (i !== layerIndex || key !== id)) { shared = true; break }
      }
      for (const { ccw, cw } of encoders.values()) {
        if (ccw === code || cw === code) { shared = true; break }
      }
    }
    await setKey(layerIndex, row, col, onTap)
    restored = true
    if (session.value !== board) return
    useDance(onlyTap(onTap))
    active.value = 'onTap'
    if (!shared) await argos.setTapDance(index, onlyTap(0))
    notify.success('Tap dance removed.')
  } catch (error) {
    reportError(restored ? 'Key restored, but the unused slot could not be cleared' : 'Could not remove the tap dance', error)
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <section v-if="session && layout" class="space-y-2" aria-label="Key actions">
    <div v-if="!session.argos" class="alert alert-warning" role="status">
      <Icon name="lucide:triangle-alert" class="size-5" aria-hidden="true" />
      Key actions require Argos firmware.
    </div>
    <template v-else>
      <KeymapBoard v-model="layer" :selected="selected" :busy="busy" matrix-only @select="selectKey" />
      <div class="grid items-start gap-2 lg:grid-cols-[15rem_minmax(0,1fr)]">
        <ActionEditor
          v-model:active="active" v-model:term="term" :actions="actions" :codes="draft"
          :layer-names="layerNames" :disabled="editorDisabled" :can-save="canSave" :can-remove="canRemove"
          :invalid-term="invalidTerm" :key-name="currentName" :reading="reading" :needs-action="dirty && firstAction < 0"
          @clear="draft[$event] = 0" @save="save" @remove="remove"
        />
        <KbPicker
          :layer-count="layerNames.length" :layer-names="layerNames" :current="draft[active]"
          :disabled="editorDisabled" @pick="pick"
        />
      </div>
    </template>
  </section>
</template>
