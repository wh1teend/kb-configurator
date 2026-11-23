<script setup lang="ts">
const { request, answer, cancelAll } = useConfirm()
const dialog = useTemplateRef<HTMLDialogElement>('dialog')
const titleId = useId()
const messageId = useId()

watch([request, dialog], ([current, element]) => {
  if (!element) return
  if (element.open) element.close()
  if (current) element.showModal()
}, { flush: 'post' })

onUnmounted(cancelAll)
</script>

<template>
  <dialog
    ref="dialog"
    class="modal"
    :aria-labelledby="titleId"
    :aria-describedby="request?.message ? messageId : undefined"
    @cancel.prevent="answer(false)"
  >
    <div v-if="request" class="modal-box">
      <h2 :id="titleId" class="text-lg font-bold text-balance">{{ request.title }}</h2>
      <p v-if="request.message" :id="messageId" class="mt-2 text-sm text-pretty">{{ request.message }}</p>
      <div class="modal-action">
        <button type="button" class="btn" autofocus @click="answer(false)">Cancel</button>
        <button type="button" class="btn" :class="request.danger ? 'btn-error' : 'btn-primary'" @click="answer(true)">
          {{ request.confirmLabel ?? 'Confirm' }}
        </button>
      </div>
    </div>
  </dialog>
</template>
