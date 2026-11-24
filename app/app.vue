<script setup lang="ts">
const { locale, t } = useI18n()
useHead(() => ({
  htmlAttrs: { lang: locale.value },
  title: `BastardKB · ${t('shell.configurator')}`,
}))
</script>

<template>
  <NuxtLayout>
    <NuxtPage />
  </NuxtLayout>
</template>
