type Confirmation = {
  title: string
  message?: string
  confirmLabel?: string
  danger?: boolean
  /** Offers "Don't ask again" for this kind of question; once accepted with it, it resolves true without asking. */
  skipKey?: string
}

const queue = shallowRef<(Confirmation & { resolve: (accepted: boolean) => void })[]>([])
const request = computed(() => queue.value[0])

const skipStorageKey = 'bastardkb.confirm.skipped'
const skipped = shallowRef<ReadonlySet<string>>(new Set())
let skippedLoaded = false

function loadSkipped() {
  if (skippedLoaded || typeof window === 'undefined') return
  skippedLoaded = true
  try {
    const stored: unknown = JSON.parse(window.localStorage.getItem(skipStorageKey) ?? '[]')
    if (Array.isArray(stored)) skipped.value = new Set(stored.filter(key => typeof key === 'string'))
  } catch { /* Without storage every question is asked. */ }
}

function saveSkipped(keys: ReadonlySet<string>) {
  skipped.value = keys
  try {
    window.localStorage.setItem(skipStorageKey, JSON.stringify([...keys]))
  } catch { /* The choice still holds for this session. */ }
}

function confirm(options: Confirmation | string) {
  const details = typeof options === 'string' ? { title: options } : options
  loadSkipped()
  if (details.skipKey && skipped.value.has(details.skipKey)) return Promise.resolve(true)
  const { promise, resolve } = Promise.withResolvers<boolean>()
  queue.value = [...queue.value, { ...details, resolve }]
  return promise
}

function answer(accepted: boolean, dontAskAgain = false) {
  const current = request.value
  if (!current) return
  queue.value = queue.value.slice(1)
  if (accepted && dontAskAgain && current.skipKey) saveSkipped(new Set([...skipped.value, current.skipKey]))
  current.resolve(accepted)
}

function cancelAll() {
  const pending = queue.value
  queue.value = []
  for (const item of pending) item.resolve(false)
}

function askAgain() {
  saveSkipped(new Set())
}

export function useConfirm() {
  loadSkipped()
  return { confirm, request, answer, cancelAll, skipped: readonly(skipped), askAgain }
}
