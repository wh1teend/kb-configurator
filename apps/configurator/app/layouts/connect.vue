<script setup lang="ts">
import AppCommandButton from '~/components/app/AppCommandButton.vue'
import AppLanguageSwitch from '~/components/app/AppLanguageSwitch.vue'
</script>

<!-- The connect screen has no workbench shell; switching layouts swaps screen and shell in one transition. -->
<template>
  <div class="relative min-h-dvh bg-background text-foreground">
    <header class="absolute inset-x-0 top-0 flex items-center justify-end gap-4 p-4">
      <div class="flex items-center gap-2">
        <AppCommandButton compact />
        <AppLanguageSwitch />
      </div>
    </header>
    <slot />
  </div>
</template>
