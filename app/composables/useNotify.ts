type ToastKind = 'success' | 'error' | 'info'

const toasts = shallowRef<{ id: number; kind: ToastKind; message: string }[]>([])
let nextId = 0

function dismiss(id: number) {
  toasts.value = toasts.value.filter(toast => toast.id !== id)
}

function add(kind: ToastKind, message: string) {
  const id = ++nextId
  toasts.value = [...toasts.value, { id, kind, message }]
  setTimeout(() => dismiss(id), kind === 'error' ? 8000 : 5000)
}

export function useNotify() {
  return {
    toasts: readonly(toasts),
    dismiss,
    notify: {
      success: (message: string) => add('success', message),
      error: (message: string) => add('error', message),
      info: (message: string) => add('info', message),
    },
  }
}
