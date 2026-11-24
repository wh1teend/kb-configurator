<script setup lang="ts">
import { SearchIcon } from '@lucide/vue'
import { Button } from '~/components/ui/button'

const props = defineProps<{ compact?: boolean }>()
const { t } = useI18n()
const { open } = useCommands()
const shortcut = import.meta.client && /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘K' : 'Ctrl+K'
</script>

<template>
  <Button
    type="button"
    variant="outline"
    :size="props.compact ? 'icon-sm' : 'sm'"
    :class="{ 'w-full justify-start': !props.compact }"
    :aria-label="t('shell.commands.title')"
    :title="props.compact ? t('shell.commands.title') : undefined"
    aria-haspopup="dialog"
    aria-keyshortcuts="Meta+K Control+K"
    @click="open = true"
  >
    <SearchIcon data-icon="inline-start" aria-hidden="true" />
    <span v-if="!props.compact" class="min-w-0 truncate">{{ t('shell.commands.title') }}</span>
    <kbd v-if="!props.compact" class="ml-auto text-xs text-muted-foreground" aria-hidden="true">{{ shortcut }}</kbd>
  </Button>
</template>
