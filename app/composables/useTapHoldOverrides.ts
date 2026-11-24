import { computed, reactive, shallowReactive } from 'vue'
import type { LayoutKey } from '~/lib/keyboards'
import type { KeyboardSession } from '~/lib/protocol/session'
import { TapHoldFeature, type TapHoldInfo, type TapHoldKey } from '~/lib/protocol/tapHold'

const keyFeatures = TapHoldFeature.TappingTerm | TapHoldFeature.PermissiveHold
  | TapHoldFeature.HoldOnOtherKeyPress | TapHoldFeature.ChordalHold

type Cache = ReturnType<typeof createCache>
const caches = shallowReactive(new WeakMap<KeyboardSession, Cache>())

function createCache(client: NonNullable<KeyboardSession['tapHold']>) {
  const state = reactive({
    info: null as TapHoldInfo | null,
    overrides: new Set<string>(),
    saving: false,
  })
  const loaded = new Map<string, TapHoldKey>()
  const requests = new Map<string, Promise<TapHoldKey>>()
  let infoRequest: Promise<TapHoldInfo> | undefined

  function remember(id: string, key: TapHoldKey) {
    loaded.set(id, key)
    if (key.tappingTerm || key.permissiveHold !== 'inherit' || key.holdOnOtherKeyPress !== 'inherit' || key.chordalHold !== 'inherit') {
      state.overrides.add(id)
    } else {
      state.overrides.delete(id)
    }
  }

  function getInfo() {
    return infoRequest ??= client.info().then(info => (state.info = info)).catch((error) => {
      infoRequest = undefined
      throw error
    })
  }

  function getKey(row: number, col: number) {
    const id = `${row},${col}`
    const key = loaded.get(id)
    if (key) return Promise.resolve(key)
    let request = requests.get(id)
    if (!request) {
      request = client.getKey(row, col).then((key) => {
        remember(id, key)
        return key
      }).finally(() => requests.delete(id))
      requests.set(id, request)
    }
    return request
  }

  async function setKey(row: number, col: number, key: TapHoldKey) {
    state.saving = true
    try {
      await client.setKey(row, col, key)
      remember(`${row},${col}`, key)
    } finally {
      state.saving = false
    }
  }

  return { state, getInfo, getKey, setKey }
}

function supportsKeys(info: TapHoldInfo) {
  return !!(info.supported & keyFeatures)
}

function inMatrix(info: TapHoldInfo, row: number, col: number) {
  return supportsKeys(info) && row >= 0 && col >= 0 && row < info.rows && col < info.cols
}

export function useTapHoldOverrides() {
  const { session, status } = useKeyboard()
  const cache = computed(() => {
    const current = session.value
    if (!current?.tapHold || status.value !== 'connected') return null
    let state = caches.get(current)
    if (!state) {
      state = createCache(current.tapHold)
      caches.set(current, state)
    }
    return state
  })
  const state = computed(() => cache.value?.state)
  const available = computed(() => !!cache.value && (!state.value?.info || supportsKeys(state.value.info)))

  async function load(keys: readonly Pick<LayoutKey, 'row' | 'col'>[], shouldContinue: () => boolean) {
    const current = cache.value
    if (!current) return
    const info = await current.getInfo()
    if (!supportsKeys(info)) return
    for (const { row, col } of keys) {
      if (cache.value !== current || !shouldContinue()) return
      if (inMatrix(info, row, col)) await current.getKey(row, col)
    }
  }

  async function read(row: number, col: number) {
    const current = cache.value
    if (!current) return
    const info = await current.getInfo()
    if (cache.value === current && inMatrix(info, row, col)) return current.getKey(row, col)
  }

  async function save(row: number, col: number, key: TapHoldKey) {
    const current = cache.value
    if (!current || current.state.saving || !current.state.info || !inMatrix(current.state.info, row, col)) return false
    await current.setKey(row, col, key)
    return cache.value === current
  }

  function invalidate() {
    if (session.value) caches.delete(session.value)
  }

  return { state, available, load, read, save, invalidate }
}
