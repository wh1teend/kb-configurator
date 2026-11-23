<script setup lang="ts">
const props = defineProps<{ recovering: boolean }>()
const { session, definition, demo, disconnect } = useKeyboard()
const route = useRoute()
const collapsed = ref(window.matchMedia('(max-width: 767px)').matches)
const disconnecting = ref(false)

const links = [
  { label: 'Keymap', to: '/keymap', icon: 'lucide:keyboard' },
  { label: 'Combos', to: '/combos', icon: 'lucide:combine', argos: true },
  { label: 'Macros', to: '/macros', icon: 'lucide:align-left' },
  { label: 'Keyboard settings', to: '/settings', icon: 'lucide:settings' },
  { label: 'RGB configuration', to: '/rgb', icon: 'lucide:palette' },
  { label: 'Key actions', to: '/key-actions', icon: 'lucide:toy-brick', argos: true },
  { label: 'Test keyboard', to: '/test', icon: 'lucide:circle-play' },
  { label: 'Design', to: '/design', icon: 'lucide:panels-top-left' },
]
const argosRequired = 'Requires Argos-enabled firmware'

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
  <aside
    class="sticky top-0 flex h-dvh shrink-0 flex-col border-r border-base-content/10 bg-base-300"
    :class="collapsed ? 'w-14' : 'w-60'"
  >
    <div
      class="flex h-[61px] shrink-0 items-center border-b border-base-content/10"
      :class="collapsed ? 'justify-center' : 'gap-1 px-2'"
    >
      <button
        type="button"
        class="btn btn-ghost btn-sm btn-square"
        :aria-label="collapsed ? 'Expand sidebar' : 'Collapse sidebar'"
        :aria-expanded="!collapsed"
        aria-controls="app-navigation"
        @click="collapsed = !collapsed"
      >
        <Icon :name="collapsed ? 'lucide:chevrons-right' : 'lucide:chevrons-left'" class="size-5" aria-hidden="true" />
      </button>
      <div v-if="!collapsed">
        <p class="text-lg leading-tight font-bold">Charybdis</p>
        <p class="mt-0.5 text-xs text-base-content/75">Configurator</p>
      </div>
    </div>

    <nav id="app-navigation" aria-label="Keyboard configuration" class="flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto p-2">
      <template v-for="link in links" :key="link.to">
        <span
          v-if="link.argos && !session?.argos"
          role="link"
          aria-disabled="true"
          tabindex="0"
          :aria-label="`${link.label} — ${argosRequired}`"
          :title="`${link.label} — ${argosRequired}`"
          class="btn btn-ghost w-full shrink-0 cursor-not-allowed gap-3 px-2 font-semibold text-base-content/55 hover:bg-transparent"
          :class="collapsed ? 'justify-center' : 'justify-start'"
        >
          <Icon :name="link.icon" class="size-4 shrink-0" aria-hidden="true" />
          <span v-if="!collapsed">{{ link.label }}</span>
        </span>
        <NuxtLink
          v-else
          :to="link.to"
          :aria-label="collapsed ? link.label : undefined"
          :title="collapsed ? link.label : undefined"
          class="btn w-full shrink-0 gap-3 px-2 font-semibold"
          :class="[collapsed ? 'justify-center' : 'justify-start', route.path === link.to ? 'btn-primary' : 'btn-ghost']"
        >
          <Icon :name="link.icon" class="size-4 shrink-0" aria-hidden="true" />
          <span v-if="!collapsed">{{ link.label }}</span>
        </NuxtLink>
      </template>
    </nav>

    <div v-if="definition" class="shrink-0 border-t border-base-content/10 p-2">
      <div v-if="!collapsed || demo" class="flex flex-wrap items-center gap-1.5" :class="collapsed ? 'justify-center pb-1' : 'px-1 py-1.5'">
        <span v-if="!collapsed" class="text-xs leading-tight font-semibold wrap-anywhere">{{ definition.name }}</span>
        <span v-if="demo" class="badge badge-warning badge-soft badge-xs">demo</span>
      </div>
      <p v-if="session && !collapsed" class="px-1 pb-1 text-xs text-base-content/70 tabular-nums">
        VIA {{ session.info.viaProtocolVersion }} · {{ session.info.argos ? 'Argos detected' : 'Argos not detected' }}
      </p>
      <button
        type="button"
        class="btn btn-ghost btn-sm w-full px-2"
        :class="collapsed ? 'justify-center' : 'justify-start'"
        :disabled="recovering || disconnecting"
        :aria-label="collapsed ? `Disconnect ${definition.name}` : undefined"
        :title="collapsed ? `Disconnect ${definition.name}` : undefined"
        @click="disconnectKeyboard"
      >
        <Icon name="lucide:unplug" class="size-4" aria-hidden="true" />
        <span v-if="!collapsed">Disconnect</span>
      </button>
    </div>
  </aside>
</template>
