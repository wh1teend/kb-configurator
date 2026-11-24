<script setup lang="ts">
const props = defineProps<{
  names: readonly string[]
  disabled?: boolean
  manage?: boolean
  nameMax?: number
  localOnly?: boolean
  canAdd?: boolean
  canDelete?: boolean
}>()
const emit = defineEmits<{ rename: [index: number, name: string]; add: []; delete: [index: number] }>()
const layer = defineModel<number>({ required: true })
const editing = ref<number>()
const draft = ref('')
const nameInput = useTemplateRef<HTMLInputElement[]>('nameInput')
const encoder = new TextEncoder()
const byteCount = computed(() => encoder.encode(draft.value).length)
const counterId = useId()
const firmwareRequired = 'Needs firmware with the layer_meta module'
const removeTitle = computed(() => props.localOnly ? firmwareRequired : layer.value === 0 ? 'Layer 0 cannot be deleted' : 'Delete selected layer')
const scrollable = computed(() => props.names.length > 8)
const list = useTemplateRef<HTMLDivElement>('list')

watch([layer, () => props.names.length, editing], () => {
  const panel = list.value
  const row = panel?.querySelector(`[data-layer-index="${layer.value}"]`)
  if (!scrollable.value || !panel || !row) return
  const item = row.getBoundingClientRect()
  const bounds = panel.getBoundingClientRect()
  if (item.top < bounds.top) panel.scrollTop += item.top - bounds.top
  else if (item.bottom > bounds.bottom) panel.scrollTop += item.bottom - bounds.bottom
}, { flush: 'post' })

async function startRename(index: number) {
  if (!props.manage || props.disabled || props.nameMax === undefined) return
  layer.value = index
  draft.value = props.names[index] ?? ''
  editing.value = index
  await nextTick()
  nameInput.value?.[0]?.select()
  nameInput.value?.[0]?.focus()
}

function finishRename(index: number) {
  if (props.nameMax === undefined || byteCount.value > props.nameMax) return
  editing.value = undefined
  if (draft.value !== props.names[index]) emit('rename', index, draft.value)
}

watch(layer, index => { if (index !== editing.value) editing.value = undefined })
</script>

<template>
  <div class="w-max max-w-full text-center" role="group" aria-label="Layers">
    <h2 class="mb-2 text-sm font-semibold text-base-content/75">Layers</h2>
    <div
      ref="list" class="rounded-box bg-base-content/10"
      :class="scrollable ? 'flex max-h-72 w-32 max-w-full flex-col overflow-y-auto overscroll-y-contain [scrollbar-gutter:stable]' : 'join join-vertical'"
    >
      <template v-for="(name, index) in names" :key="index">
        <form v-if="manage && editing === index" :data-layer-index="index" class="join-item flex flex-col gap-1 border-0 p-1" @submit.prevent="finishRename(index)">
          <input
            ref="nameInput" v-model="draft" type="text" class="input input-xs w-full"
            :aria-label="`Rename layer ${index}`" :aria-describedby="counterId"
            :aria-invalid="byteCount > (nameMax ?? 0)" :disabled="disabled"
            @keydown.esc.stop.prevent="editing = undefined"
          >
          <span :id="counterId" class="text-xs tabular-nums" :class="{ 'text-error': byteCount > (nameMax ?? 0) }">
            {{ byteCount }}/{{ nameMax }} bytes
          </span>
        </form>
        <button
          v-else type="button" class="btn min-h-9 text-sm tabular-nums"
          :class="[layer === index ? 'btn-primary' : 'btn-ghost', scrollable ? 'btn-sm shrink-0 justify-start gap-1 rounded-none px-2 text-left' : 'join-item justify-center']"
          :data-layer-index="index" :title="scrollable ? name : undefined" :aria-pressed="layer === index" :disabled="disabled"
          @click="layer = index" @dblclick="startRename(index)"
        >
          <template v-if="scrollable">
            <span class="w-5 shrink-0 text-right">{{ index }}</span>
            <span class="min-w-0 truncate">{{ name || `Layer ${index}` }}</span>
          </template>
          <template v-else>{{ index }} {{ name || `Layer ${index}` }}</template>
        </button>
      </template>
    </div>
    <div v-if="manage" class="mt-2 flex items-center justify-center gap-1">
      <button
        type="button" class="btn btn-ghost btn-square btn-xs" aria-label="Rename selected layer" title="Rename selected layer"
        :disabled="disabled || nameMax === undefined" @click="startRename(layer)"
      >
        <Icon name="lucide:pencil" class="size-4" aria-hidden="true" />
      </button>
      <span :title="removeTitle">
        <button
          type="button" class="btn btn-ghost btn-square btn-xs" aria-label="Delete selected layer"
          :disabled="disabled || !canDelete || layer === 0" @click="emit('delete', layer)"
        >
          <Icon name="lucide:trash-2" class="size-4" aria-hidden="true" />
        </button>
      </span>
      <span v-if="localOnly || canAdd" :title="localOnly ? firmwareRequired : undefined">
        <button
          type="button" class="btn btn-ghost btn-xs" :disabled="disabled || !canAdd" @click="emit('add')"
        >
          <Icon name="lucide:plus" class="size-4" aria-hidden="true" /> Add layer
        </button>
      </span>
    </div>
    <p v-if="manage && localOnly" class="mt-1 max-w-36 text-xs text-base-content/75">Names are stored in this browser.</p>
  </div>
</template>
