<script setup lang="ts">
import KbKeyboard, { type TrackballSlot } from '~/components/kb/KbKeyboard.vue'
import KbLayerList from '~/components/kb/KbLayerList.vue'

const props = defineProps<{ busy?: boolean; matrixOnly?: boolean; selected?: string | null; trackballSlots?: readonly TrackballSlot[] }>()
const emit = defineEmits<{ select: [id: string] }>()
const layer = defineModel<number>({ required: true })
const { session, layout, status } = useKeyboard()
const { layers, layerNames, loadLayer } = useKeymap()
const { notify } = useNotify()
const layerData = computed(() => layers.value.get(layer.value))
const readError = ref('')
const lock = computed(() => props.busy || status.value !== 'connected')

const disabledSlots = computed(() => {
  if (!props.matrixOnly && session.value?.info.encoders) return undefined
  const slots = new Set<string>()
  for (const key of layout.value?.keys ?? []) {
    if (key.encoder === undefined) continue
    slots.add(`enc:${key.encoder}:ccw`)
    slots.add(`enc:${key.encoder}:cw`)
  }
  return slots
})

watch([session, layout, layer, status], async ([current, board, index, connection], _, onCleanup) => {
  let active = true
  onCleanup(() => { active = false })
  readError.value = ''
  if (!current || !board || connection !== 'connected' || index >= current.info.layerCount) return
  try {
    await loadLayer(index)
  } catch (error) {
    if (!active) return
    readError.value = error instanceof Error ? error.message : String(error)
    notify.error(`Could not read the keymap: ${readError.value}`)
  }
}, { immediate: true })
</script>

<template>
  <div v-if="layout && session" class="flex items-start gap-2 bg-base-200/50 p-2 sm:gap-4 sm:p-4">
    <KbLayerList v-model="layer" :names="layerNames" :disabled="lock" class="shrink-0" />
    <fieldset :disabled="lock" class="min-w-0 flex-1">
      <KbKeyboard
        v-if="layerData" :layout="layout" :keycodes="layerData.keys" :encoder-codes="layerData.encoders"
        :trackball-slots="trackballSlots"
        :layer-names="layerNames" :selected="selected" :disabled="disabledSlots" @select="emit('select', $event)"
      />
      <p v-else-if="readError" class="mt-2 text-sm text-error" role="alert">{{ readError }}</p>
      <p v-else-if="status === 'connected'" class="mt-2 text-sm text-base-content/75" role="status">Reading keymap…</p>
    </fieldset>
  </div>
</template>
