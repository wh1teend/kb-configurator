<script setup lang="ts">
import {
  AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '~/components/ui/alert-dialog'
import { Button } from '~/components/ui/button'
import { Checkbox } from '~/components/ui/checkbox'
import { Field, FieldLabel } from '~/components/ui/field'

const { t } = useI18n()
const { request, answer, cancelAll, skipped, askAgain } = useConfirm()
const dontAskAgain = ref(false)
const dontAskId = useId()
let opener: HTMLElement | undefined

function cancel(open: boolean) {
  if (!open) answer(false)
}

function restoreFocus() {
  opener?.focus()
  opener = undefined
}

watch(request, (current, previous) => {
  dontAskAgain.value = false
  if (current && !previous && document.activeElement instanceof HTMLElement) opener = document.activeElement
})
onUnmounted(cancelAll)

useCommands().register(() => skipped.value.size ? [{
  id: 'confirm.ask-again', group: 'actions', label: t('common.askAgain'), run: askAgain,
}] : [])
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
      <Field v-if="request?.skipKey" orientation="horizontal" class="items-center gap-2">
        <Checkbox :id="dontAskId" v-model="dontAskAgain" />
        <FieldLabel :for="dontAskId" class="font-normal">{{ t('common.dontAskAgain') }}</FieldLabel>
      </Field>
      <AlertDialogFooter>
        <AlertDialogCancel>{{ t('common.cancel') }}</AlertDialogCancel>
        <Button type="button" :variant="request?.danger ? 'destructive' : 'default'" @click="answer(true, dontAskAgain)">
          {{ request?.confirmLabel ?? t('common.confirm') }}
        </Button>
      </AlertDialogFooter>
    </AlertDialogContent>
  </AlertDialog>
</template>
