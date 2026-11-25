import { afterEach, expect, it, vi } from 'vitest'
import { effectScope, nextTick, ref, shallowRef } from 'vue'
import type { KeyboardSession } from '~/lib/protocol/session'
import type { SplitCloneStatus } from '~/lib/protocol/via'
import { useSplitCloneStatus } from './useSplitCloneStatus'

const sending = (sent: number): SplitCloneStatus => ({ phase: 'send', result: 'running', ownVersion: 10, peerVersion: 9, sent, total: 1000 })

function board(read: () => Promise<SplitCloneStatus | null>) {
  return { info: { bkboot: true }, via: { getSplitCloneStatus: vi.fn(read), restartSplitClone: vi.fn() } } as unknown as KeyboardSession
}

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

it('ignores a late reply from a replaced connection and keeps polling the new one', async () => {
  vi.useFakeTimers()
  const oldRead = Promise.withResolvers<SplitCloneStatus>()
  const old = board(() => oldRead.promise)
  const next = board(async () => sending(500))
  const session = shallowRef<KeyboardSession | null>(old)
  const status = ref('connected')
  vi.stubGlobal('useKeyboard', () => ({ session, status }))
  const scope = effectScope()
  const { clone } = scope.run(() => useSplitCloneStatus(() => false))!

  await vi.advanceTimersByTimeAsync(1000)
  expect(old.via.getSplitCloneStatus).toHaveBeenCalledTimes(1)
  // The keyboard reconnects while the old read is still in flight; then the old read finishes.
  session.value = next
  await nextTick()
  oldRead.resolve({ phase: 'end', result: 'done', ownVersion: 9, peerVersion: 9, sent: 0, total: 0 })
  await vi.advanceTimersByTimeAsync(0)
  expect(clone.value).toBeNull()

  await vi.advanceTimersByTimeAsync(1000)
  expect(clone.value).toEqual(sending(500))
  await vi.advanceTimersByTimeAsync(1000)
  expect(next.via.getSplitCloneStatus).toHaveBeenCalledTimes(2)
  scope.stop()
})
