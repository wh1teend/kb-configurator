import { ref, shallowRef, watch } from 'vue'
import { useTextSlots } from './useTextSlots'
import type { KeyboardSession } from '~/lib/protocol/session'
import type { TextSlotUsage } from '~/lib/textSlotAllocation'

export function useTextAssignmentInventory(
  active: () => boolean,
  revision: () => number,
  layerCount: () => number,
  inspect: (isCurrent: () => boolean) => Promise<TextSlotUsage>,
) {
  const { session, status } = useKeyboard()
  const { cache, load } = useTextSlots()
  const slots = shallowRef<TextSlotUsage>()
  const problem = shallowRef<{ cause: unknown }>()
  const loading = ref(false)
  let fresh: { board: KeyboardSession; revision: number; layerCount: number } | undefined

  watch([active, session, status, revision, layerCount], async ([visible, board, connection, generation, count], _, onCleanup) => {
    if (!visible || !board?.textSlots || connection !== 'connected' || !count) {
      loading.value = false
      return
    }
    if (fresh?.board === board && fresh.revision === generation && fresh.layerCount === count) return
    let current = true
    onCleanup(() => { current = false })
    problem.value = undefined
    loading.value = true
    try {
      await load(undefined, () => current)
      if (!current) return
      const state = cache.value
      if (!state?.info || state.texts.size !== state.info.slotCount) {
        problem.value = { cause: state?.error }
        return
      }
      const usage = await inspect(() => current)
      if (current) {
        slots.value = usage
        fresh = { board, revision: generation, layerCount: count }
      }
    } catch (cause) {
      if (current) problem.value = { cause }
    } finally {
      if (current) loading.value = false
    }
  }, { immediate: true })
  return { cache, loading, problem, slots }
}
