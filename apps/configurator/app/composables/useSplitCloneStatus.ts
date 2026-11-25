import { useTimeoutPoll } from '@vueuse/core'
import { shallowRef, watch } from 'vue'
import type { SplitCloneStatus } from '~/lib/protocol/via'

/**
 * Split clone state of the connected USB half, polled once a second while a
 * transfer runs and stopped once its result is known. A new connection starts over.
 */
export function useSplitCloneStatus(paused: () => boolean) {
  const { session, status } = useKeyboard()
  const clone = shallowRef<SplitCloneStatus | null>(null)

  async function refresh() {
    const current = session.value
    if (!current || status.value !== 'connected' || !current.info.bkboot) {
      clone.value = null
      pause()
      return
    }
    // A signed update reboots the keyboard; reading then would only fail.
    if (paused()) return
    let next: SplitCloneStatus | null
    try {
      next = await current.via.getSplitCloneStatus()
    } catch {
      return // transient; the next poll retries
    }
    // A reply from a connection replaced meanwhile must not overwrite or stop the new one.
    if (current !== session.value || status.value !== 'connected' || paused()) return
    clone.value = next
    // The result only changes again after a restart or a new connection.
    if (next?.result !== 'running') pause()
  }

  const { pause, resume } = useTimeoutPoll(refresh, 1000, { immediate: false })

  watch([session, status], () => {
    clone.value = null
    resume()
  }, { immediate: true })

  /** Ask the USB half to run the transfer again, then follow it. */
  async function restart() {
    const current = session.value
    if (!current) return
    await current.via.restartSplitClone()
    resume()
  }

  return { clone, restart }
}
