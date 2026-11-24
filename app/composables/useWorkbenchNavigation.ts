import {
  AppWindowIcon, CirclePlayIcon, CpuIcon, KeyboardIcon, MouseIcon, PaletteIcon, PanelsTopLeftIcon, SettingsIcon,
} from '@lucide/vue'

export function useWorkbenchNavigation() {
  const { t } = useI18n()
  const { session } = useKeyboard()

  return computed(() => [
    { id: 'keyboard', links: [
      { id: 'keymap', to: '/keymap', label: t('shell.nav.keymap'), icon: KeyboardIcon },
      { id: 'rgb', to: '/rgb', label: t('shell.nav.rgb'), icon: PaletteIcon,
        unavailable: session.value?.info.profile?.matrixLedCount === 0 ? t('shell.unavailable.rgb') : undefined },
      { id: 'pointer', to: '/pointer', label: t('shell.nav.pointer'), icon: MouseIcon },
      { id: 'settings', to: '/settings', label: t('shell.nav.settings'), icon: SettingsIcon },
      { id: 'test', to: '/test', label: t('shell.nav.test'), icon: CirclePlayIcon },
    ] },
    { id: 'computer', links: [{ id: 'apps', to: '/apps', label: t('shell.nav.apps'), icon: AppWindowIcon }] },
    { id: 'tools', links: [
      { id: 'design', to: '/design', label: t('shell.nav.design'), icon: PanelsTopLeftIcon },
      { id: 'firmware', to: '/firmware', label: t('firmware.title'), icon: CpuIcon },
    ] },
  ] as const)
}
