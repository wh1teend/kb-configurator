<script setup lang="ts">
import { provideHelper } from '~/composables/useHelper'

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
</template>
