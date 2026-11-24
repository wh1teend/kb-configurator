<script setup lang="ts">
import { ArrowLeftIcon, FileUpIcon, Trash2Icon } from '@lucide/vue'
import { Alert, AlertDescription } from '~/components/ui/alert'
import { Button } from '~/components/ui/button'
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '~/components/ui/card'
import { Empty, EmptyDescription, EmptyHeader } from '~/components/ui/empty'
import { Field, FieldDescription, FieldGroup, FieldLabel } from '~/components/ui/field'
import { Spinner } from '~/components/ui/spinner'
import KbKeyboard from '~/components/kb/KbKeyboard.vue'
import { DefinitionError, definitionKey, parseCustomDefinition } from '~/lib/customDefinitions'
import { parseLayout, type KeyboardDefinition } from '~/lib/keyboards'

const { t } = useI18n()
const { session } = useKeyboard()
const { definitions, save, remove } = useCustomDefinitions()
const { confirm } = useConfirm()
const { notify } = useNotify()
const preview = shallowRef<ReturnType<typeof parseCustomDefinition>>()
const pendingSave = ref(false)
const selectedKey = ref<string>()
const fileName = ref('')
const fileInput = useTemplateRef<HTMLInputElement>('definition-file')
const fileFailure = shallowRef<{ kind: 'read' | 'save'; cause: unknown }>()
const fileError = computed(() => {
  const failure = fileFailure.value
  if (!failure) return ''
  const { kind, cause } = failure
  if (kind === 'read' && cause instanceof DefinitionError) return t(`design.errors.${cause.key}`, cause.params)
  return t(kind === 'read' ? 'design.errors.read' : 'design.errors.save', {
    detail: cause instanceof Error ? cause.message : String(cause),
  })
})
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
  fileFailure.value = undefined
  try {
    preview.value = parseCustomDefinition(await file.text())
    pendingSave.value = true
  } catch (cause) {
    fileFailure.value = { kind: 'read', cause }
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
    title: t('design.replaceTitle', { id }),
    message: t('design.replaceMessage', { name: candidate.definition.name }),
    confirmLabel: t('design.replace'),
    danger: true,
  })) return
  if (preview.value !== candidate) return
  try {
    save(candidate.definition)
    pendingSave.value = false
    fileFailure.value = undefined
    notify.success(t('design.saved'))
  } catch (cause) {
    fileFailure.value = { kind: 'save', cause }
  }
}

async function removeSaved(id: string, name: string) {
  if (!await confirm({ title: t('design.removeTitle', { name }), confirmLabel: t('design.remove'), danger: true })) return
  try {
    remove(id)
    if (previewId.value === id && !pendingSave.value) preview.value = undefined
    notify.success(t('design.removed'))
  } catch (cause) {
    notify.error(t('design.errors.remove', { detail: cause instanceof Error ? cause.message : String(cause) }))
  }
}
</script>

<template>
  <section class="mx-auto grid w-full min-w-0 max-w-5xl gap-6 py-4" aria-labelledby="design-title">
    <header class="flex flex-col items-start gap-2">
      <Button v-if="!session" as-child variant="link" size="sm" class="px-0">
        <NuxtLink to="/">
          <ArrowLeftIcon data-icon="inline-start" aria-hidden="true" />
          {{ t('design.back') }}
        </NuxtLink>
      </Button>
      <h1 id="design-title" class="text-2xl font-semibold text-balance">{{ t('shell.nav.design') }}</h1>
      <p class="max-w-prose text-sm text-pretty text-muted-foreground">{{ t('design.description') }}</p>
    </header>

    <Card
      class="border border-dashed border-border ring-0"
      @dragover.prevent
      @drop.prevent="loadFile($event.dataTransfer?.files[0])"
    >
      <CardContent>
        <FieldGroup>
          <Field class="gap-3" :data-invalid="!!fileError" :data-disabled="reading">
            <div class="flex flex-wrap items-center justify-between gap-3">
              <div class="flex min-w-0 flex-col gap-1">
                <FieldLabel for="choose-definition">{{ t('design.load') }}</FieldLabel>
                <FieldDescription id="definition-hint">{{ t('design.chooseHint') }}</FieldDescription>
              </div>
              <Button
                id="choose-definition"
                type="button"
                variant="outline"
                :disabled="reading"
                :aria-invalid="!!fileError"
                :aria-describedby="fileError ? 'definition-hint definition-error' : 'definition-hint'"
                @click="fileInput?.click()"
              >
                <FileUpIcon data-icon="inline-start" aria-hidden="true" />
                {{ t('design.chooseFile') }}
              </Button>
              <input ref="definition-file" hidden type="file" accept=".json,application/json" :disabled="reading" @change="chooseFile">
            </div>
            <p v-if="reading" class="flex items-center gap-2 text-sm wrap-anywhere" role="status">
              <Spinner aria-hidden="true" />
              {{ t('design.reading', { name: fileName }) }}
            </p>
            <Alert v-if="fileError" id="definition-error" variant="destructive">
              <AlertDescription class="wrap-anywhere">
                {{ fileName ? t('design.fileError', { name: fileName, error: fileError }) : fileError }}
              </AlertDescription>
            </Alert>
          </Field>
        </FieldGroup>
      </CardContent>
    </Card>

    <section v-if="preview" class="min-w-0" aria-labelledby="definition-preview">
      <Card>
        <CardHeader class="flex flex-wrap items-start justify-between gap-3">
          <div class="flex min-w-0 flex-col gap-1">
            <CardTitle><h2 id="definition-preview" class="wrap-anywhere">{{ preview.definition.name }}</h2></CardTitle>
            <CardDescription class="tabular-nums">
              {{ t('design.summary', {
                id: previewId,
                rows: preview.definition.matrix.rows,
                cols: preview.definition.matrix.cols,
                keys: t('design.keys', preview.layout.keys.length),
              }) }}
            </CardDescription>
          </div>
          <Button v-if="pendingSave" type="button" size="sm" @click="savePreview">{{ t('design.save') }}</Button>
        </CardHeader>
        <CardContent>
          <KbKeyboard :layout="preview.layout" :keycodes="keycodes" :selected="selectedKey" @select="selectedKey = $event" />
        </CardContent>
        <CardFooter class="justify-center">
          <p class="text-center text-sm text-muted-foreground tabular-nums" aria-live="polite">
            {{ selectedKey ? t('design.position', { position: selectedKey }) : t('design.selectKey') }}
          </p>
        </CardFooter>
      </Card>
    </section>

    <section class="grid min-w-0 gap-2" aria-labelledby="saved-definitions">
      <h2 id="saved-definitions" class="text-lg font-semibold">{{ t('design.savedDefinitions') }}</h2>
      <Card v-if="Object.keys(definitions).length" class="py-0">
        <ul class="divide-y divide-border">
          <li v-for="(definition, id) in definitions" :key="id" class="flex items-center justify-between gap-3 px-4 py-2">
            <Button type="button" variant="ghost" class="h-auto min-w-0 flex-col items-start gap-1 whitespace-normal text-left" @click="openSaved(definition)">
              <span class="font-semibold wrap-anywhere">{{ definition.name }}</span>
              <span class="text-xs text-muted-foreground tabular-nums">{{ id }}</span>
            </Button>
            <Button type="button" variant="ghost" size="icon-sm" :aria-label="t('design.removeLabel', { name: definition.name })" @click="removeSaved(id, definition.name)">
              <Trash2Icon aria-hidden="true" />
            </Button>
          </li>
        </ul>
      </Card>
      <Empty v-else class="border">
        <EmptyHeader>
          <EmptyDescription>{{ t('design.empty') }}</EmptyDescription>
        </EmptyHeader>
      </Empty>
    </section>
  </section>
</template>
