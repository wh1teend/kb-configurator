<script setup lang="ts">
import AppCommandPalette from '~/components/app/AppCommandPalette.vue'
import AppConfirm from '~/components/app/AppConfirm.vue'
import { Toaster } from '~/components/ui/sonner'
import { provideHelper } from '~/composables/useHelper'
import 'vue-sonner/style.css'

const { locale, t } = useI18n()
const { session } = useKeyboard()
const { currentRoute } = useRouter()
const appsOpen = () => currentRoute.value.path === '/apps'
provideHelper(() => !!session.value || appsOpen(), appsOpen)

useHead(() => ({
  htmlAttrs: { lang: locale.value },
  title: `BastardKB · ${t('shell.configurator')}`,
  link: [{ rel: 'icon', type: 'image/svg+xml', href: '/favicon.svg' }],
}))
</script>

<template>
  <NuxtLayout>
    <NuxtPage />
  </NuxtLayout>
  <!-- Outside the layouts, so toasts, dialogs and the palette survive a layout switch. -->
  <Toaster theme="dark" rich-colors close-button :container-aria-label="t('common.notifications')" :toast-options="{ closeButtonAriaLabel: t('common.dismiss') }" />
  <AppConfirm />
  <AppCommandPalette />
</template>
