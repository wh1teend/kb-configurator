<script setup lang="ts">
import {
  AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '~/components/ui/alert-dialog'
import { Button } from '~/components/ui/button'

const { t } = useI18n()
const { request, answer, cancelAll } = useConfirm()
let opener: HTMLElement | undefined

function cancel(open: boolean) {
  if (!open) answer(false)
}

function restoreFocus() {
  opener?.focus()
  opener = undefined
}

watch(request, (current, previous) => {
  if (current && !previous && document.activeElement instanceof HTMLElement) opener = document.activeElement
})
onUnmounted(cancelAll)
</script>

<template>
  <AlertDialog :open="!!request" @update:open="cancel">
    <AlertDialogContent @close-auto-focus.prevent="restoreFocus">
      <AlertDialogHeader v-if="request">
        <AlertDialogTitle>{{ request.title }}</AlertDialogTitle>
        <AlertDialogDescription :class="{ 'sr-only': !request.message }">
          {{ request.message ?? request.title }}
        </AlertDialogDescription>
      </AlertDialogHeader>
      <AlertDialogFooter>
        <AlertDialogCancel>{{ t('common.cancel') }}</AlertDialogCancel>
        <Button type="button" :variant="request?.danger ? 'destructive' : 'default'" @click="answer(true)">
          {{ request?.confirmLabel ?? t('common.confirm') }}
        </Button>
      </AlertDialogFooter>
    </AlertDialogContent>
  </AlertDialog>
</template>
