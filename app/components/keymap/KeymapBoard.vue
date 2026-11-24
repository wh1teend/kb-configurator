<script setup lang="ts">
import KbKeyboard from '~/components/kb/KbKeyboard.vue'
import KbLayerList from '~/components/kb/KbLayerList.vue'
import { Alert, AlertDescription } from '~/components/ui/alert'
import { Skeleton } from '~/components/ui/skeleton'

const props = defineProps<{
  busy?: boolean; disabledSlots?: ReadonlySet<string>; selected?: string | null; pointerDpi?: number; manageLayers?: boolean
}>()
const emit = defineEmits<{ select: [id: string]; blank: []; rename: [index: number, name: string]; add: []; delete: [index: number] }>()
const layer = defineModel<number>({ required: true })
const { session, layout, status } = useKeyboard()
const { layers, layerNames, layerMetadata, loadLayer } = useKeymap()
const { notify } = useNotify()
const { t } = useI18n()
const layerData = computed(() => layers.value.get(layer.value))
const readError = ref('')
const lock = computed(() => props.busy || status.value !== 'connected')
const localNames = computed(() => !!session.value && !session.value.layerMeta)
const canAdd = computed(() => !localNames.value && !!layerMetadata.value && layerMetadata.value.visibleCount < layerMetadata.value.maxLayers)
const canDelete = computed(() => !localNames.value && layerNames.value.length > 1)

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
    notify.error(t('keymap.errorDetail', { message: t('keymap.readError'), reason: readError.value }))
  }
}, { immediate: true })
</script>

<template>
  <div v-if="layout && session" class="flex items-start gap-2 rounded-xl border bg-card p-2 sm:gap-4 sm:p-4">
    <KbLayerList
      v-model="layer" :names="layerNames" :disabled="lock" class="shrink-0"
      :manage="manageLayers" :name-max="layerMetadata?.nameMax" :stored-names="layerMetadata?.names"
      :local-only="localNames" :can-add="canAdd" :can-delete="canDelete"
      @rename="(index, name) => emit('rename', index, name)" @add="emit('add')" @delete="emit('delete', $event)"
    />
    <fieldset :disabled="lock" class="min-w-0 flex-1">
      <KbKeyboard
        v-if="layerData" :layout="layout" :keycodes="layerData.keys" :encoder-codes="layerData.encoders"
        :pointer-editor="manageLayers" :pointer-dpi="pointerDpi"
        :layer-names="layerNames" :selected="selected" :disabled="disabledSlots"
        @select="emit('select', $event)" @blank="emit('blank')"
      >
        <template v-if="$slots.inspector" #inspector><slot name="inspector" /></template>
      </KbKeyboard>
      <Alert v-else-if="readError" variant="destructive" role="alert">
        <AlertDescription>{{ t('keymap.errorDetail', { message: t('keymap.readError'), reason: readError }) }}</AlertDescription>
      </Alert>
      <div v-else-if="status === 'connected'" role="status">
        <span class="sr-only">{{ t('keymap.reading') }}</span>
        <Skeleton class="h-48 w-full" />
      </div>
    </fieldset>
  </div>
</template>
