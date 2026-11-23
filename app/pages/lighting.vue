<script setup lang="ts">
const { session, layout } = useKeyboard()
</script>

<template>
  <div v-if="session" class="mx-auto max-w-7xl space-y-5">
    <h1 class="text-balance text-2xl font-semibold">Lighting</h1>
    <LightingMatrix />
    <LightingKeys v-if="session.argos && layout" :layout="layout" />
    <UAlert v-else-if="!session.argos" color="neutral" variant="subtle" icon="i-lucide-info"
      title="Per-key lighting unavailable" description="Per-key overrides require Argos firmware." />
  </div>
</template>
