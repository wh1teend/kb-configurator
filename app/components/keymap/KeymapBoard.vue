<script setup lang="ts">
import KbKeyboard from '~/components/kb/KbKeyboard.vue'
import KbLayerList from '~/components/kb/KbLayerList.vue'
import { layoutEncoderIndices } from '~/lib/keyboards'

const props = defineProps<{
  busy?: boolean; matrixOnly?: boolean; selected?: string | null; pointerDpi?: number; manageLayers?: boolean
}>()
const emit = defineEmits<{ select: [id: string]; rename: [index: number, name: string]; add: []; delete: [index: number] }>()
const layer = defineModel<number>({ required: true })
const { session, layout, status } = useKeyboard()
const { layers, layerNames, layerMetadata, loadLayer } = useKeymap()
const { notify } = useNotify()
const layerData = computed(() => layers.value.get(layer.value))
const readError = ref('')
const lock = computed(() => props.busy || status.value !== 'connected')
const localNames = computed(() => !!session.value && !session.value.layerMeta)
const canAdd = computed(() => !localNames.value && !!layerMetadata.value && layerMetadata.value.visibleCount < layerMetadata.value.maxLayers)
const canDelete = computed(() => !localNames.value && layerNames.value.length > 1)

const disabledSlots = computed(() => {
  if (!props.matrixOnly && session.value?.info.encoders) return undefined
  const slots = new Set<string>()
  for (const index of layoutEncoderIndices(layout.value)) {
    slots.add(`enc:${index}:ccw`)
    slots.add(`enc:${index}:cw`)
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
    <KbLayerList
      v-model="layer" :names="layerNames" :disabled="lock" class="shrink-0"
      :manage="manageLayers" :name-max="layerMetadata?.nameMax" :local-only="localNames" :can-add="canAdd" :can-delete="canDelete"
      @rename="(index, name) => emit('rename', index, name)" @add="emit('add')" @delete="emit('delete', $event)"
    />
    <fieldset :disabled="lock" class="min-w-0 flex-1">
      <KbKeyboard
        v-if="layerData" :layout="layout" :keycodes="layerData.keys" :encoder-codes="layerData.encoders"
        :pointer-editor="manageLayers" :pointer-dpi="pointerDpi"
        :layer-names="layerNames" :selected="selected" :disabled="disabledSlots" @select="emit('select', $event)"
      />
      <p v-else-if="readError" class="mt-2 text-sm text-error" role="alert">{{ readError }}</p>
      <p v-else-if="status === 'connected'" class="mt-2 text-sm text-base-content/75" role="status">Reading keymap…</p>
    </fieldset>
  </div>
</template>
