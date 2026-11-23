<script setup lang="ts">
import KbKeyboard from '~/components/kb/KbKeyboard.vue'
import { definitionKey, parseCustomDefinition } from '~/lib/customDefinitions'
import { parseLayout, type KeyboardDefinition } from '~/lib/keyboards'

const { session } = useKeyboard()
const { definitions, save, remove } = useCustomDefinitions()
const { confirm } = useConfirm()
const { notify } = useNotify()
const preview = shallowRef<ReturnType<typeof parseCustomDefinition>>()
const pendingSave = ref(false)
const selectedKey = ref<string>()
const fileName = ref('')
const fileError = ref('')
const reading = ref(false)
const keycodes = new Map<string, number>()
const previewId = computed(() => preview.value && definitionKey(Number(preview.value.definition.vendorId), Number(preview.value.definition.productId)))

async function loadFile(file?: File) {
  if (!file || reading.value) return
  reading.value = true
  preview.value = undefined
  pendingSave.value = false
  selectedKey.value = undefined
  fileName.value = file.name
  fileError.value = ''
  try {
    preview.value = parseCustomDefinition(await file.text())
    pendingSave.value = true
  } catch (cause) {
    fileError.value = cause instanceof Error ? cause.message : String(cause)
  } finally {
    reading.value = false
  }
}

function chooseFile(event: Event) {
  const input = event.target as HTMLInputElement
  void loadFile(input.files?.[0])
  input.value = ''
}

function openSaved(definition: KeyboardDefinition) {
  preview.value = { definition, layout: parseLayout(definition) }
  pendingSave.value = false
  selectedKey.value = undefined
}

async function savePreview() {
  const candidate = preview.value
  const id = previewId.value
  if (!candidate || !id || !pendingSave.value) return
  if (definitions.value[id] && !await confirm({
    title: `Replace the definition for ${id}?`,
    message: `“${candidate.definition.name}” will be used the next time this keyboard connects.`,
    confirmLabel: 'Replace definition',
    danger: true,
  })) return
  if (preview.value !== candidate) return
  try {
    save(candidate.definition)
    pendingSave.value = false
    notify.success('Definition saved. It will be used the next time this keyboard connects.')
  } catch (cause) {
    fileError.value = `Could not save the definition: ${cause instanceof Error ? cause.message : String(cause)}`
  }
}

async function removeSaved(id: string, name: string) {
  if (!await confirm({ title: `Remove “${name}”?`, confirmLabel: 'Remove definition', danger: true })) return
  try {
    remove(id)
    if (previewId.value === id && !pendingSave.value) preview.value = undefined
    notify.success('Definition removed.')
  } catch (cause) {
    notify.error(`Could not remove the definition: ${cause instanceof Error ? cause.message : String(cause)}`)
  }
}
</script>

<template>
  <section class="mx-auto grid w-full max-w-5xl gap-6 py-4" aria-labelledby="design-title">
    <header>
      <NuxtLink v-if="!session" to="/" class="link link-hover mb-3 inline-flex items-center gap-2 text-sm">
        <Icon name="lucide:arrow-left" class="size-4" aria-hidden="true" />
        Back to Connect
      </NuxtLink>
      <h1 id="design-title" class="text-2xl font-bold text-balance">Design</h1>
      <p class="mt-1 max-w-prose text-pretty text-base-content/75">
        Load and preview a VIA v3 keyboard definition. Saved definitions stay in this browser and take priority over built-in layouts on the next connection.
      </p>
    </header>

    <div
      class="flex flex-wrap items-center justify-between gap-3 rounded-box border border-dashed border-base-content/30 bg-base-200 p-4 sm:p-6"
      @dragover.prevent
      @drop.prevent="loadFile($event.dataTransfer?.files[0])"
    >
      <div>
        <label for="via-definition-file" class="font-semibold">Load a VIA v3 definition</label>
        <p class="mt-1 text-sm text-base-content/75">Choose a JSON file or drop it here.</p>
      </div>
      <input
        id="via-definition-file"
        type="file"
        accept=".json,application/json"
        class="file-input file-input-sm max-w-full"
        :disabled="reading"
        :aria-describedby="fileError ? 'definition-error' : undefined"
        @change="chooseFile"
      >
      <p v-if="reading" class="basis-full text-sm" role="status">Reading {{ fileName }}…</p>
      <p v-if="fileError" id="definition-error" role="alert" class="alert alert-error alert-soft basis-full wrap-anywhere">
        {{ fileName ? `${fileName}: ` : '' }}{{ fileError }}
      </p>
    </div>

    <section v-if="preview" class="min-w-0 space-y-4 rounded-box bg-base-200 p-4 sm:p-6" aria-labelledby="definition-preview">
      <div class="flex flex-wrap items-start justify-between gap-3">
        <div class="min-w-0">
          <h2 id="definition-preview" class="text-lg font-semibold text-balance">{{ preview.definition.name }}</h2>
          <p class="mt-1 text-sm text-base-content/75 tabular-nums">
            {{ previewId }} · {{ preview.definition.matrix.rows }} × {{ preview.definition.matrix.cols }} matrix · {{ preview.layout.keys.length }} keys
          </p>
        </div>
        <button v-if="pendingSave" type="button" class="btn btn-primary btn-sm" @click="savePreview">Save definition</button>
      </div>
      <KbKeyboard :layout="preview.layout" :keycodes="keycodes" :selected="selectedKey" @select="selectedKey = $event" />
      <p class="text-center text-sm text-base-content/75 tabular-nums" aria-live="polite">
        {{ selectedKey ? `Position: ${selectedKey}` : 'Select a key to see its matrix position.' }}
      </p>
    </section>

    <section class="space-y-2" aria-labelledby="saved-definitions">
      <h2 id="saved-definitions" class="text-lg font-semibold">Saved definitions</h2>
      <ul v-if="Object.keys(definitions).length" class="divide-y divide-base-content/10 rounded-box border border-base-content/10 bg-base-200">
        <li v-for="(definition, id) in definitions" :key="id" class="flex items-center justify-between gap-3 px-4 py-2">
          <button type="button" class="link link-hover min-w-0 py-1 text-left" @click="openSaved(definition)">
            <span class="block font-semibold wrap-anywhere">{{ definition.name }}</span>
            <span class="block text-xs text-base-content/75 tabular-nums">{{ id }}</span>
          </button>
          <button type="button" class="btn btn-ghost btn-sm btn-square" :aria-label="`Remove ${definition.name}`" @click="removeSaved(id, definition.name)">
            <Icon name="lucide:trash-2" class="size-4" aria-hidden="true" />
          </button>
        </li>
      </ul>
      <p v-else class="text-sm text-base-content/75">No custom definitions saved yet.</p>
    </section>
  </section>
</template>
