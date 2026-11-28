/**
 * Runs tasks one after another. Each task belongs to the owner current when it was queued (e.g. the
 * keyboard session) and resolves false without running if another owner is current by its turn.
 */
export function createOwnedQueue<Owner>(current: () => Owner) {
  let tail: Promise<unknown> = Promise.resolve()
  return (task: () => Promise<boolean>): Promise<boolean> => {
    const owner = current()
    const run = tail.then(() => current() === owner ? task() : false)
    tail = run.catch(() => undefined)
    return run
  }
}
