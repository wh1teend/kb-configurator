<script setup lang="ts">
import { ArrowLeftIcon, CircleCheckIcon, CircleHelpIcon, CopyIcon, SearchIcon, ShieldIcon, TriangleAlertIcon } from '@lucide/vue'
import { Alert, AlertDescription, AlertTitle } from '~/components/ui/alert'
import { Badge } from '~/components/ui/badge'
import { Button } from '~/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '~/components/ui/card'
import { Empty, EmptyDescription, EmptyHeader } from '~/components/ui/empty'
import { Field, FieldGroup, FieldLabel } from '~/components/ui/field'
import { InputGroup, InputGroupAddon, InputGroupInput } from '~/components/ui/input-group'
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from '~/components/ui/select'
import { Skeleton } from '~/components/ui/skeleton'
import { Spinner } from '~/components/ui/spinner'
import { Table, TableBody, TableCaption, TableCell, TableHead, TableHeader, TableRow } from '~/components/ui/table'
import { HelperRuleConflict, type HelperApp } from '~/composables/useHelper'
import { diffAppRules, mergeAppRules, type AppLayerRule, type RuleSnapshot } from '~/lib/appRules'
import { BASTARD_AGENT_PATH } from '~/lib/bastardAgent'

const { locale, t } = useI18n()
const { session } = useKeyboard()
const { layerNames } = useKeymap()
const { notify } = useNotify()
const { status: helper, checking, permission, statusError, getApps, refreshApps, getRules, putRules } = useHelper()
const connected = computed(() => helper.value !== null)
const supportsLayers = computed(() => helper.value?.keyboards.some(keyboard => keyboard.hostLayers) ?? false)
const names = computed(() => layerNames.value.length
  ? layerNames.value
  : Array.from({ length: 8 }, (_, index) => t('keymap.layerNumber', { index })))
const apps = shallowRef<HelperApp[]>([])
const refreshedAt = ref('')
const refreshedLabel = computed(() => {
  const time = Date.parse(refreshedAt.value)
  return Number.isFinite(time) ? new Date(time).toLocaleTimeString(locale.value) : ''
})
const saved = shallowRef<RuleSnapshot | null>(null)
const remoteRules = shallowRef<RuleSnapshot | null>(null)
const baseline = computed(() => new Map(saved.value?.rules.map(rule => [rule.app, rule])))
const draft = shallowRef(new Map<string, AppLayerRule>())
const search = ref('')
const loadingApps = ref(false)
const loadingRules = ref(false)
const saving = ref(false)
const appsError = ref('')
const loadRulesError = ref('')
const rulesError = ref('')
let leaving = false
let appsReloadPending = false
let rulesReloadPending: 'reconnect' | 'revision' | null = null

const canEdit = computed(() => connected.value && supportsLayers.value && saved.value !== null && !loadRulesError.value && !loadingRules.value && !saving.value)
const dirty = computed(() => {
  const before = baseline.value
  const after = draft.value
  if (before.size !== after.size) return true
  for (const [app, rule] of before) {
    if (after.get(app)?.layer !== rule.layer) return true
  }
  return false
})
const conflict = computed(() => {
  if (!remoteRules.value) return null
  const theirs = new Map(remoteRules.value.rules.map(rule => [rule.app, rule]))
  const merged = mergeAppRules(baseline.value, draft.value, theirs)
  return { revision: remoteRules.value.revision, merged, differences: diffAppRules(theirs, merged) }
})

const filtered = computed(() => {
  const running = new Map(apps.value.map(app => [app.id, app]))
  const foreground = helper.value?.foreground
  if (foreground && !running.has(foreground.id)) running.set(foreground.id, foreground)
  const offline = new Map<string, HelperApp>()
  for (const rule of (saved.value?.rules ?? [])) {
    if (!running.has(rule.app)) offline.set(rule.app, { id: rule.app, name: rule.name })
  }
  for (const rule of draft.value.values()) {
    if (!running.has(rule.app)) offline.set(rule.app, { id: rule.app, name: rule.name })
  }
  const term = search.value.trim().toLowerCase()
  return [
    { key: 'running', title: 'apps.runningApps', empty: 'apps.noRunning', apps: [...running.values()] },
    { key: 'offline', title: 'apps.offlineApps', empty: 'apps.noOffline', apps: [...offline.values()] },
  ].map(group => ({ ...group, apps: group.apps
    .filter(app => !term || app.name.toLowerCase().includes(term) || app.id.toLowerCase().includes(term))
    .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id)),
  }))
})

function errorMessage(error: unknown) {
  if (error instanceof TypeError) return t('apps.errors.network')
  if (error instanceof DOMException && error.name === 'TimeoutError') return t('apps.errors.timeout')
  return error instanceof Error ? error.message : String(error)
}

async function copyHelperPath() {
  try {
    await navigator.clipboard.writeText(BASTARD_AGENT_PATH)
    notify.success(t('apps.pathCopied'))
  } catch {
    notify.error(t('apps.copyFailed'))
  }
}

async function loadApps(refresh = false) {
  if (!connected.value || loadingApps.value) return
  loadingApps.value = true
  appsError.value = ''
  try {
    const result = await (refresh ? refreshApps() : getApps())
    apps.value = result.apps
    refreshedAt.value = result.refreshedAt
  } catch (error) {
    if (!leaving) appsError.value = errorMessage(error)
  } finally {
    loadingApps.value = false
    if (appsReloadPending) {
      appsReloadPending = false
      syncApps()
    }
  }
}

function syncApps() {
  if (leaving || !connected.value || (refreshedAt.value && helper.value?.appsRefreshedAt === refreshedAt.value)) return
  if (loadingApps.value) appsReloadPending = true
  else void loadApps()
}

watch([connected, () => helper.value?.appsRefreshedAt], syncApps)

function applyRules(snapshot: RuleSnapshot) {
  saved.value = snapshot
  remoteRules.value = null
  draft.value = new Map(snapshot.rules.map(rule => [rule.app, rule]))
}

function receiveRules(snapshot: RuleSnapshot) {
  if (dirty.value) {
    if (snapshot.revision !== saved.value?.revision || remoteRules.value) remoteRules.value = snapshot
  } else applyRules(snapshot)
}

function useHelperRules() {
  if (!canEdit.value || !remoteRules.value) return
  applyRules(remoteRules.value)
  rulesError.value = ''
}

function layerLabel(layer: number | undefined) {
  return layer === undefined ? t('apps.noLayer') : names.value[layer] ?? t('keymap.layerNumber', { index: layer })
}

function layerOptionLabel(layer: number | undefined) {
  const label = layerLabel(layer)
  return layer !== undefined && layer >= names.value.length ? t('apps.hiddenLayer', { layer: label }) : label
}

async function loadRules() {
  if (!connected.value || loadingRules.value || saving.value) return
  loadingRules.value = true
  loadRulesError.value = ''
  try {
    receiveRules(await getRules())
  } catch (error) {
    if (!leaving) loadRulesError.value = errorMessage(error)
  } finally {
    loadingRules.value = false
    resumeRulesSync()
  }
}

function syncRules(reconnected = false) {
  if (leaving || !connected.value) return
  const known = remoteRules.value ?? saved.value
  if (!reconnected && helper.value?.rulesRevision === known?.revision && !loadRulesError.value) return
  if (loadingRules.value || saving.value) {
    if (rulesReloadPending !== 'reconnect') rulesReloadPending = reconnected ? 'reconnect' : 'revision'
  } else void loadRules()
}

function resumeRulesSync() {
  if (!rulesReloadPending) return
  const reconnected = rulesReloadPending === 'reconnect'
  rulesReloadPending = null
  syncRules(reconnected)
}

watch([connected, () => helper.value?.rulesRevision], ([online], [wasOnline]) => {
  if (online) syncRules(!wasOnline)
})
onBeforeUnmount(() => { leaving = true })

function setRule(app: HelperApp, value: unknown) {
  if (!canEdit.value || (value !== 'none' && typeof value !== 'number')) return
  const next = new Map(draft.value)
  if (value === 'none') next.delete(app.id)
  else next.set(app.id, { app: app.id, name: app.name, layer: value })
  draft.value = next
  if (!dirty.value && remoteRules.value) useHelperRules()
}

async function saveRules(overwrite = false) {
  if (!canEdit.value || !dirty.value || !saved.value) return
  const currentConflict = conflict.value
  if (Boolean(currentConflict) !== overwrite) return
  const revision = currentConflict?.revision ?? saved.value.revision
  const rules = currentConflict?.merged ?? draft.value
  saving.value = true
  rulesError.value = ''
  try {
    applyRules(await putRules(revision, [...rules.values()]))
    if (!leaving) notify.success(t('apps.saved'))
  } catch (error) {
    if (!leaving && error instanceof HelperRuleConflict) {
      remoteRules.value = error.snapshot
    } else if (!leaving) {
      rulesError.value = errorMessage(error)
      notify.error(t('apps.errors.save', { detail: rulesError.value }))
    }
  } finally {
    saving.value = false
    resumeRulesSync()
  }
}
</script>

<template>
  <section class="mx-auto flex min-w-0 max-w-5xl flex-col gap-4 pb-4" aria-labelledby="apps-heading">
    <header class="flex flex-col items-start gap-2">
      <Button v-if="!session" as-child variant="link" size="sm" class="px-0">
        <NuxtLink to="/">
          <ArrowLeftIcon data-icon="inline-start" aria-hidden="true" />
          {{ t('apps.back') }}
        </NuxtLink>
      </Button>
      <h1 id="apps-heading" class="text-2xl font-semibold text-balance">{{ t('shell.nav.apps') }}</h1>
      <p class="max-w-prose text-sm text-pretty text-muted-foreground">{{ t('apps.description') }}</p>
    </header>

    <Alert v-if="checking" role="status">
      <Spinner aria-hidden="true" />
      <AlertTitle>{{ t('apps.checking') }}</AlertTitle>
    </Alert>
    <Alert v-else-if="permission" role="status">
      <ShieldIcon aria-hidden="true" />
      <AlertTitle>{{ t(permission === 'pairing' ? 'apps.waitingPermission' : 'apps.needsPermission') }}</AlertTitle>
      <AlertDescription class="text-pretty">
        <p v-if="permission === 'pairing'">{{ t('apps.pairing') }}</p>
        <i18n-t v-else keypath="apps.allowSite" tag="p" scope="global">
          <template #action><strong>{{ t('apps.allowSiteAction') }}</strong></template>
        </i18n-t>
      </AlertDescription>
    </Alert>
    <Alert v-else-if="!helper" role="status">
      <CircleHelpIcon aria-hidden="true" />
      <AlertTitle>{{ t('apps.offline') }}</AlertTitle>
      <AlertDescription class="flex min-w-0 flex-col gap-2 text-pretty [&_p:not(:last-child)]:mb-0">
        <p v-if="statusError" class="text-destructive wrap-anywhere">{{ statusError }}</p>
        <p>{{ t('apps.startHelper') }}</p>
        <div class="flex min-w-0 flex-wrap items-center gap-2">
          <code class="min-w-0 wrap-anywhere">{{ BASTARD_AGENT_PATH }}</code>
          <Button type="button" variant="outline" size="sm" @click="copyHelperPath">
            <CopyIcon data-icon="inline-start" aria-hidden="true" />
            {{ t('apps.copyPath') }}
          </Button>
        </div>
        <p>{{ t('apps.macPermission') }}</p>
        <p>{{ t('apps.checkAddress') }}</p>
      </AlertDescription>
    </Alert>

    <template v-else>
      <Card>
        <CardHeader class="flex flex-wrap items-center gap-2">
          <CardTitle>
            <h2 class="flex items-center gap-2 text-balance">
              <CircleCheckIcon class="size-4 shrink-0" aria-hidden="true" />
              {{ t('apps.connected') }}
            </h2>
          </CardTitle>
          <Badge variant="outline">{{ t('apps.version', { version: helper.version }) }}</Badge>
          <Badge v-if="helper.paused" variant="secondary">{{ t('apps.paused') }}</Badge>
        </CardHeader>
        <CardContent class="flex flex-col gap-3">
          <dl class="grid items-start gap-x-4 gap-y-1 text-sm sm:grid-cols-[auto_minmax(0,1fr)]">
            <dt class="text-muted-foreground">{{ t('apps.foreground') }}</dt>
            <dd class="flex min-w-0 flex-wrap gap-x-2 wrap-anywhere">
              <strong>{{ helper.foreground?.name || t('apps.noneDetected') }}</strong>
              <span v-if="helper.foreground" class="text-muted-foreground">{{ helper.foreground.id }}</span>
            </dd>
            <dt class="text-muted-foreground">{{ t('apps.keyboards') }}</dt>
            <dd class="wrap-anywhere">{{ helper.keyboards.map(keyboard => keyboard.name).join(', ') || t('apps.noneDetected') }}</dd>
          </dl>
          <Alert v-if="helper.paused" role="status">
            <AlertDescription>{{ t('apps.resume') }}</AlertDescription>
          </Alert>
          <Alert v-if="!supportsLayers" role="status">
            <TriangleAlertIcon aria-hidden="true" />
            <AlertTitle>{{ t(helper.keyboards.length ? 'apps.unsupported' : 'apps.noKeyboard') }}</AlertTitle>
            <AlertDescription>
              <i18n-t keypath="apps.connectSupported" tag="p" scope="global">
                <template #protocol><code>layer_meta</code></template>
              </i18n-t>
            </AlertDescription>
          </Alert>
        </CardContent>
      </Card>

      <section class="min-w-0" aria-labelledby="app-rules-heading">
        <Card>
          <CardHeader class="flex flex-wrap items-center justify-between gap-3">
            <CardTitle><h2 id="app-rules-heading" class="text-balance">{{ t('apps.layerRules') }}</h2></CardTitle>
            <div class="flex flex-wrap items-center gap-2">
              <Badge v-if="dirty" variant="secondary" role="status">{{ t('apps.dirty') }}</Badge>
              <Button type="button" size="sm" :disabled="!dirty || !canEdit || !!conflict" @click="saveRules()">
                <Spinner v-if="saving" data-icon="inline-start" aria-hidden="true" />
                {{ t(saving ? 'apps.saving' : 'apps.save') }}
              </Button>
            </div>
          </CardHeader>
          <CardContent class="flex min-w-0 flex-col gap-4">
            <Alert v-if="conflict" class="min-w-0" role="status">
              <TriangleAlertIcon aria-hidden="true" />
              <AlertTitle><h3>{{ t('apps.conflictTitle') }}</h3></AlertTitle>
              <AlertDescription class="flex min-w-0 flex-col gap-2 [&_p:not(:last-child)]:mb-0">
                <p>{{ t(conflict.differences.length ? 'apps.conflictDescription' : 'apps.conflictAlreadySaved') }}</p>
                <div v-if="conflict.differences.length" class="max-h-52 overflow-auto">
                  <Table>
                    <TableCaption class="sr-only">{{ t('apps.differences') }}</TableCaption>
                    <TableHeader>
                      <TableRow>
                        <TableHead scope="col">{{ t('apps.app') }}</TableHead>
                        <TableHead scope="col">bastard-agent</TableHead>
                        <TableHead scope="col">{{ t('apps.yours') }}</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      <TableRow v-for="rule in conflict.differences" :key="rule.app" :title="rule.app">
                        <th scope="row" class="p-2 text-left wrap-anywhere">{{ rule.name }}</th>
                        <TableCell>{{ layerLabel(rule.helper) }}</TableCell>
                        <TableCell>{{ layerLabel(rule.mine) }}</TableCell>
                      </TableRow>
                    </TableBody>
                  </Table>
                </div>
                <div class="flex flex-wrap gap-2">
                  <Button type="button" size="sm" class="h-auto whitespace-normal" :disabled="!canEdit || !dirty" @click="saveRules(true)">
                    {{ t('apps.overwrite') }}
                  </Button>
                  <Button type="button" variant="outline" size="sm" class="h-auto whitespace-normal" :disabled="!canEdit" @click="useHelperRules">
                    {{ t('apps.useHelperRules') }}
                  </Button>
                </div>
              </AlertDescription>
            </Alert>
            <FieldGroup class="flex-row flex-wrap items-center gap-2">
              <Field class="min-w-0 sm:max-w-72">
                <FieldLabel for="app-search" class="sr-only">{{ t('apps.search') }}</FieldLabel>
                <InputGroup>
                  <InputGroupInput id="app-search" v-model="search" type="search" :placeholder="t('apps.search')" />
                  <InputGroupAddon><SearchIcon aria-hidden="true" /></InputGroupAddon>
                </InputGroup>
              </Field>
              <Button type="button" variant="outline" size="sm" :disabled="loadingApps" @click="loadApps(true)">
                {{ t('apps.refresh') }}
              </Button>
              <i18n-t v-if="refreshedLabel" keypath="apps.refreshed" tag="span" scope="global" class="text-xs text-muted-foreground tabular-nums">
                <template #time><time :datetime="refreshedAt">{{ refreshedLabel }}</time></template>
              </i18n-t>
            </FieldGroup>
            <div v-if="loadingApps || (loadingRules && !saved)" class="flex flex-col gap-2" role="status">
              <p class="text-sm text-muted-foreground">{{ t('apps.loading') }}</p>
              <Skeleton class="h-8 w-full" aria-hidden="true" />
            </div>
            <Alert v-if="appsError" variant="destructive">
              <AlertDescription class="wrap-anywhere">{{ t('apps.errors.loadApps', { detail: appsError }) }}</AlertDescription>
            </Alert>
            <Alert v-if="loadRulesError" variant="destructive">
              <AlertDescription class="flex flex-wrap items-center gap-2 wrap-anywhere">
                <span>{{ t('apps.errors.loadRules', { detail: loadRulesError }) }}</span>
                <Button type="button" variant="outline" size="sm" @click="loadRules">{{ t('apps.retry') }}</Button>
              </AlertDescription>
            </Alert>
            <Alert v-if="rulesError" variant="destructive">
              <AlertDescription class="wrap-anywhere">{{ t('apps.errors.save', { detail: rulesError }) }}</AlertDescription>
            </Alert>
            <div v-for="group in filtered" :key="group.key" class="flex min-w-0 flex-col gap-2">
              <h3 class="text-sm font-semibold text-balance">{{ t(group.title) }}</h3>
              <Empty v-if="!group.apps.length && !loadingApps && !loadingRules" class="border p-3">
                <EmptyHeader><EmptyDescription>{{ t(search.trim() ? 'apps.noMatches' : group.empty) }}</EmptyDescription></EmptyHeader>
              </Empty>
              <ul v-else class="divide-y divide-border">
                <li v-for="app in group.apps" :key="app.id" class="grid items-center gap-x-4 gap-y-2 py-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,12rem)]">
                  <div class="min-w-0">
                    <p class="flex flex-wrap items-baseline gap-x-2 font-medium">
                      <span class="min-w-0 wrap-anywhere">{{ app.name }}</span>
                      <Badge v-if="helper.foreground?.id === app.id" variant="secondary">{{ t('apps.inFront') }}</Badge>
                    </p>
                    <p class="text-xs text-muted-foreground wrap-anywhere">{{ app.id }}</p>
                  </div>
                  <Select :model-value="draft.get(app.id)?.layer ?? 'none'" :disabled="!canEdit" @update:model-value="setRule(app, $event)">
                    <SelectTrigger size="sm" class="w-full min-w-0" :aria-label="t('apps.layerFor', { name: app.name, id: app.id })">
                      <SelectValue>{{ layerOptionLabel(draft.get(app.id)?.layer) }}</SelectValue>
                    </SelectTrigger>
                    <SelectContent position="popper">
                      <SelectGroup>
                        <SelectItem value="none">{{ t('apps.noLayer') }}</SelectItem>
                        <SelectItem v-for="(name, index) in names" :key="index" :value="index">{{ name }}</SelectItem>
                        <SelectItem v-if="(draft.get(app.id)?.layer ?? -1) >= names.length" :value="draft.get(app.id)!.layer">
                          {{ layerOptionLabel(draft.get(app.id)?.layer) }}
                        </SelectItem>
                      </SelectGroup>
                    </SelectContent>
                  </Select>
                </li>
              </ul>
            </div>
          </CardContent>
        </Card>
      </section>
    </template>
  </section>
</template>
