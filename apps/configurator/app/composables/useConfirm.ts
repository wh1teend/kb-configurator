type Confirmation = {
  title: string
  message?: string
  confirmLabel?: string
  danger?: boolean
}

const queue = shallowRef<(Confirmation & { resolve: (accepted: boolean) => void })[]>([])
const request = computed(() => queue.value[0])

function confirm(options: Confirmation | string) {
  const { promise, resolve } = Promise.withResolvers<boolean>()
  const details = typeof options === 'string' ? { title: options } : options
  queue.value = [...queue.value, { ...details, resolve }]
  return promise
}

function answer(accepted: boolean) {
  const current = request.value
  if (!current) return
  queue.value = queue.value.slice(1)
  current.resolve(accepted)
}

function cancelAll() {
  const pending = queue.value
  queue.value = []
  for (const item of pending) item.resolve(false)
}

export function useConfirm() {
  return { confirm, request, answer, cancelAll }
}
