import type { AppLayerRule, RuleSnapshot } from '~/lib/appRules'

const HELPER_URL = 'http://127.0.0.1:47613'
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

export function useHelper() {
  const { t } = useI18n()
  const status = shallowRef<HelperStatus | null>(null)
  const checking = ref(true)
  const permission = ref<Permission | null>(null)
  const statusError = ref('')
  const lifetime = new AbortController()
  let timer: ReturnType<typeof setTimeout> | undefined

  function stop() {
    clearTimeout(timer)
    lifetime.abort()
  }

  function readRules(body: unknown): RuleSnapshot {
    if (typeof body !== 'object' || body === null || !('revision' in body) || typeof body.revision !== 'number'
      || !Number.isSafeInteger(body.revision) || body.revision < 0 || !('rules' in body)
      || !Array.isArray(body.rules) || !body.rules.every(isAppLayerRule)) {
      throw new Error(t('apps.errors.invalidRules'))
    }
    return { revision: body.revision, rules: body.rules }
  }

  async function request<T>(endpoint: 'status' | 'apps' | 'apps/refresh' | 'rules', options?: RequestInit): Promise<T> {
    const signal = AbortSignal.any([lifetime.signal, AbortSignal.timeout(REQUEST_TIMEOUT)])
    const response = await fetch(`${HELPER_URL}/v1/${endpoint}`, {
      signal, cache: 'no-store', credentials: 'omit', redirect: 'error',
      ...options,
    })
    if (!response.ok) {
      const body: unknown = await response.json().catch(() => null)
      const message = typeof body === 'object' && body !== null && 'error' in body ? body.error : undefined
      if (response.status === 403 && message === 'origin_not_allowed') {
        const state = typeof body === 'object' && body !== null && 'pairing' in body && body.pairing === true ? 'pairing' : 'needs-pairing'
        throw new HelperPermissionError(state, t('apps.errors.permission'))
      }
      if (response.status === 409 && endpoint === 'rules' && options?.method === 'PUT') {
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

  async function poll() {
    if (lifetime.signal.aborted) return
    try {
      const result = await request<HelperStatus>('status')
      if (lifetime.signal.aborted) return
      if (!Number.isSafeInteger(result?.rulesRevision) || result.rulesRevision < 0) throw new Error(t('apps.errors.update'))
      permission.value = null
      status.value = result
      statusError.value = ''
    } catch (error) {
      if (lifetime.signal.aborted) return
      permission.value = error instanceof HelperPermissionError ? error.state : null
      status.value = null
      statusError.value = error instanceof TypeError || (error instanceof DOMException && error.name === 'TimeoutError')
        ? '' : error instanceof Error ? error.message : String(error)
    } finally {
      if (!lifetime.signal.aborted) {
        checking.value = false
        timer = setTimeout(poll, STATUS_INTERVAL)
      }
    }
  }

  onMounted(poll)
  onBeforeUnmount(stop)

  return {
    status: readonly(status), checking: readonly(checking), statusError: readonly(statusError), permission: readonly(permission),
    getApps: () => request<HelperAppsSnapshot>('apps'),
    refreshApps: () => request<HelperAppsSnapshot>('apps/refresh', { method: 'POST' }),
    getRules: async () => readRules(await request('rules')),
    putRules: async (revision: number, rules: readonly AppLayerRule[]) => readRules(await request('rules', {
      method: 'PUT', headers: { 'Content-Type': 'application/json', 'If-Match': `"${revision}"` }, body: JSON.stringify(rules),
    })),
  }
}
