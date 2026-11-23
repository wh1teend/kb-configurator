<script setup lang="ts">
import type { AppLayerRule, HelperApp } from '~/composables/useHelper'

const { session } = useKeyboard()
const { layerNames } = useKeymap()
const { notify } = useNotify()
const { status: helper, checking, statusError, getApps, refreshApps, getRules, putRules } = useHelper()
const connected = computed(() => helper.value !== null)
const supportsLayers = computed(() => helper.value?.keyboards.some(keyboard => keyboard.hostLayers) ?? false)
const names = computed(() => layerNames.value.length ? layerNames.value : Array.from({ length: 8 }, (_, index) => `Layer ${index}`))
const apps = shallowRef<HelperApp[]>([])
const refreshedAt = ref('')
const refreshedLabel = computed(() => {
  const time = Date.parse(refreshedAt.value)
  return Number.isFinite(time) ? new Date(time).toLocaleTimeString() : ''
})
const saved = shallowRef<AppLayerRule[] | null>(null)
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

const canEdit = computed(() => connected.value && supportsLayers.value && saved.value !== null && !loadRulesError.value && !loadingRules.value && !saving.value)
const dirty = computed(() => saved.value !== null && (
  saved.value.length !== draft.value.size || saved.value.some(rule => draft.value.get(rule.app)?.layer !== rule.layer)
))

const filtered = computed(() => {
  const running = new Map(apps.value.map(app => [app.id, app]))
  const foreground = helper.value?.foreground
  if (foreground && !running.has(foreground.id)) running.set(foreground.id, foreground)
  const offline = new Map<string, HelperApp>()
  for (const rule of (saved.value ?? [])) {
    if (!running.has(rule.app)) offline.set(rule.app, { id: rule.app, name: rule.name })
  }
  for (const rule of draft.value.values()) {
    if (!running.has(rule.app)) offline.set(rule.app, { id: rule.app, name: rule.name })
  }
  const term = search.value.trim().toLowerCase()
  return [
    { title: 'Running apps', apps: [...running.values()] },
    { title: 'Saved rules for apps not running', apps: [...offline.values()] },
  ].map(group => ({ ...group, apps: group.apps
    .filter(app => !term || app.name.toLowerCase().includes(term) || app.id.toLowerCase().includes(term))
    .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id)),
  }))
})

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : String(error)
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

function applyRules(rules: AppLayerRule[]) {
  saved.value = rules
  draft.value = new Map(rules.map(rule => [rule.app, rule]))
}

async function loadRules() {
  if (!connected.value || loadingRules.value || saving.value) return
  loadingRules.value = true
  loadRulesError.value = ''
  try {
    applyRules(await getRules())
  } catch (error) {
    if (!leaving) loadRulesError.value = errorMessage(error)
  } finally {
    loadingRules.value = false
  }
}

watch(connected, online => {
  if (!online) return
  if (!dirty.value) void loadRules()
})
onBeforeUnmount(() => { leaving = true })

function setRule(app: HelperApp, event: Event) {
  if (!canEdit.value) return
  const value = (event.target as HTMLSelectElement).value
  const next = new Map(draft.value)
  if (!value) next.delete(app.id)
  else next.set(app.id, { app: app.id, name: app.name, layer: Number(value) })
  draft.value = next
}

async function saveRules() {
  if (!canEdit.value || !dirty.value) return
  saving.value = true
  rulesError.value = ''
  try {
    applyRules(await putRules([...draft.value.values()]))
    if (!leaving) notify.success('App layer rules saved.')
  } catch (error) {
    if (!leaving) {
      rulesError.value = errorMessage(error)
      notify.error(`Could not save app layer rules: ${rulesError.value}`)
    }
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <section class="mx-auto max-w-5xl space-y-4 pb-4" aria-labelledby="apps-heading">
    <header class="space-y-2">
      <NuxtLink v-if="!session" to="/" class="link link-hover inline-flex items-center gap-1 text-sm">
        <Icon name="lucide:arrow-left" class="size-4" aria-hidden="true" /> Back to configurator
      </NuxtLink>
      <h1 id="apps-heading" class="text-2xl font-semibold">Apps</h1>
      <p class="max-w-prose text-sm text-pretty text-base-content/75">
        Choose a keyboard layer for each app. The helper turns it on while that app is in front and turns it off when you switch away.
      </p>
    </header>

    <div v-if="checking" class="alert bg-base-200" role="status">
      <span class="loading loading-spinner loading-sm" aria-hidden="true" /> Checking for the Text Slots Helper…
    </div>
    <div v-else-if="!helper" class="space-y-2 rounded-box bg-base-200 p-4 sm:p-5" role="status">
      <h2 class="flex items-center gap-2 text-base font-semibold">
        <Icon name="lucide:circle-help" class="size-5 shrink-0" aria-hidden="true" /> Text Slots Helper not reachable
      </h2>
      <p v-if="statusError" class="text-sm text-error">{{ statusError }}</p>
      <p class="max-w-prose text-sm text-pretty">
        Start the helper on this computer and keep it running. This page checks again automatically.
        <NuxtLink v-if="session?.textSlots" to="/text-slots" class="link link-primary">Text slots setup</NuxtLink>
        <template v-else>See the README in <code class="[overflow-wrap:anywhere]">Firmwares/text-slots-helper</code> for setup instructions.</template>
      </p>
      <p class="text-sm text-base-content/75">If it is already running, check that its settings allow this configurator’s address.</p>
    </div>

    <template v-else>
      <div class="space-y-2 rounded-box bg-base-200 p-4 sm:p-5">
        <div class="flex flex-wrap items-center gap-x-2 gap-y-1">
          <h2 class="flex items-center gap-2 text-base font-semibold">
            <Icon name="lucide:circle-check" class="size-5 text-success" aria-hidden="true" /> Helper connected
          </h2>
          <span class="badge badge-ghost badge-sm text-base-content/70">v{{ helper.version }}</span>
          <span v-if="helper.paused" class="badge badge-warning badge-sm">Paused</span>
        </div>
        <dl class="grid items-start gap-x-4 gap-y-1 text-sm sm:grid-cols-[auto_minmax(0,1fr)]">
          <dt class="text-base-content/75">Foreground app</dt>
          <dd class="min-w-0 break-all">
            <strong>{{ helper.foreground?.name || 'None detected' }}</strong>
            <span v-if="helper.foreground" class="ml-2 text-base-content/70">{{ helper.foreground.id }}</span>
          </dd>
          <dt class="text-base-content/75">Helper keyboards</dt>
          <dd>{{ helper.keyboards.map(keyboard => keyboard.name).join(', ') || 'None detected' }}</dd>
        </dl>
        <p v-if="helper.paused" class="text-sm text-warning">Resume the helper from its tray or menu-bar icon to apply app layers.</p>
        <p v-if="!supportsLayers" class="text-sm text-warning" role="status">
          {{ helper.keyboards.length ? 'The connected keyboards do not support app layers.' : 'The helper has not found a keyboard.' }}
          Connect a keyboard with firmware that supports host layers (<code>layer_meta</code> v2 or later) to edit rules.
        </p>
      </div>

      <div class="space-y-3 rounded-box bg-base-200 p-4 sm:p-5" aria-labelledby="app-rules-heading">
        <div class="flex flex-wrap items-center justify-between gap-3">
          <h2 id="app-rules-heading" class="text-base font-semibold">Layer rules</h2>
          <div class="flex flex-wrap items-center gap-2">
            <span v-if="dirty" class="text-sm text-warning" role="status">Unsaved changes</span>
            <button type="button" class="btn btn-primary btn-sm" :disabled="!dirty || !canEdit" @click="saveRules">
              {{ saving ? 'Saving…' : 'Save rules' }}
            </button>
          </div>
        </div>
        <div class="flex flex-wrap items-center gap-2">
          <label class="app-search input input-sm w-full">
            <Icon name="lucide:search" class="size-4" aria-hidden="true" />
            <input v-model="search" type="search" placeholder="Search apps by name or ID" aria-label="Search apps by name or ID">
          </label>
          <button type="button" class="btn btn-ghost btn-sm" :disabled="loadingApps" @click="loadApps(true)">Refresh apps</button>
          <span v-if="refreshedLabel" class="text-xs text-base-content/75">
            Last refreshed: <time :datetime="refreshedAt">{{ refreshedLabel }}</time>
          </span>
        </div>
        <p v-if="loadingApps || loadingRules" class="text-sm text-base-content/75" role="status">Loading apps and rules…</p>
        <p v-if="appsError" class="text-sm text-error" role="alert">Could not load running apps: {{ appsError }}</p>
        <div v-if="loadRulesError" class="flex flex-wrap items-center gap-2 text-sm text-error" role="alert">
          <span>Could not load saved rules: {{ loadRulesError }}</span>
          <button type="button" class="btn btn-sm" @click="loadRules">Retry</button>
        </div>
        <p v-if="rulesError" class="text-sm text-error" role="alert">Could not save rules: {{ rulesError }}</p>
        <div v-for="group in filtered" :key="group.title" class="space-y-1">
          <h3 class="font-semibold text-base-content/80">{{ group.title }}</h3>
          <p v-if="!group.apps.length && !loadingApps && !loadingRules" class="py-1 text-sm text-base-content/70">
            {{ search.trim() ? 'No matches.' : group.title === 'Running apps' ? 'No running apps detected.' : 'No rules for other apps.' }}
          </p>
          <ul v-else class="divide-y divide-base-content/10">
            <li v-for="app in group.apps" :key="app.id" class="app-row gap-x-4 gap-y-2 py-2">
              <div class="min-w-0" :title="app.path">
                <p class="flex flex-wrap items-baseline gap-x-2 font-medium">
                  <span class="min-w-0 [overflow-wrap:anywhere]">{{ app.name }}</span>
                  <span v-if="helper.foreground?.id === app.id" class="badge badge-sm badge-primary badge-soft">In front</span>
                </p>
                <p class="text-xs text-base-content/75 [overflow-wrap:anywhere]">{{ app.id }}</p>
              </div>
              <select
                class="select select-sm w-full" :aria-label="`Layer for ${app.name} (${app.id})`"
                :value="draft.get(app.id)?.layer ?? ''" :disabled="!canEdit" @change="setRule(app, $event)"
              >
                <option value="">No layer</option>
                <option v-for="(name, index) in names" :key="index" :value="index">{{ name }}</option>
                <option v-if="(draft.get(app.id)?.layer ?? -1) >= names.length" :value="draft.get(app.id)?.layer">
                  Layer {{ draft.get(app.id)?.layer }} (not visible)
                </option>
              </select>
            </li>
          </ul>
        </div>
      </div>
    </template>
  </section>
</template>

<style scoped>
.app-row { display: grid; align-items: center; }
@media (width >= 40rem) {
  .app-search { max-width: 18rem; }
  .app-row { grid-template-columns: minmax(0, 1fr) 12rem; }
}
</style>
