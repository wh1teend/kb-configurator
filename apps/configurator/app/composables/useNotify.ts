import { toast } from 'vue-sonner'

const notify = {
  success(message: string) { toast.success(message, { duration: 5000 }) },
  error(message: string) { toast.error(message, { duration: 8000 }) },
  info(message: string) { toast.info(message, { duration: 5000 }) },
}

export function useNotify() {
  return { notify }
}
