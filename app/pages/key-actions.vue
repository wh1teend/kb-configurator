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
const { layers, layerNames, loadLayer, setKey, setEncoder, invalidate } = useKeymap()
const { notify } = useNotify()
const { confirm } = useConfirm()
const route = useRoute()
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

const layerData = computed(() => layers.value.get(layer.value))

function encoderSlot(id: string) {
  const match = /^enc:(\d+):(ccw|cw)$/.exec(id)
  if (match) return { index: Number(match[1]), direction: match[2] as 'ccw' | 'cw' }
}

function codeAt(id: string) {
  const encoder = encoderSlot(id)
  return encoder
    ? layerData.value?.encoders.get(encoder.index)?.[encoder.direction]
    : layerData.value?.keys.get(id)
}

const disabledSlots = computed(() => {
  const disabled = new Set<string>()
  for (const [index, codes] of layerData.value?.encoders ?? []) {
    if (indexOf(codes.ccw) === undefined) disabled.add(`enc:${index}:ccw`)
    if (indexOf(codes.cw) === undefined) disabled.add(`enc:${index}:cw`)
  }
  return disabled
})
const currentCode = computed(() => selected.value === null ? undefined : codeAt(selected.value))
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
}, { flush: 'sync' })
onScopeDispose(() => { selection++ })
onBeforeRouteLeave(() => !busy.value || !session.value)

watch([() => route.query, session, status], async ([query, board, connection], _, onCleanup) => {
  if (!board?.argos || connection !== 'connected'
    || typeof query.layer !== 'string' || !/^\d+$/.test(query.layer)
    || typeof query.key !== 'string' || typeof query.dance !== 'string' || !/^\d+$/.test(query.dance)) return
  const index = Number(query.layer)
  const dance = Number(query.dance)
  if (index >= board.info.layerCount || dance >= (board.info.argos?.tapDanceCount ?? 0)) return
  let active = true
  onCleanup(() => { active = false })
  layer.value = index
  const version = selection
  try {
    await loadLayer(index)
    if (!active || selection !== version) return
    const code = codeAt(query.key)
    if (code !== undefined && indexOf(code) === dance) await selectKey(query.key)
  } catch (error) {
    if (active && selection === version) reportError('Could not open the tap dance', error)
  }
}, { immediate: true })

async function selectKey(id: string) {
  const argos = session.value?.argos
  const code = codeAt(id)
  if (!argos || code === undefined || busy.value || status.value !== 'connected') return
  if (selected.value === id && (saved.value || reading.value)) return
  if (disabledSlots.value.has(id)) return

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

  const existing = currentCode.value === undefined ? undefined : indexOf(currentCode.value)
  const encoder = encoderSlot(id)
  if (encoder && existing === undefined) return
  const dance = { ...draft.value, tappingTerm: term.value }
  busy.value = true
  let written = false
  try {
    let index = existing
    if (!encoder) {
      // The allocator addresses matrix keys only. Encoder dances are already assigned.
      const [row, col] = id.split(',').map(Number) as [number, number]
      const assignment = await argos.setTapDanceKeycode(layerIndex, row, col, dance[action.key], firstAction.value)
      if (session.value !== board) return
      index = assignment.index
      if (indexOf(assignment.assignedKeycode) !== index) throw new Error('The firmware did not assign a tap dance to the key')
    }
    if (index === undefined) return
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

  const encoder = encoderSlot(id)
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
      for (const [index, { ccw, cw }] of encoders) {
        const sameEncoder = i === layerIndex && index === encoder?.index
        if ((ccw === code && !(sameEncoder && encoder?.direction === 'ccw'))
          || (cw === code && !(sameEncoder && encoder?.direction === 'cw'))) { shared = true; break }
      }
    }
    if (encoder) await setEncoder(layerIndex, encoder.index, encoder.direction === 'cw', onTap)
    else {
      const [row, col] = id.split(',').map(Number) as [number, number]
      await setKey(layerIndex, row, col, onTap)
    }
    restored = true
    if (session.value !== board) return
    if (encoder) {
      selected.value = null
      saved.value = null
    } else {
      useDance(onlyTap(onTap))
      active.value = 'onTap'
    }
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
      <KeymapBoard v-model="layer" :selected="selected" :busy="busy" :disabled-slots="disabledSlots" @select="selectKey" />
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
