<script setup lang="ts">
import SettingsRange from '~/components/settings/SettingsRange.vue'
import SettingsTrackball from '~/components/settings/SettingsTrackball.vue'
import { exportConfig, importConfig } from '~/lib/backup'
import type { ArgosClient } from '~/lib/protocol/argos'
import { invalidateStoredMacros } from '~/lib/storedMacros'

const { session, status, definition, layout, definitionSource, modelName, hardwareKey } = useKeyboard()
const { invalidate, invalidateLayerMeta } = useKeymap()
const { invalidate: invalidateTextSlots } = useTextSlots()
const { notify } = useNotify()
const { confirm } = useConfirm()
const trackball = useTemplateRef('trackball')
const termFields = [
  { key: 'combo', label: 'Combo term', max: 200, write: (a: ArgosClient, value: number) => a.setGlobalComboTerm(value) },
  { key: 'tapping', label: 'Tapping term', max: 250, write: (a: ArgosClient, value: number) => a.setGlobalTappingTerm(value) },
  { key: 'flow', label: 'Flow tap term', max: 500, write: (a: ArgosClient, value: number) => a.setFlowTapTerm(value) },
  { key: 'quick', label: 'Quick tap term', max: 200, write: (a: ArgosClient, value: number) => a.setQuickTapTerm(value) },
] as const
type Term = typeof termFields[number]['key']
const terms = ref<Record<Term, number> | null>(null)
const termMax = ref<Record<Term, number> | null>(null)
const termError = ref('')
const backupTask = ref<'export' | 'import' | null>(null)
const progress = ref<{ completed: number; total: number; section: string } | null>(null)
const blocked = computed(() => status.value !== 'connected' || backupTask.value !== null)
const { change, flushWrites, pending } = useSettingWrites(blocked)
let revision = 0

function errorText(error: unknown) {
  return error instanceof Error ? error.message : String(error)
}

async function loadTerms() {
  const argos = session.value?.argos
  const request = ++revision
  terms.value = null
  termMax.value = null
  termError.value = ''
  if (!argos) return
  try {
    const { tappingTerm, comboTerm } = await argos.getKbInfo()
    const values = { tapping: tappingTerm, combo: comboTerm, flow: await argos.getFlowTapTerm(), quick: await argos.getQuickTapTerm() }
    if (revision !== request) return
    terms.value = values
    termMax.value = {
      combo: Math.max(termFields[0].max, values.combo),
      tapping: Math.max(termFields[1].max, values.tapping),
      flow: Math.max(termFields[2].max, values.flow),
      quick: Math.max(termFields[3].max, values.quick),
    }
  } catch (error) {
    if (revision === request) {
      termError.value = errorText(error)
      notify.error(`Could not read terms: ${termError.value}`)
    }
  }
}

watch(session, loadTerms, { immediate: true })

async function flushSettings() {
  await Promise.all([flushWrites(), trackball.value?.flushWrites()])
}

function changeTerm(field: typeof termFields[number], value: number) {
  const argos = session.value?.argos
  const values = terms.value
  if (argos && values) change(field.key, values, field.key, value, () => field.write(argos, value), true)
}

onBeforeRouteLeave(async () => {
  if (backupTask.value && status.value === 'connected') return false
  await flushSettings()
})
onBeforeUnmount(() => {
  revision++
  void flushWrites()
})

async function download() {
  const current = session.value
  const activeLayout = layout.value
  const source = definitionSource.value
  const activeHardware = hardwareKey.value
  if (!current || !activeLayout || blocked.value) return
  backupTask.value = 'export'
  try {
    await flushSettings()
    const json = await exportConfig(current, activeLayout, source, activeHardware)
    const date = new Date()
    const stamp = `${date.getFullYear()}${String(date.getMonth() + 1).padStart(2, '0')}${String(date.getDate()).padStart(2, '0')}`
    const { vendorId, productId, profile } = current.info
    const model = profile
      ? `charybdis-${productId === 0x1834 ? 'mini' : 'nano'}`
      : `via-${vendorId.toString(16)}-${productId.toString(16)}`
    const url = URL.createObjectURL(new Blob([json], { type: 'application/json' }))
    const link = document.createElement('a')
    link.href = url
    link.download = `${model}-${stamp}.json`
    link.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
    notify.success('Configuration exported.')
  } catch (error) {
    notify.error(`Could not export configuration: ${errorText(error)}`)
  } finally {
    backupTask.value = null
  }
}

async function upload(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  const current = session.value
  input.value = ''
  if (!file || !current || blocked.value) return
  if (file.size > 1024 * 1024) {
    notify.error('The configuration file is too large (limit: 1 MiB).')
    return
  }
  const textSlotWarning = current.textSlots ? '' : ' This firmware does not support text slots; any saved text will be skipped.'
  const accepted = await confirm({
    title: 'Overwrite keyboard configuration?',
    message: `Importing ${file.name} replaces the settings in the backup on this keyboard. Export your current configuration first if you want to keep it.${textSlotWarning}`,
    confirmLabel: 'Import configuration',
    danger: true,
  })
  const activeLayout = layout.value
  if (!accepted || session.value !== current || !activeLayout || blocked.value) return
  backupTask.value = 'import'
  let started = false
  try {
    await flushSettings()
    const summary = await importConfig(current, activeLayout, await file.text(), value => {
      started = true
      progress.value = value
    }, hardwareKey.value)
    notify.success(`Configuration imported.${summary.skipped.length ? ` Skipped: ${summary.skipped.join(', ')}.` : ''}`)
  } catch (error) {
    const cause = error instanceof Error && error.cause ? ` ${errorText(error.cause)}` : ''
    notify.error(`Could not import configuration: ${errorText(error)}${cause}`)
  } finally {
    if (started && session.value === current) {
      invalidate()
      invalidateLayerMeta()
      invalidateTextSlots()
      invalidateStoredMacros(current)
      if (status.value === 'connected') await Promise.all([loadTerms(), trackball.value?.load()])
    }
    progress.value = null
    backupTask.value = null
  }
}
</script>

<template>
  <div v-if="session" class="mx-auto max-w-[800px] space-y-4 pb-4 text-sm">
    <section class="space-y-2 rounded-box bg-base-200 p-4 sm:p-6">
      <h1 class="text-lg font-bold text-balance">About your keyboard</h1>
      <p>{{ modelName ?? 'Charybdis' }}<template v-if="session.info.argos"> running Argos 0x{{ session.info.argos.protocolVersion.toString(16).padStart(3, '0').toUpperCase() }}</template></p>
    </section>

    <SettingsTrackball v-if="session.pointer" ref="trackball" :blocked="blocked" />

    <section v-if="session.argos" class="space-y-3 rounded-box bg-base-200 p-4 sm:p-6" aria-labelledby="terms-heading">
      <h2 id="terms-heading" class="text-lg font-bold text-balance">Term settings</h2>
      <div class="rounded-box bg-info/10 px-4 py-3 text-pretty text-info">
        <p>Combo term sets how far apart you can press the keys of a combo and still trigger it.</p>
        <p>Tapping term is the time that separates a tap from a hold. This firmware stores the global value but uses its built-in default unless a tap dance has its own tapping term.</p>
        <p>Flow tap treats tap-hold keys as taps during fast typing so home-row modifiers don’t trigger by accident. Set it to 0 to disable it.</p>
        <p>Quick tap term sets how soon after a tap you can hold the same key to repeat the tap instead of activating its hold action. Set it to 0 to disable quick tap. It applies to mod-tap and layer-tap keys.</p>
      </div>
      <p v-if="termError" role="alert" class="alert alert-error alert-soft">{{ termError }}</p>
      <div v-else-if="!terms || !termMax" role="status" class="skeleton mt-5 h-32" aria-label="Reading term settings" />
      <div v-else class="mx-auto grid max-w-[43rem] items-center gap-x-6 gap-y-4 py-2 sm:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
        <SettingsRange
          v-for="field in termFields" :key="field.key" :label="field.label" :value="terms[field.key]"
          :min="0" :max="termMax[field.key]" :step="1" unit="ms" :disabled="blocked || pending.has(field.key)"
          @change="value => changeTerm(field, value)"
        />
      </div>
    </section>

    <section class="space-y-3 rounded-box bg-base-200 p-4 sm:p-6" aria-labelledby="backup-heading">
      <h2 id="backup-heading" class="text-lg font-bold text-balance">Export / Import configuration</h2>
      <p>Version 1 and 2 backups lack required keyboard identification. Export a new backup from the source keyboard.</p>
      <div class="grid grid-cols-[max-content_minmax(0,15rem)] items-center justify-center gap-x-4 gap-y-2">
        <span>Export</span>
        <button type="button" class="btn" :disabled="blocked" @click="download">
          {{ backupTask === 'export' ? 'Exporting…' : 'Export' }}
        </button>
        <label for="import-config">Import</label>
        <input id="import-config" type="file" class="file-input w-full" accept=".json,application/json" :disabled="blocked" @change="upload">
        <div v-if="backupTask" class="col-span-2 space-y-1 text-center" role="status">
          <p v-if="backupTask === 'export'">Reading configuration…</p>
          <p v-else-if="progress">Restoring {{ progress.section.toLowerCase() }} ({{ progress.completed }}/{{ progress.total }})…</p>
          <p v-else>Validating configuration…</p>
          <progress
            class="progress progress-primary w-full" :value="progress?.completed" :max="progress?.total ?? 1"
            :aria-label="backupTask === 'import' ? 'Import progress' : 'Export progress'"
          />
        </div>
      </div>
    </section>
  </div>
</template>
