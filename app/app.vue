<script setup lang="ts">
const { locale, t } = useI18n()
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
