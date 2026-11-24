<script setup lang="ts">
import { useEventListener } from '@vueuse/core'
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList, CommandShortcut } from '~/components/ui/command'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '~/components/ui/dialog'
import type { WorkbenchCommand } from '~/composables/useCommands'

const { t, locale, setLocale } = useI18n()
const { open, groups, register } = useCommands()
const { session } = useKeyboard()
const router = useRouter()
const navigation = useWorkbenchNavigation()

register(() => {
  const commands: WorkbenchCommand[] = []
  for (const { id, links } of navigation.value) {
    if (id === 'keyboard' && !session.value) continue
    for (const link of links) {
      commands.push({
        id: `navigate:${link.id}`, group: 'navigation', label: link.label,
        keywords: [link.id, link.to], disabled: 'unavailable' in link && !!link.unavailable,
        run: () => router.push(link.to),
      })
    }
  }
  if (session.value) {
    const tabs = [
      { tab: 'keys', label: t('shell.commands.keys') },
      { tab: 'combos', label: t('shell.nav.combos'), argos: true },
      { tab: 'macros', label: t('shell.nav.macros') },
      { tab: 'tapdance', label: t('shell.nav.actions'), argos: true },
      { tab: 'text', label: t('shell.commands.text') },
    ]
    for (const { tab, label, argos } of tabs) {
      commands.push({
        id: `tab:${tab}`, group: 'navigation', label, keywords: [tab, 'keymap'],
        disabled: !!argos && !session.value.argos,
        run: () => router.push({ path: '/keymap', query: { tab: tab === 'keys' ? undefined : tab } }),
      })
    }
  } else {
    commands.push({ id: 'navigate:connect', group: 'navigation', label: t('shell.commands.connect'), run: () => router.push('/') })
  }
  for (const language of ['en', 'ru'] as const) {
    commands.push({
      id: `language:${language}`, group: 'language', label: t(`shell.commands.${language}`),
      keywords: [language, language === 'en' ? 'English' : 'Русский'], disabled: locale.value === language,
      run: () => setLocale(language),
    })
  }
  return commands
})

let opener: HTMLElement | null = null
watch(open, (shown) => {
  if (shown && document.activeElement instanceof HTMLElement) opener = document.activeElement
}, { flush: 'sync' })

function restoreFocus(event: Event) {
  event.preventDefault()
  if (opener?.isConnected) opener.focus({ preventScroll: true })
  opener = null
}

useEventListener('keydown', (event: KeyboardEvent) => {
  if (event.defaultPrevented || event.isComposing || event.altKey || event.shiftKey
    || !(event.metaKey || event.ctrlKey) || (event.code !== 'KeyK' && event.key.toLowerCase() !== 'k')) return
  if (!open.value && document.querySelector('[data-state="open"]:is([role="dialog"], [role="alertdialog"])')) return
  event.preventDefault()
  if (!event.repeat) open.value = !open.value
})

async function execute(command: WorkbenchCommand) {
  if (command.disabled) return
  open.value = false
  await command.run()
}
</script>

<template>
  <Dialog v-model:open="open">
    <DialogContent
      class="top-[min(18dvh,9rem)] translate-y-0 gap-0 overflow-hidden border border-border p-0 motion-reduce:animate-none sm:max-w-xl"
      :show-close-button="false"
      @close-auto-focus="restoreFocus"
    >
      <DialogHeader class="border-b px-4 py-3 text-left">
        <DialogTitle>{{ t('shell.commands.title') }}</DialogTitle>
        <DialogDescription class="sr-only">{{ t('shell.commands.description') }}</DialogDescription>
      </DialogHeader>
      <Command class="rounded-none!">
        <CommandInput :placeholder="t('shell.commands.search')" :aria-label="t('shell.commands.search')" />
        <CommandList class="max-h-[min(28rem,57dvh)]">
          <CommandEmpty>{{ t('shell.commands.empty') }}</CommandEmpty>
          <CommandGroup v-for="group in groups" :key="group.id" :heading="t(`shell.commands.group.${group.id}`)">
            <CommandItem
              v-for="command in group.commands"
              :key="command.id"
              :value="command.id"
              :search-text="[command.label, ...(command.keywords ?? [])].join(' ')"
              :disabled="command.disabled"
              class="gap-4 data-highlighted:bg-accent"
              @select="execute(command)"
            >
              <span class="min-w-0 wrap-anywhere">{{ command.label }}</span>
              <CommandShortcut v-if="command.shortcut" class="shrink-0 font-mono">{{ command.shortcut }}</CommandShortcut>
            </CommandItem>
          </CommandGroup>
        </CommandList>
      </Command>
    </DialogContent>
  </Dialog>
</template>
