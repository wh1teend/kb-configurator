import type { PointerModeInfo } from '~/lib/protocol/pointer'

export function useSettingWrites(blocked: Readonly<Ref<boolean>>) {
  const { session } = useKeyboard()
  const { notify } = useNotify()
  const { t } = useI18n()
  const pending = reactive(new Set<string>())
  const scheduled = new Map<string, { timer: ReturnType<typeof setTimeout>; run: () => void; rollback: () => void }>()
  let queue = Promise.resolve()

  function change<T, K extends keyof T>(id: string, target: T, key: K, value: T[K], write: () => Promise<void>, debounce = false) {
    const current = session.value
    if (blocked.value || !current || pending.has(id) || target[key] === value) return
    const old = scheduled.get(id)
    const previous = target[key]
    const rollback = old?.rollback ?? (() => { target[key] = previous })
    target[key] = value
    const run = () => {
      const batch = scheduled.get(id)
      if (batch) clearTimeout(batch.timer)
      scheduled.delete(id)
      pending.add(id)
      queue = queue.then(async () => {
        try {
          if (session.value === current) await write()
          else rollback()
        } catch (error) {
          rollback()
          if (session.value === current) notify.error(t('settings.saveError', { error: error instanceof Error ? error.message : String(error) }))
        } finally {
          pending.delete(id)
        }
      })
    }
    if (old) clearTimeout(old.timer)
    if (debounce) scheduled.set(id, { timer: setTimeout(run, 160), run, rollback })
    else run()
  }

  function flushWrites() {
    for (const { run } of scheduled.values()) run()
    return queue
  }

  function changeDpi(index: number, mode: PointerModeInfo, value: number) {
    const pointer = session.value?.pointer
    if (pointer) change(`${index}:dpi`, mode, 'dpi', value, () => pointer.setDpi(index, value), true)
  }

  return { change, changeDpi, flushWrites, pending }
}
