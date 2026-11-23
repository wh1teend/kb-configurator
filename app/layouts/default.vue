<script setup lang="ts">
import type { NavigationMenuItem } from '@nuxt/ui'

const { session, definition, status, demo, disconnect, recover } = useKeyboard()
const route = useRoute()

// Pages only make sense with a keyboard attached.
watchEffect(() => {
  if (status.value === 'disconnected' && route.path !== '/') navigateTo('/')
})

const nav = computed<NavigationMenuItem[]>(() => {
  const s = session.value
  const items: NavigationMenuItem[] = [
    { label: 'Keymap', icon: 'i-lucide-keyboard', to: '/keymap' },
    { label: 'Macros', icon: 'i-lucide-list-video', to: '/macros' },
    { label: 'Lighting', icon: 'i-lucide-sun', to: '/lighting' },
  ]
  if (s?.argos) {
    items.push(
      { label: 'Combos', icon: 'i-lucide-combine', to: '/combos' },
      { label: 'Tap dance', icon: 'i-lucide-hand', to: '/tap-dance' },
      { label: 'Timing', icon: 'i-lucide-timer', to: '/timing' },
    )
  }
  if (s?.pointer) items.push({ label: 'Trackball', icon: 'i-lucide-mouse-pointer-2', to: '/trackball' })
  return items
})
</script>

<template>
  <div class="min-h-screen flex flex-col">
    <header class="flex items-center gap-4 border-b border-default px-4 py-2">
      <NuxtLink to="/" class="font-semibold">Charybdis Configurator</NuxtLink>
      <UNavigationMenu v-if="status !== 'disconnected'" :items="nav" class="flex-1" />
      <div v-else class="flex-1" />
      <template v-if="definition">
        <UBadge :color="demo ? 'warning' : 'success'" variant="subtle">
          {{ definition.name }}{{ demo ? ' · demo' : '' }}
        </UBadge>
        <UButton size="sm" variant="ghost" icon="i-lucide-unplug" @click="disconnect()">Disconnect</UButton>
      </template>
    </header>

    <UAlert
      v-if="status === 'desynced'"
      color="error"
      icon="i-lucide-triangle-alert"
      title="Lost sync with the keyboard"
      description="A reply did not arrive in time, so no further commands are sent until the keyboard is reopened."
      :actions="[{ label: 'Reconnect', onClick: () => recover() }]"
      class="rounded-none"
    />

    <main class="flex-1 p-4">
      <slot />
    </main>
  </div>
</template>
