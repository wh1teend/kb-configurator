import { ref, watch, type Ref } from 'vue'
import { readStoredMacroCount } from '~/lib/storedMacros'
import type { KeyboardSession } from '~/lib/protocol/session'

export function usePickerMacroCount(session: Readonly<Ref<KeyboardSession | null>>, demand: () => boolean) {
  const count = ref<number>()
  const failed = ref(false)
  let owner: KeyboardSession | null = null
  watch([session, demand], async ([keyboard, requested], _, onCleanup) => {
    if (owner !== keyboard) {
      owner = keyboard
      count.value = undefined
      failed.value = false
    }
    if (!keyboard || !requested || count.value !== undefined) return
    let current = true
    onCleanup(() => { current = false })
    failed.value = false
    try {
      const result = await readStoredMacroCount(keyboard)
      if (current) count.value = result
    } catch {
      if (current) failed.value = true
    }
  }, { immediate: true })
  return { count, failed }
}
