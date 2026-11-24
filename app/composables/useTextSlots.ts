import type { KeyboardSession } from '~/lib/protocol/session'
import type { TextSlotsInfo } from '~/lib/protocol/textSlots'

type SlotCache = {
  info: TextSlotsInfo | null
  texts: Map<number, string>
  loading: boolean
  error: string
  saving: number | null
}

const caches = shallowReactive(new WeakMap<KeyboardSession, SlotCache>())
const pendingLoads = new WeakMap<SlotCache, Promise<void>>()

export function useTextSlots() {
  const { session, status } = useKeyboard()
  const cache = computed(() => {
    const current = session.value
    if (!current?.textSlots || status.value === 'disconnected') return null
    let state = caches.get(current)
    if (!state) {
      state = reactive<SlotCache>({ info: null, texts: new Map(), loading: false, error: '', saving: null })
      caches.set(current, state)
    }
    return state
  })

  async function load() {
    const current = session.value
    const state = cache.value
    const client = current?.textSlots
    if (!state || !client || status.value !== 'connected') return
    const pending = pendingLoads.get(state)
    if (pending) return pending
    if (state.info && state.texts.size === state.info.slotCount) return
    const request = (async () => {
      state.loading = true
      state.error = ''
      try {
        const info = state.info ?? await client.info()
        if (session.value !== current) return
        state.info = info
        for (let slot = 0; slot < info.slotCount; slot++) {
          if (session.value !== current || status.value !== 'connected') return
          if (!state.texts.has(slot)) state.texts.set(slot, await client.read(slot))
        }
      } catch (error) {
        if (session.value === current) state.error = error instanceof Error ? error.message : String(error)
      } finally {
        state.loading = false
      }
    })()
    pendingLoads.set(state, request)
    try {
      await request
    } finally {
      pendingLoads.delete(state)
    }
  }

  async function save(slot: number, text: string) {
    const current = session.value
    const state = cache.value
    const client = current?.textSlots
    if (!state || !client || state.saving !== null || !state.texts.has(slot) || status.value !== 'connected') {
      throw new Error('The text slot is not ready to save.')
    }
    state.saving = slot
    const isCurrent = () => session.value === current && cache.value === state
    try {
      await client.write(slot, text)
      // Replace this cached value only after the keyboard acknowledges the write.
      if (isCurrent()) state.texts.set(slot, text)
    } finally {
      try {
        if (isCurrent() && status.value === 'connected') {
          const info = await client.info()
          if (isCurrent()) state.info = info
        }
      } catch {
        // Preserve the write's result; do not display a stale free-space reading.
        if (isCurrent() && state.info) state.info = { ...state.info, heapFree: undefined }
      }
      state.saving = null
    }
  }

  function invalidate() {
    if (session.value) caches.delete(session.value)
  }

  return { cache, load, save, invalidate }
}
