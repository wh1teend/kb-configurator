<script setup lang="ts">
import { Download, Info, Keyboard, Upload } from '@lucide/vue'
import SettingsOperatingSystems from '~/components/settings/SettingsOperatingSystems.vue'
import SettingsRange from '~/components/settings/SettingsRange.vue'
import SettingsTyping from '~/components/settings/SettingsTyping.vue'
import { Alert, AlertDescription } from '~/components/ui/alert'
import { Badge } from '~/components/ui/badge'
import { Button } from '~/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '~/components/ui/card'
import { FieldGroup } from '~/components/ui/field'
import { Progress } from '~/components/ui/progress'
import { Separator } from '~/components/ui/separator'
import { Skeleton } from '~/components/ui/skeleton'
import { Spinner } from '~/components/ui/spinner'
import { exportConfig, importConfig } from '~/lib/backup'
import type { ArgosClient } from '~/lib/protocol/argos'
import { invalidateStoredMacros } from '~/lib/storedMacros'
import { cn } from '~/lib/utils'

const { session, status, layout, definitionSource, modelName, hardwareKey } = useKeyboard()
const { invalidate, invalidateLayerMeta } = useKeymap()
const { invalidate: invalidateTextSlots } = useTextSlots()
const { invalidate: invalidateTapHoldOverrides } = useTapHoldOverrides()
const { notify } = useNotify()
const { confirm } = useConfirm()
const { t, locale } = useI18n()
const importFile = useTemplateRef<HTMLInputElement>('importFile')
const typing = useTemplateRef<InstanceType<typeof SettingsTyping>>('typing')
const osProfiles = useTemplateRef<InstanceType<typeof SettingsOperatingSystems>>('osProfiles')
const termFields = [
  { key: 'combo', max: 200, write: (a: ArgosClient, value: number) => a.setGlobalComboTerm(value) },
  { key: 'tapping', max: 250, write: (a: ArgosClient, value: number) => a.setGlobalTappingTerm(value) },
  { key: 'flow', max: 500, write: (a: ArgosClient, value: number) => a.setFlowTapTerm(value) },
  { key: 'quick', max: 200, write: (a: ArgosClient, value: number) => a.setQuickTapTerm(value) },
] as const
type Term = typeof termFields[number]['key']
const displayedTermFields = computed(() => session.value?.tapHold ? termFields.slice(0, 1) : termFields)
const terms = ref<Partial<Record<Term, number>> | null>(null)
const termMax = ref<Partial<Record<Term, number>> | null>(null)
const termError = ref('')
const argosVersion = computed(() => session.value?.info.argos?.protocolVersion.toString(16).padStart(3, '0').toUpperCase())
const backupTask = ref<'export' | 'import' | null>(null)
const progress = ref<{ completed: number; total: number; section: string } | null>(null)
const deviceBlocked = computed(() => status.value !== 'connected' || backupTask.value !== null)
const blocked = computed(() => deviceBlocked.value || !!typing.value?.busy || !!osProfiles.value?.busy)
const { change, flushWrites, pending } = useSettingWrites(blocked)
let revision = 0

const { register } = useCommands()
register(() => [
  { id: 'settings.export', group: 'actions', label: t('settings.backup.export'), keywords: [t('settings.backup.title'), 'JSON'], disabled: blocked.value || !layout.value, run: download },
  { id: 'settings.import', group: 'actions', label: t('settings.backup.import'), keywords: [t('settings.backup.title'), 'JSON'], disabled: blocked.value || !layout.value, run: chooseBackup },
])

function errorText(error: unknown) {
  return error instanceof Error ? error.message : String(error)
}

// The backup API supplies diagnostic labels; keep their localized presentation here.
const backupSections: Record<string, string> = {
  Keymap: 'keymap',
  'Text slots': 'textSlots',
  'Layer metadata': 'layerMetadata',
  Encoders: 'encoders',
  Macros: 'macros',
  Combos: 'combos',
  'Tap dances': 'tapDances',
  'Terms and Argos preferences': 'terms',
  'Tap-hold': 'tapHold',
  'OS profiles': 'osProfiles',
  'Pointing settings': 'pointer',
  'Global RGB': 'globalRgb',
  'Per-LED RGB': 'perLedRgb',
}
const skipReasons: Record<string, string> = {
  'not supported by this firmware': 'unsupported',
  'no matching encoder indices': 'encoderIndices',
  'encoder placement differs': 'encoderPlacement',
  'pointing device type differs': 'pointerType',
  'confirm the keyboard hardware': 'confirmHardware',
  'unknown hardware profile': 'unknownHardware',
}
const backupErrors: Record<string, string> = {
  'The keyboard matrix size is unknown.': 'matrixUnknown',
  'The macro buffer has an unfinished write. Save or reset macros before exporting.': 'macroWrite',
  'Invalid configuration: not valid JSON.': 'invalidJson',
  'Invalid configuration: expected a JSON object.': 'invalidJsonObject',
  'Invalid configuration: unsupported backup version.': 'unsupportedVersion',
  'Invalid configuration: backup version 1 does not record handedness or layout; export a new backup from the source keyboard.': 'backupV1',
  'Invalid configuration: backup version 2 does not record the vendor ID; export a new backup from the source keyboard.': 'backupV2',
  'Invalid configuration: vendor ID does not match this keyboard.': 'vendorMismatch',
  'Invalid configuration: product ID does not match this keyboard.': 'productMismatch',
  'Invalid configuration: matrix dimensions do not match this keyboard.': 'matrixMismatch',
  'Invalid configuration: handedness does not match this keyboard.': 'handednessMismatch',
  'Invalid configuration: layout fingerprint does not match this keyboard.': 'layoutMismatch',
}

function backupSection(label: string) {
  const key = backupSections[label]
  return key ? t(`settings.backup.sections.${key}`) : label
}

function skippedSection(label: string) {
  const [, section, reason] = /^([^()]+) \((.+)\)$/.exec(label) ?? []
  if (!section || !reason) return backupSection(label)
  const count = /^LED count differs: backup (\d+), keyboard (\d+)$/.exec(reason)
  const key = skipReasons[reason]
  const detail = count
    ? t('settings.backup.skip.ledCount', { backup: count[1], keyboard: count[2] })
    : key ? t(`settings.backup.skip.${key}`) : reason
  return t('settings.backup.skippedSection', { section: backupSection(section), detail })
}

function backupError(error: unknown) {
  const message = errorText(error)
  const key = backupErrors[message]
  if (key) return t(`settings.backup.errors.${key}`)
  const prefix = 'Invalid configuration: '
  return message.startsWith(prefix)
    ? t('settings.backup.errors.invalidField', { detail: message.slice(prefix.length) })
    : message
}

async function loadTerms() {
  const current = session.value
  const argos = current?.argos
  const request = ++revision
  terms.value = null
  termMax.value = null
  termError.value = ''
  if (!argos) return
  try {
    const info = await argos.getKbInfo()
    if (revision !== request) return
    const values: Partial<Record<Term, number>> = current.tapHold ? { combo: info.comboTerm } : {
      combo: info.comboTerm, tapping: info.tappingTerm, flow: await argos.getFlowTapTerm(), quick: await argos.getQuickTapTerm(),
    }
    if (revision !== request) return
    terms.value = values
    termMax.value = Object.fromEntries(displayedTermFields.value.map(({ key, max }) => [key, Math.max(max, values[key] ?? 0)]))
  } catch (error) {
    if (revision === request) {
      termError.value = errorText(error)
      notify.error(t('settings.terms.readError', { error: termError.value }))
    }
  }
}

watch(session, loadTerms, { immediate: true })

function changeTerm(field: typeof termFields[number], value: number) {
  const argos = session.value?.argos
  const values = terms.value
  if (argos && values?.[field.key] !== undefined) change(field.key, values, field.key, value, () => field.write(argos, value), true)
}

async function flushSettings() {
  await Promise.all([flushWrites(), typing.value?.flushWrites(), osProfiles.value?.flushWrites()])
}

onBeforeRouteLeave(async () => {
  if (blocked.value && status.value === 'connected') return false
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
    notify.success(t('settings.backup.exported'))
  } catch (error) {
    notify.error(t('settings.backup.exportError', { error: backupError(error) }))
  } finally {
    backupTask.value = null
  }
}

function chooseBackup() {
  if (!blocked.value) importFile.value?.click()
}

async function upload(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  const current = session.value
  input.value = ''
  if (!file || !current || blocked.value) return
  if (file.size > 1024 * 1024) {
    notify.error(t('settings.backup.sizeLimit'))
    return
  }
  const accepted = await confirm({
    title: t('settings.backup.confirmTitle'),
    message: t('settings.backup.confirmMessage', { file: file.name })
      + (current.textSlots ? '' : ` ${t('settings.backup.textSlotWarning')}`),
    confirmLabel: t('settings.backup.confirmAction'),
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
    if (summary.skipped.length) {
      const sections = new Intl.ListFormat(locale.value).format(summary.skipped.map(skippedSection))
      notify.success(t('settings.backup.importedWithSkips', { sections }))
    } else {
      notify.success(t('settings.backup.imported'))
    }
  } catch (error) {
    if (progress.value && error instanceof Error && error.cause) {
      notify.error(t('settings.backup.restoreError', {
        section: backupSection(progress.value.section),
        error: errorText(error.cause),
      }))
    } else {
      notify.error(t('settings.backup.importError', { error: backupError(error) }))
    }
  } finally {
    if (started && session.value === current) {
      invalidate()
      invalidateLayerMeta()
      invalidateTextSlots()
      invalidateTapHoldOverrides()
      invalidateStoredMacros(current)
      if (status.value === 'connected') await Promise.all([loadTerms(), typing.value?.load(), osProfiles.value?.load()])
    }
    progress.value = null
    backupTask.value = null
  }
}
</script>

<template>
  <div v-if="session" class="@container mx-auto flex w-full max-w-5xl min-w-0 flex-col gap-6 pb-4">
    <header class="flex flex-col gap-2">
      <h1 class="text-2xl font-semibold text-balance">{{ t('settings.title') }}</h1>
      <p class="max-w-prose text-sm text-pretty text-muted-foreground">{{ t('settings.description') }}</p>
    </header>

    <div v-if="session.tapHold || session.osProfile" :class="cn('grid min-w-0 items-start gap-4', session.tapHold && session.osProfile && '@4xl:grid-cols-2')">
      <SettingsTyping v-if="session.tapHold" ref="typing" :blocked="deviceBlocked || !!osProfiles?.busy" />
      <SettingsOperatingSystems v-if="session.osProfile" ref="osProfiles" :blocked="deviceBlocked || !!typing?.busy" />
    </div>

    <div :class="cn('grid min-w-0 items-start gap-4', session.argos ? '@3xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]' : 'max-w-xl')">
      <div v-if="session.argos" class="flex min-w-0 flex-col gap-4">
        <Card v-if="session.argos" role="region" aria-labelledby="terms-heading">
          <CardHeader>
            <CardTitle><h2 id="terms-heading">{{ t(session.tapHold ? 'settings.terms.combo.label' : 'settings.terms.title') }}</h2></CardTitle>
            <CardDescription>{{ t(session.tapHold ? 'settings.terms.combo.description' : 'settings.terms.description') }}</CardDescription>
          </CardHeader>
          <CardContent class="flex flex-col gap-4">
            <Alert v-if="termError" variant="destructive">
              <AlertDescription>{{ t('settings.terms.readError', { error: termError }) }}</AlertDescription>
            </Alert>
            <Skeleton v-else-if="!terms || !termMax" role="status" :class="session.tapHold ? 'h-8' : 'h-48'" :aria-label="t('settings.terms.loading')" />
            <FieldGroup v-else class="@container gap-4">
              <template v-for="(field, index) in displayedTermFields" :key="field.key">
                <Separator v-if="index > 0" />
                <SettingsRange
                  :label="t(`settings.terms.${field.key}.label`)"
                  :description="session.tapHold ? undefined : t(`settings.terms.${field.key}.description`)"
                  :value="terms[field.key] ?? 0" :min="0" :max="termMax[field.key] ?? field.max" :step="1" :unit="t('settings.milliseconds')"
                  :disabled="blocked || pending.has(field.key)" @change="value => changeTerm(field, value)"
                />
              </template>
            </FieldGroup>
          </CardContent>
        </Card>
      </div>

      <div class="flex min-w-0 flex-col gap-4">
        <Card role="region" aria-labelledby="backup-heading">
          <CardHeader>
            <CardTitle><h2 id="backup-heading">{{ t('settings.backup.title') }}</h2></CardTitle>
            <CardDescription>{{ t('settings.backup.description') }}</CardDescription>
          </CardHeader>
          <CardContent class="flex flex-col gap-4">
            <div class="flex flex-wrap items-center gap-2">
              <Button type="button" :disabled="blocked" @click="download">
                <Download data-icon="inline-start" aria-hidden="true" />
                {{ t(backupTask === 'export' ? 'settings.backup.exporting' : 'settings.backup.export') }}
              </Button>
              <Button type="button" variant="outline" :disabled="blocked" @click="chooseBackup">
                <Upload data-icon="inline-start" aria-hidden="true" />
                {{ t('settings.backup.import') }}
              </Button>
              <input ref="importFile" type="file" hidden accept=".json,application/json" :disabled="blocked" @change="upload">
            </div>
            <Alert role="note" class="border-border">
              <Info aria-hidden="true" />
              <AlertDescription>{{ t('settings.backup.compatibility') }}</AlertDescription>
            </Alert>
            <div v-if="backupTask" class="flex flex-col gap-2" role="status">
              <p class="flex items-center gap-2 text-muted-foreground">
                <Spinner v-if="!progress" aria-hidden="true" />
                <span v-if="backupTask === 'export'">{{ t('settings.backup.reading') }}</span>
                <i18n-t v-else-if="progress" keypath="settings.backup.restoring" scope="global" tag="span">
                  <template #section>{{ backupSection(progress.section) }}</template>
                  <template #progress><span class="font-mono tabular-nums">{{ progress.completed }}/{{ progress.total }}</span></template>
                </i18n-t>
                <span v-else>{{ t('settings.backup.validating') }}</span>
              </p>
              <Progress v-if="progress" :model-value="Math.round(progress.completed * 100 / progress.total)" :aria-label="t('settings.backup.importProgress')" />
            </div>
          </CardContent>
        </Card>

        <Card role="region" aria-labelledby="keyboard-heading">
          <CardHeader>
            <CardTitle><h2 id="keyboard-heading">{{ t('settings.about') }}</h2></CardTitle>
          </CardHeader>
          <CardContent class="flex flex-wrap items-center gap-2">
            <Keyboard class="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
            <p class="min-w-0 wrap-break-word">{{ modelName ?? 'Charybdis' }}</p>
            <Badge v-if="argosVersion" variant="secondary" class="font-mono tabular-nums">
              {{ t('settings.argosVersion', { version: argosVersion }) }}
            </Badge>
          </CardContent>
        </Card>
      </div>
    </div>
  </div>
</template>
