<script setup lang="ts">
import KbPicker from '~/components/kb/KbPicker.vue'
import KeymapBoard from '~/components/keymap/KeymapBoard.vue'
import { decodeKeycode } from '~/lib/keycodes'

const { session, definition, layout, status } = useKeyboard()
const { layers, layerNames, loadLayer, setKey, setEncoder, invalidate } = useKeymap()
const { notify } = useNotify()
const { confirm } = useConfirm()
const layer = ref(0)
const selected = ref<string | null>(null)
const copyTarget = ref<number>()
const busy = ref(false)

const data = computed(() => layers.value.get(layer.value))
const locked = computed(() => busy.value || status.value !== 'connected')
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
})
onBeforeRouteLeave(() => !busy.value || !session.value)

async function pick(code: number) {
  const id = selected.value
  if (pickerDisabled.value || !id || code === current.value) return

  busy.value = true
  try {
    const encoder = /^enc:(\d+):(ccw|cw)$/.exec(id)
    if (encoder) await setEncoder(layer.value, Number(encoder[1]), encoder[2] === 'cw', code)
    else {
      const [row, col] = id.split(',').map(Number) as [number, number]
      await setKey(layer.value, row, col, code)
    }
  } catch (error) {
    notify.error(`Could not write the keycode: ${error instanceof Error ? error.message : String(error)}`)
  } finally {
    busy.value = false
  }
}

async function copyLayer() {
  const board = session.value
  const source = layer.value
  const target = copyTarget.value
  const sourceData = data.value
  const matrix = board?.info.matrix ?? definition.value?.matrix
  if (locked.value || !board || !matrix || !sourceData || target === undefined || target === source) return

  const destination = `${target} ${layerNames.value[target]}`
  busy.value = true
  let started = false
  let copied = false
  try {
    const accepted = await confirm({
      title: `Copy layer to ${destination}?`,
      message: 'This overwrites all keys and encoder assignments on the destination layer.',
      confirmLabel: 'Copy layer',
      danger: true,
    })
    if (!accepted || session.value !== board || status.value !== 'connected') return

    // Copy the whole matrix, including positions the layout does not render.
    const { rows, cols } = matrix
    const keys = await board.via.getLayer(source, rows, cols)
    if (session.value !== board) return
    started = true
    await board.via.setLayer(target, rows, cols, keys)
    for (const [index, { ccw, cw }] of sourceData.encoders) {
      if (session.value !== board) return
      await setEncoder(target, index, false, ccw)
      if (session.value !== board) return
      await setEncoder(target, index, true, cw)
    }
    copied = true
    notify.success(`Copied to ${destination}.`)
  } catch (error) {
    const message = started ? 'Layer copy failed; the destination may be partially overwritten' : 'Could not read the source layer'
    notify.error(`${message}: ${error instanceof Error ? error.message : String(error)}`)
  } finally {
    if (started && session.value === board) {
      invalidate()
      if (copied) layer.value = target
      else if (status.value === 'connected') {
        try { await loadLayer(source) } catch (error) {
          notify.error(`Could not reload the keymap: ${error instanceof Error ? error.message : String(error)}`)
        }
      }
    }
    busy.value = false
  }
}
</script>

<template>
  <section v-if="session && layout" class="space-y-2" aria-label="Keymap">
    <KeymapBoard v-model="layer" :selected="selected" :busy="busy" @select="selected = $event" />
    <div class="flex flex-wrap items-center justify-between gap-2 px-2">
      <p class="text-sm text-base-content/75" aria-live="polite">
        <code v-if="currentCode" class="font-mono">{{ currentCode }}</code>
        <template v-else>{{ session.info.encoders ? 'Select a key or encoder slot to edit.' : 'Select a key to edit.' }}</template>
      </p>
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
    <KbPicker
      :layer-count="layerNames.length" :layer-names="layerNames" :current="current"
      :disabled="pickerDisabled" @pick="pick"
    />
  </section>
</template>
