<script setup lang="ts">
import KbKeyboard from '~/components/kb/KbKeyboard.vue'
import KbLayerList from '~/components/kb/KbLayerList.vue'
import { Alert, AlertDescription } from '~/components/ui/alert'
import { Skeleton } from '~/components/ui/skeleton'
import { unreachedLayers } from '~/lib/layerOps'

const props = defineProps<{
  busy?: boolean
  disabledSlots?: ReadonlySet<string>
  selected?: string | null
  pointerDpi?: number
  pointerEditor?: boolean
  acceptKeycodeDrop?: boolean
  highlights?: ReadonlyMap<string, 'selected'>
}>()
const emit = defineEmits<{
  select: [id: string]; blank: []; rename: [index: number, name: string]; add: []; delete: [index: number]
  assign: [id: string, code: number]
  rearrange: [from: string, to: string, copy: boolean]
}>()
const layer = defineModel<number>({ required: true })
const { session, layout, status } = useKeyboard()
const { layers, layerNames, layerMetadata, loadLayer, autoMouseLayer } = useKeymap()
const { notify } = useNotify()
const { t } = useI18n()
const { state: tapHold, load: loadTapHoldOverrides } = useTapHoldOverrides()
const hasLayerData = computed(() => layers.value.size > 0)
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

// After the shown layer, read the rest one at a time so the layer list can mark layers no key reaches.
watch([session, layout, status, () => layerNames.value.length, layerData], async ([current, board, connection, count, shown], _, onCleanup) => {
  let active = true
  onCleanup(() => { active = false })
  if (!current || !board || connection !== 'connected' || !shown) return
  for (let index = 0; index < Math.min(count, current.info.layerCount) && active; index++) {
    if (layers.value.has(index)) continue
    try {
      await loadLayer(index)
    } catch {
      return // The marks stay hidden; the shown layer reports its own read errors.
    }
  }
})

const unreached = computed(() => {
  const codes: number[][] = []
  for (let index = 0; index < layerNames.value.length; index++) {
    const data = layers.value.get(index)
    if (!data) return undefined
    codes.push([...data.keys.values(), ...[...data.encoders.values()].flatMap(({ ccw, cw }) => [ccw, cw])])
  }
  return unreachedLayers(codes, autoMouseLayer.value === undefined ? [] : [autoMouseLayer.value])
})

watch([tapHold, layout, hasLayerData], async ([state, board, ready], _, onCleanup) => {
  if (!state || !board || !ready) return
  let active = true
  onCleanup(() => { active = false })
  try {
    await loadTapHoldOverrides(board.keys, () => active)
  } catch {
    if (active) notify.error(t('keymap.tapHold.readError'))
  }
}, { immediate: true })
</script>

<template>
  <div v-if="layout && session" class="flex min-w-0 flex-col gap-2 rounded-xl border bg-card p-2 sm:p-3">
    <KbLayerList
      v-model="layer" :names="layerNames" :disabled="lock" :unreached="unreached"
      manage :name-max="layerMetadata?.nameMax" :stored-names="layerMetadata?.names"
      :local-only="localNames" :can-add="canAdd" :can-delete="canDelete"
      @rename="(index, name) => emit('rename', index, name)" @add="emit('add')" @delete="emit('delete', $event)"
    />
    <fieldset :disabled="lock" class="min-w-0">
      <KbKeyboard
        v-if="layerData" :layout="layout" :keycodes="layerData.keys" :encoder-codes="layerData.encoders"
        :pointer-editor="pointerEditor" :pointer-dpi="pointerDpi" :active-layer="layer"
        :layer-names="layerNames" :selected="selected" :disabled="disabledSlots" :highlights="highlights"
        :tap-hold-overrides="tapHold?.overrides"
        :accept-keycode-drop="acceptKeycodeDrop && !lock"
        @select="emit('select', $event)" @blank="emit('blank')" @assign="(id, code) => emit('assign', id, code)"
        @rearrange="(from, to, copy) => emit('rearrange', from, to, copy)"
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
