<script setup lang="ts">
import {
  AlignLeftIcon, AppWindowIcon, CirclePlayIcon, CombineIcon, KeyboardIcon, PaletteIcon,
  PanelLeftCloseIcon, PanelLeftOpenIcon, PanelsTopLeftIcon, SettingsIcon, ToyBrickIcon, UnplugIcon, XIcon,
} from '@lucide/vue'
import AppKeyboardInfo from './AppKeyboardInfo.vue'
import AppLanguageSwitch from './AppLanguageSwitch.vue'
import { Button } from '~/components/ui/button'
import { Sidebar, SidebarContent, SidebarFooter, SidebarHeader, SidebarMenu, SidebarMenuButton, SidebarMenuItem, useSidebar } from '~/components/ui/sidebar'
import { cn } from '~/lib/utils'

const props = defineProps<{ recovering: boolean }>()
const { session, definition, disconnect } = useKeyboard()
const route = useRoute()
const { t } = useI18n()
const { state, isMobile, setOpenMobile, toggleSidebar } = useSidebar()
const compact = computed(() => !isMobile.value && state.value === 'collapsed')
const toggleLabel = computed(() => t(isMobile.value ? 'common.close' : compact.value ? 'shell.expand' : 'shell.collapse'))
const disconnecting = ref(false)

const links = computed(() => {
  const argosRequired = session.value?.argos ? undefined : t('shell.unavailable.argos')
  const noRgb = session.value?.info.profile?.matrixLedCount === 0 ? t('shell.unavailable.rgb') : undefined
  return [
    { label: t('shell.nav.keymap'), to: '/keymap', icon: KeyboardIcon },
    { label: t('shell.nav.combos'), to: '/combos', icon: CombineIcon, unavailable: argosRequired },
    { label: t('shell.nav.macros'), to: '/macros', icon: AlignLeftIcon },
    { label: t('shell.nav.apps'), to: '/apps', icon: AppWindowIcon },
    { label: t('shell.nav.settings'), to: '/settings', icon: SettingsIcon },
    { label: t('shell.nav.rgb'), to: '/rgb', icon: PaletteIcon, unavailable: noRgb },
    { label: t('shell.nav.actions'), to: '/key-actions', icon: ToyBrickIcon, unavailable: argosRequired },
    { label: t('shell.nav.test'), to: '/test', icon: CirclePlayIcon },
    { label: t('shell.nav.design'), to: '/design', icon: PanelsTopLeftIcon },
  ]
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
      <div v-else-if="!compact" class="flex flex-col">
        <p class="font-semibold">Charybdis</p>
        <p class="text-xs text-muted-foreground">{{ t('shell.configurator') }}</p>
      </div>
    </SidebarHeader>

    <SidebarContent class="p-2">
      <nav :aria-label="t('shell.navigation')">
        <SidebarMenu>
          <SidebarMenuItem v-for="link in links" :key="link.to">
            <SidebarMenuButton v-if="link.unavailable" as-child>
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
              :is-active="route.path === link.to"
              :tooltip="link.label"
            >
              <NuxtLink :to="link.to" :aria-label="link.label" @click="setOpenMobile(false)">
                <component :is="link.icon" aria-hidden="true" />
                <span>{{ link.label }}</span>
              </NuxtLink>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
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
