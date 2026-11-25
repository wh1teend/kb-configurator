import { createInjectionState } from '@vueuse/core'
import {
  HELPER_API_PORT, HUD_LAYER_COUNT, HUD_LAYOUT_PATH, HUD_MAX_DELAY, HUD_MAX_OPACITY, HUD_MAX_SIZE,
  HUD_MIN_OPACITY, HUD_MIN_SIZE, HUD_SETTINGS_PATH, HUD_STATUS_PATH, hudPositions,
  type HudSettings, type HudSettingsPatch, type HudSnapshot,
} from '~/generated/protocol'
import type { AppLayerRule, RuleSnapshot } from '~/lib/appRules'

const HELPER_URL = `http://127.0.0.1:${HELPER_API_PORT}`
const STATUS_INTERVAL = 2000
const REQUEST_TIMEOUT = 3000

export interface HelperApp {
  id: string
  name: string
}

interface HelperAppsSnapshot {
  apps: HelperApp[]
  refreshedAt: string
}

type Endpoint = '/v1/status' | '/v1/apps' | '/v1/apps/refresh' | '/v1/rules'
  | typeof HUD_STATUS_PATH | typeof HUD_SETTINGS_PATH | typeof HUD_LAYOUT_PATH

function readHudSettings(raw: unknown): HudSettings | undefined {
  if (typeof raw !== 'object' || raw === null) return
  const value = raw as Record<string, unknown>
  const { enabled, position, size, opacity, delayMs, excludedLayers } = value
  if (typeof enabled !== 'boolean' || !hudPositions.some(option => option === position)
    || typeof size !== 'number' || !Number.isFinite(size) || size < HUD_MIN_SIZE || size > HUD_MAX_SIZE
    || typeof opacity !== 'number' || !Number.isFinite(opacity) || opacity < HUD_MIN_OPACITY || opacity > HUD_MAX_OPACITY
    || typeof delayMs !== 'number' || !Number.isInteger(delayMs) || delayMs < 0 || delayMs > HUD_MAX_DELAY
    || !Array.isArray(excludedLayers) || !excludedLayers.every(layer => Number.isInteger(layer) && layer >= 0 && layer < HUD_LAYER_COUNT)) return
  return value as unknown as HudSettings
}

type Permission = 'pairing' | 'needs-pairing'

class HelperPermissionError extends Error {
  constructor(readonly state: Permission, message: string) {
    super(message)
  }
}

export class HelperRuleConflict extends Error {
  constructor(readonly snapshot: RuleSnapshot, message: string) {
    super(message)
  }
}

function isAppLayerRule(rule: unknown): rule is AppLayerRule {
  return typeof rule === 'object' && rule !== null && 'app' in rule && typeof rule.app === 'string'
    && 'name' in rule && typeof rule.name === 'string' && 'layer' in rule && typeof rule.layer === 'number'
    && Number.isInteger(rule.layer) && rule.layer >= 0 && rule.layer < 255
}

interface HelperStatus {
  version: string
  paused: boolean
  foreground: HelperApp | null
  appsRefreshedAt: string
  rulesRevision: number
  keyboards: { vid: number; pid: number; name: string; hostLayers: boolean }[]
}

const [provideHelper, injectHelper] = createInjectionState((active: () => boolean, appsOpen: () => boolean) => {
  const { t } = useI18n()
  const status = shallowRef<HelperStatus | null>(null)
  const checking = ref(true)
  const permission = ref<Permission | null>(null)
  const statusError = ref('')
  const hud = shallowRef<HudSnapshot | null>()
  const hudError = ref('')
  let settingsRevision = 0
  let savingHudSettings = false
  const lifetime = new AbortController()

  function readRules(body: unknown): RuleSnapshot {
    if (typeof body !== 'object' || body === null || !('revision' in body) || typeof body.revision !== 'number'
      || !Number.isSafeInteger(body.revision) || body.revision < 0 || !('rules' in body)
      || !Array.isArray(body.rules) || !body.rules.every(isAppLayerRule)) {
      throw new Error(t('apps.errors.invalidRules'))
    }
    return { revision: body.revision, rules: body.rules }
  }

  async function request<T>(endpoint: Endpoint, options?: RequestInit): Promise<T> {
    const signal = AbortSignal.any([lifetime.signal, AbortSignal.timeout(REQUEST_TIMEOUT), ...(options?.signal ? [options.signal] : [])])
    const response = await fetch(`${HELPER_URL}${endpoint}`, {
      cache: 'no-store', credentials: 'omit', redirect: 'error', ...options, signal,
    })
    if (response.status === 404 && endpoint === HUD_STATUS_PATH) return null as T
    if (response.status === 204) return undefined as T
    if (!response.ok) {
      const body: unknown = await response.json().catch(() => null)
      const message = typeof body === 'object' && body !== null && 'error' in body ? body.error : undefined
      if (response.status === 403 && message === 'origin_not_allowed') {
        const state = typeof body === 'object' && body !== null && 'pairing' in body && body.pairing === true ? 'pairing' : 'needs-pairing'
        throw new HelperPermissionError(state, t('apps.errors.permission'))
      }
      if (response.status === 409 && endpoint === '/v1/rules' && options?.method === 'PUT') {
        throw new HelperRuleConflict(readRules(body), t('apps.conflictTitle'))
      }
      if (message === 'app tracker unavailable') throw new Error(t('apps.errors.trackerUnavailable'))
      if (message === 'could not save config.toml; check the helper log') throw new Error(t('apps.errors.configSave'))
      throw new Error(typeof message === 'string'
        ? t('apps.errors.httpDetail', { status: response.status, detail: message })
        : t('apps.errors.http', { status: response.status }))
    }
    return await response.json() as T
  }

  async function poll(signal: AbortSignal) {
    let result: HelperStatus
    try {
      result = await request<HelperStatus>('/v1/status', { signal })
      if (signal.aborted) return
      if (!Number.isSafeInteger(result?.rulesRevision) || result.rulesRevision < 0) throw new Error(t('apps.errors.update'))
      if (result.version !== status.value?.version) hud.value = undefined
      permission.value = null
      status.value = result
      statusError.value = ''
    } catch (error) {
      if (signal.aborted) return
      permission.value = error instanceof HelperPermissionError ? error.state : null
      status.value = null
      hud.value = undefined
      hudError.value = ''
      statusError.value = error instanceof TypeError || (error instanceof DOMException && error.name === 'TimeoutError')
        ? '' : error instanceof Error ? error.message : String(error)
      return
    } finally {
      if (!signal.aborted) checking.value = false
    }

    if (savingHudSettings || hud.value === null || (hud.value && !appsOpen())) return
    const revision = settingsRevision
    try {
      const snapshot = await request<HudSnapshot | null>(HUD_STATUS_PATH, { signal })
      if (signal.aborted || revision !== settingsRevision) return
      if (snapshot && (!readHudSettings(snapshot.settings) || !Array.isArray(snapshot.layouts))) {
        throw new Error(t('apps.overlay.invalidSettings'))
      }
      hud.value = snapshot
      hudError.value = ''
    } catch (error) {
      if (!signal.aborted && revision === settingsRevision) hudError.value = formatError(error)
    }
  }

  function formatError(error: unknown) {
    if (error instanceof TypeError) return t('apps.errors.network')
    if (error instanceof DOMException && error.name === 'TimeoutError') return t('apps.errors.timeout')
    return error instanceof Error ? error.message : String(error)
  }

  watch(active, (enabled, _, onCleanup) => {
    if (!enabled) {
      status.value = null
      hud.value = undefined
      return
    }
    checking.value = true
    const controller = new AbortController()
    let timer: ReturnType<typeof setTimeout>
    async function tick() {
      await poll(controller.signal)
      if (!controller.signal.aborted) timer = setTimeout(tick, STATUS_INTERVAL)
    }
    onCleanup(() => {
      controller.abort()
      clearTimeout(timer)
    })
    void tick()
  }, { immediate: true })
  onScopeDispose(() => lifetime.abort())

  async function putHudSettings(settings: HudSettingsPatch) {
    savingHudSettings = true
    settingsRevision++
    try {
      const result = readHudSettings(await request(HUD_SETTINGS_PATH, {
        method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(settings),
      }))
      if (!result) throw new Error(t('apps.overlay.invalidSettings'))
      if (hud.value) hud.value = { ...hud.value, settings: result }
      return result
    } finally {
      savingHudSettings = false
    }
  }

  const hudLayoutError = useHudLayoutSync(
    () => !!hud.value,
    body => request<void>(HUD_LAYOUT_PATH, {
      method: 'PUT', headers: { 'Content-Type': 'application/json' }, body,
    }),
    formatError,
  )

  return {
    status: readonly(status), checking: readonly(checking), statusError: readonly(statusError), permission: readonly(permission),
    hud: readonly(hud), hudError: readonly(hudError), hudLayoutError, putHudSettings, formatError,
    getApps: () => request<HelperAppsSnapshot>('/v1/apps'),
    refreshApps: () => request<HelperAppsSnapshot>('/v1/apps/refresh', { method: 'POST' }),
    getRules: async () => readRules(await request('/v1/rules')),
    putRules: async (revision: number, rules: readonly AppLayerRule[]) => readRules(await request('/v1/rules', {
      method: 'PUT', headers: { 'Content-Type': 'application/json', 'If-Match': `"${revision}"` }, body: JSON.stringify(rules),
    })),
  }
}, { injectionKey: 'configurator.helper' })

export { provideHelper }

export function useHelper() {
  const helper = injectHelper()
  if (!helper) throw new Error('The helper client must be provided by the app root.')
  return helper
}
