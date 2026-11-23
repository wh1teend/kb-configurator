<script setup lang="ts">
const { toasts, dismiss } = useNotify()
const styles = {
  success: { color: 'alert-success', icon: 'lucide:circle-check' },
  error: { color: 'alert-error', icon: 'lucide:circle-x' },
  info: { color: 'alert-info', icon: 'lucide:info' },
}
</script>

<template>
  <div class="toast toast-end toast-bottom z-40 max-w-full whitespace-normal" aria-live="polite" aria-relevant="additions">
    <div v-for="toast in toasts" :key="toast.id" class="alert flex max-w-sm gap-2" :class="styles[toast.kind].color">
      <Icon :name="styles[toast.kind].icon" class="size-5 shrink-0" aria-hidden="true" />
      <span class="min-w-0 wrap-anywhere">{{ toast.message }}</span>
      <button type="button" class="btn btn-ghost btn-xs btn-square ml-auto" aria-label="Dismiss notification" @click="dismiss(toast.id)">
        <Icon name="lucide:x" class="size-4" aria-hidden="true" />
      </button>
    </div>
  </div>
</template>
