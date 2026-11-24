import type { KeyboardSession } from '~/lib/protocol/session'
import { computed, reactive, shallowReactive } from 'vue'
import type { TextSlotsInfo } from '~/lib/protocol/textSlots'

type SlotCache = {
  info: TextSlotsInfo | null
  texts: Map<number, string>
  pending: Map<number, Promise<string>>
  error: string
  saving: number | null
}

const caches = shallowReactive(new WeakMap<KeyboardSession, SlotCache>())
const pendingInfo = new WeakMap<SlotCache, Promise<TextSlotsInfo>>()

export function useTextSlots() {
  const { session, status } = useKeyboard()
  const cache = computed(() => {
    const current = session.value
    if (!current?.textSlots || status.value === 'disconnected') return null
    let state = caches.get(current)
    if (!state) {
      state = reactive<SlotCache>({ info: null, texts: new Map(), pending: new Map(), error: '', saving: null })
      caches.set(current, state)
    }
    return state
  })

  async function load(slots?: Iterable<number>, shouldContinue: () => boolean = () => true) {
    const current = session.value
    const state = cache.value
    const client = current?.textSlots
    const isCurrent = () => session.value === current && cache.value === state && status.value === 'connected' && shouldContinue()
    if (!state || !client || !isCurrent()) return
    state.error = ''
    try {
      let info = state.info
      if (!info) {
        let request = pendingInfo.get(state)
        if (!request) {
          request = client.info().then(info => (state.info = info)).finally(() => pendingInfo.delete(state))
          pendingInfo.set(state, request)
        }
        info = await request
      }
      const count = info.slotCount
      const read = async (slot: number) => {
        if (slot < 0 || slot >= count || state.texts.has(slot)) return
        let request = state.pending.get(slot)
        if (!request) {
          request = client.read(slot).then(text => {
            state.texts.set(slot, text)
            return text
          }).finally(() => state.pending.delete(slot))
          state.pending.set(slot, request)
        }
        await request
      }
      if (slots === undefined) {
        if (state.texts.size === count) return
        for (let slot = 0; slot < count && isCurrent(); slot++) await read(slot)
      } else {
        for (const slot of slots) {
          if (!isCurrent()) break
          await read(slot)
        }
      }
    } catch (error) {
      if (isCurrent()) state.error = error instanceof Error ? error.message : String(error)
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
