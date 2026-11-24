<script setup lang="ts">
import { MousePointer2 } from '@lucide/vue'
import SettingsTrackball from '~/components/settings/SettingsTrackball.vue'
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '~/components/ui/empty'

const { session, status } = useKeyboard()
const { t } = useI18n()
const editor = useTemplateRef<InstanceType<typeof SettingsTrackball>>('editor')
const modesId = 'pointer-modes'

const { register } = useCommands()
register(() => [{
  id: 'pointer.modes',
  group: 'navigation',
  label: t('settings.pointer.openModes'),
  keywords: [t('settings.pointer.title'), t('settings.pointer.trackball'), t('settings.pointer.trackpad'), 'DPI'],
  disabled: status.value !== 'connected' || !session.value?.pointer,
  run: () => navigateTo({ path: '/pointer', hash: `#${modesId}` }),
}])

onBeforeRouteLeave(async () => {
  await editor.value?.flushWrites()
})
</script>

<template>
  <div v-if="session" class="mx-auto flex w-full max-w-5xl min-w-0 flex-col gap-6 pb-4">
    <header class="flex flex-col gap-2">
      <h1 class="text-2xl font-semibold text-balance">{{ t('settings.pointer.title') }}</h1>
      <p class="max-w-prose text-sm text-pretty text-muted-foreground">{{ t('settings.pointer.description') }}</p>
    </header>
    <SettingsTrackball v-if="session.pointer" ref="editor" :modes-id="modesId" />
    <Empty v-else class="border border-border">
      <EmptyHeader>
        <EmptyMedia variant="icon"><MousePointer2 aria-hidden="true" /></EmptyMedia>
        <EmptyTitle><h2>{{ t('settings.pointer.unavailable') }}</h2></EmptyTitle>
        <EmptyDescription>{{ t('settings.pointer.unavailableDescription') }}</EmptyDescription>
      </EmptyHeader>
    </Empty>
  </div>
</template>
