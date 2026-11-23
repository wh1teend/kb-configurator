const HELPER_URL = 'http://127.0.0.1:47613'
const STATUS_INTERVAL = 2000
const REQUEST_TIMEOUT = 3000

export interface HelperApp {
  id: string
  name: string
  path?: string
}

interface HelperAppsSnapshot {
  apps: HelperApp[]
  refreshedAt: string
}

export interface AppLayerRule {
  app: string
  name: string
  layer: number
}

interface HelperStatus {
  version: string
  paused: boolean
  foreground: HelperApp | null
  appsRefreshedAt: string
  keyboards: { vid: number; pid: number; name: string; hostLayers: boolean }[]
}

export function useHelper() {
  const status = shallowRef<HelperStatus | null>(null)
  const checking = ref(true)
  const statusError = ref('')
  const lifetime = new AbortController()
  let timer: ReturnType<typeof setTimeout> | undefined

  function stop() {
    clearTimeout(timer)
    lifetime.abort()
  }

  async function request<T>(endpoint: 'status' | 'apps' | 'apps/refresh' | 'rules', options?: RequestInit): Promise<T> {
    const signal = AbortSignal.any([lifetime.signal, AbortSignal.timeout(REQUEST_TIMEOUT)])
    const response = await fetch(`${HELPER_URL}/v1/${endpoint}`, {
      signal, cache: 'no-store', credentials: 'omit', redirect: 'error',
      ...options,
    })
    if (!response.ok) {
      const body = await response.json().catch(() => null) as { error?: unknown } | null
      throw new Error(typeof body?.error === 'string' ? body.error : `Helper returned HTTP ${response.status}.`)
    }
    return await response.json() as T
  }

  async function poll() {
    if (lifetime.signal.aborted) return
    try {
      const result = await request<HelperStatus>('status')
      if (lifetime.signal.aborted) return
      status.value = result
      statusError.value = ''
    } catch (error) {
      if (lifetime.signal.aborted) return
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
    status: readonly(status), checking: readonly(checking), statusError: readonly(statusError),
    getApps: () => request<HelperAppsSnapshot>('apps'),
    refreshApps: () => request<HelperAppsSnapshot>('apps/refresh', { method: 'POST' }),
    getRules: () => request<AppLayerRule[]>('rules'),
    putRules: (rules: readonly AppLayerRule[]) => request<AppLayerRule[]>('rules', {
      method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(rules),
    }),
  }
}
