<script setup lang="ts">
import { PanelLeftCloseIcon, PanelLeftOpenIcon, UnplugIcon, XIcon } from '@lucide/vue'
import AppCommandButton from './AppCommandButton.vue'
import AppKeyboardInfo from './AppKeyboardInfo.vue'
import AppLogo from './AppLogo.vue'
import AppLanguageSwitch from './AppLanguageSwitch.vue'
import { Button } from '~/components/ui/button'
import { Sidebar, SidebarContent, SidebarFooter, SidebarGroup, SidebarGroupLabel, SidebarHeader, SidebarMenu, SidebarMenuButton, SidebarMenuItem, useSidebar } from '~/components/ui/sidebar'
import { cn } from '~/lib/utils'

const props = defineProps<{ recovering: boolean }>()
const { session, definition, disconnect } = useKeyboard()
const route = useRoute()
const { t } = useI18n()
const { state, isMobile, setOpenMobile, toggleSidebar } = useSidebar()
const compact = computed(() => !isMobile.value && state.value === 'collapsed')
const toggleLabel = computed(() => t(isMobile.value ? 'common.close' : compact.value ? 'shell.expand' : 'shell.collapse'))
const disconnecting = ref(false)

const groups = useWorkbenchNavigation()
const activeId = computed(() => {
  if (['/combos', '/macros', '/key-actions'].includes(route.path)) return 'keymap'
  return route.path.slice(1)
})

async function disconnectKeyboard() {
  if (props.recovering || disconnecting.value) return
  disconnecting.value = true
  try {
    await disconnect()
  } finally {
    disconnecting.value = false
  }
}
</script>

<template>
  <Sidebar
    collapsible="icon"
    :mobile-title="t('shell.sidebarTitle')"
    :mobile-description="t('shell.sidebarDescription')"
  >
    <SidebarHeader :class="cn('items-center border-b border-sidebar-border', compact ? 'flex-col' : 'min-h-16 flex-row')">
      <Button
        type="button"
        variant="ghost"
        size="icon"
        class="shrink-0"
        :aria-label="toggleLabel"
        :title="toggleLabel"
        @click="toggleSidebar"
      >
        <component :is="isMobile ? XIcon : compact ? PanelLeftOpenIcon : PanelLeftCloseIcon" aria-hidden="true" />
      </Button>
      <AppKeyboardInfo v-if="session && definition" :collapsed="compact" />
      <div v-else-if="!compact" class="flex items-center gap-2.5">
        <AppLogo class="size-8 shrink-0" />
        <div class="flex flex-col">
          <p class="font-semibold">BastardKB</p>
          <p class="text-xs text-muted-foreground">{{ t('shell.configurator') }}</p>
        </div>
      </div>
    </SidebarHeader>

    <SidebarContent>
      <div v-if="!isMobile" class="px-2 pt-2">
        <AppCommandButton :compact="compact" />
      </div>
      <nav :aria-label="t('shell.navigation')" class="flex flex-col gap-1">
        <SidebarGroup v-for="group in groups" :key="group.id">
          <SidebarGroupLabel>{{ t(`shell.group.${group.id}`) }}</SidebarGroupLabel>
          <SidebarMenu>
            <SidebarMenuItem v-for="link in group.links" :key="link.id">
              <SidebarMenuButton v-if="'unavailable' in link && link.unavailable" as-child>
                <span
                  role="link"
                  aria-disabled="true"
                  tabindex="0"
                  :aria-label="t('shell.unavailable.label', { page: link.label, reason: link.unavailable })"
                  :title="link.unavailable"
                  class="pointer-events-auto!"
                >
                  <component :is="link.icon" aria-hidden="true" />
                  <span>{{ link.label }}</span>
                </span>
              </SidebarMenuButton>
              <SidebarMenuButton
                v-else
                as-child
                :is-active="activeId === link.id"
                :tooltip="link.label"
                class="data-active:text-sidebar-primary"
              >
                <NuxtLink :to="link.to" :aria-label="link.label" @click="setOpenMobile(false)">
                  <component :is="link.icon" aria-hidden="true" />
                  <span>{{ link.label }}</span>
                </NuxtLink>
              </SidebarMenuButton>
            </SidebarMenuItem>
          </SidebarMenu>
        </SidebarGroup>
      </nav>
    </SidebarContent>

    <SidebarFooter :class="cn('items-center border-t border-sidebar-border', compact ? 'flex-col' : 'flex-row justify-between')">
      <AppLanguageSwitch :compact="compact" />
      <Button
        type="button"
        variant="ghost"
        :size="compact ? 'icon' : 'sm'"
        :disabled="recovering || disconnecting"
        :aria-label="t('shell.disconnect')"
        :title="compact ? t('shell.disconnect') : undefined"
        @click="disconnectKeyboard"
      >
        <UnplugIcon data-icon="inline-start" aria-hidden="true" />
        <span v-if="!compact">{{ t('shell.disconnect') }}</span>
      </Button>
    </SidebarFooter>
  </Sidebar>
</template>
