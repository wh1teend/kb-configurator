<script setup lang="ts">
import AppThemeSelect from '~/components/app/AppThemeSelect.vue'
import KbKeyboard from '~/components/kb/KbKeyboard.vue'
import KbLayerList from '~/components/kb/KbLayerList.vue'
import KbPicker from '~/components/kb/KbPicker.vue'
import { decodeKeycode } from '~/lib/keycodes'

definePageMeta({ layout: false })
const { connectDemo, definition, demo, layout, session } = useKeyboard()
const layer = ref(0)
const selected = ref<string | null>(null)
const keycodes = shallowRef(new Map<string, number>())
const encoders = shallowRef(new Map<number, { ccw: number; cw: number }>())
const busy = ref(false)
const failure = ref('')

const layerNames = computed(() => {
  const info = session.value?.info
  const names = info?.productId === 0x1834
    ? ['Base', 'Lower', 'Raise', 'Pointer']
    : ['Base', 'Function', 'Navigation', 'Media', 'Pointer', 'Numeral', 'Symbols']
  return Array.from({ length: info?.layerCount ?? 0 }, (_, i) => names[i] ?? '')
})
const current = computed(() => {
  const id = selected.value
  if (!id) return undefined
  const slot = /^enc:(\d+):(ccw|cw)$/.exec(id)
  return slot ? encoders.value.get(Number(slot[1]))?.[slot[2] as 'ccw' | 'cw'] : keycodes.value.get(id)
})

async function load() {
  const s = session.value
  const board = layout.value
  const matrix = s?.info.matrix ?? definition.value?.matrix
  if (!s || !board || !matrix || !demo.value) return
  const activeLayer = layer.value
  const { rows, cols } = matrix
  const codes = await s.via.getLayer(activeLayer, rows, cols)
  const newKeys = new Map<string, number>()
  const newEncoders = new Map<number, { ccw: number; cw: number }>()
  for (const key of board.keys) {
    newKeys.set(`${key.row},${key.col}`, codes[key.row * cols + key.col]!)
    if (key.encoder !== undefined) newEncoders.set(key.encoder, {
      ccw: await s.via.getEncoder(activeLayer, key.encoder, false),
      cw: await s.via.getEncoder(activeLayer, key.encoder, true),
    })
  }
  keycodes.value = newKeys
  encoders.value = newEncoders
}

async function run(action: () => Promise<void>) {
  if (busy.value) return
  busy.value = true
  failure.value = ''
  try { await action() } catch (error) { failure.value = error instanceof Error ? error.message : String(error) }
  finally { busy.value = false }
}

function start(productId: 0x1834 | 0x1832) {
  return run(async () => {
    layer.value = 0
    selected.value = null
    await connectDemo(productId)
    await load()
  })
}

function selectLayer(index: number) {
  return run(async () => {
    layer.value = index
    await load()
  })
}

function pick(code: number) {
  const s = session.value
  const id = selected.value
  if (!id || !s || !demo.value) return
  return run(async () => {
    const slot = /^enc:(\d+):(ccw|cw)$/.exec(id)
    if (slot) await s.via.setEncoder(layer.value, Number(slot[1]), slot[2] === 'cw', code)
    else {
      const [row, col] = id.split(',').map(Number)
      await s.via.setKeycode(layer.value, row!, col!, code)
    }
    await load()
  })
}
</script>

<template>
  <main class="mx-auto min-h-dvh max-w-[112rem] space-y-4 bg-base-100 px-4 pb-6 pt-3">
    <header class="flex flex-wrap items-center gap-2">
      <button type="button" class="btn btn-sm" :disabled="busy" @click="start(0x1834)">Demo Mini</button>
      <button type="button" class="btn btn-sm" :disabled="busy" @click="start(0x1832)">Demo Nano</button>
      <p v-if="failure" role="alert" class="text-sm text-error">{{ failure }}</p>
      <AppThemeSelect class="ml-auto" />
    </header>
    <template v-if="layout && demo">
      <div class="flex items-start gap-4">
        <KbLayerList :model-value="layer" :names="layerNames" :disabled="busy" @update:model-value="selectLayer" />
        <div class="min-w-0 flex-1">
          <KbKeyboard
            :layout="layout" :keycodes="keycodes" :encoder-codes="encoders" :layer-names="layerNames"
            :selected="selected" @select="selected = $event"
          />
        </div>
      </div>
      <p class="text-sm" aria-live="polite">
        {{ current === undefined ? 'Select a key or encoder slot.' : `${selected}: ${decodeKeycode(current).text}` }}
      </p>
      <KbPicker :layer-count="layerNames.length" :layer-names="layerNames" :current="current" :disabled="busy || !selected" @pick="pick" />
    </template>
  </main>
</template>
