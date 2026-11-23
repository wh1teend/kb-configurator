<script setup lang="ts">
import AppKeyboardInfo from './AppKeyboardInfo.vue'
import AppThemeSelect from './AppThemeSelect.vue'

const props = defineProps<{ recovering: boolean }>()
const { session, definition, disconnect } = useKeyboard()
const route = useRoute()
const collapsed = ref(window.matchMedia('(max-width: 767px)').matches)
const disconnecting = ref(false)

const links = computed(() => {
  const argosRequired = session.value?.argos ? undefined : 'Requires Argos-enabled firmware'
  const textSlotsRequired = session.value?.textSlots ? undefined : 'Firmware without the text_slots module'
  return [
    { label: 'Keymap', to: '/keymap', icon: 'lucide:keyboard' },
    { label: 'Combos', to: '/combos', icon: 'lucide:combine', unavailable: argosRequired },
    { label: 'Macros', to: '/macros', icon: 'lucide:align-left' },
    { label: 'Text slots', to: '/text-slots', icon: 'lucide:type', unavailable: textSlotsRequired },
    { label: 'Keyboard settings', to: '/settings', icon: 'lucide:settings' },
    { label: 'RGB configuration', to: '/rgb', icon: 'lucide:palette' },
    { label: 'Key actions', to: '/key-actions', icon: 'lucide:toy-brick', unavailable: argosRequired },
    { label: 'Test keyboard', to: '/test', icon: 'lucide:circle-play' },
    { label: 'Design', to: '/design', icon: 'lucide:panels-top-left' },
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
  <aside
    class="sticky top-0 flex h-dvh shrink-0 flex-col border-r border-base-content/10 bg-base-300"
    :class="collapsed ? 'w-14' : 'w-60'"
  >
    <div
      class="flex shrink-0 items-center border-b border-base-content/10"
      :class="collapsed ? 'flex-col gap-1 py-2' : 'min-h-[61px] gap-0.5 px-2 py-1'"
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
      <AppKeyboardInfo v-if="session && definition" :collapsed="collapsed" />
      <div v-else-if="!collapsed">
        <p class="text-lg leading-tight font-bold">Charybdis</p>
        <p class="mt-0.5 text-xs text-base-content/75">Configurator</p>
      </div>
    </div>

    <nav id="app-navigation" aria-label="Keyboard configuration" class="flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto p-2">
      <template v-for="link in links" :key="link.to">
        <span
          v-if="link.unavailable"
          role="link"
          aria-disabled="true"
          tabindex="0"
          :aria-label="`${link.label} — ${link.unavailable}`"
          :title="`${link.label} — ${link.unavailable}`"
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

    <footer
      class="grid shrink-0 items-center gap-1 border-t border-base-content/10 p-2"
      :class="collapsed ? 'justify-items-center' : 'grid-cols-[minmax(0,1fr)_auto]'"
    >
      <template v-if="collapsed">
        <button type="button" class="btn btn-ghost btn-sm btn-square" popovertarget="sidebar-theme" aria-label="Theme" title="Theme">
          <Icon name="lucide:palette" class="size-4" aria-hidden="true" />
        </button>
        <div id="sidebar-theme" popover class="fixed inset-auto bottom-9 left-16 m-0 w-40 rounded-box border border-base-content/10 bg-base-200 p-2 text-base-content shadow-md">
          <AppThemeSelect compact />
        </div>
      </template>
      <AppThemeSelect v-else compact />
      <button
        type="button"
        class="btn btn-ghost btn-sm px-2"
        :class="{ 'btn-square': collapsed }"
        :disabled="recovering || disconnecting"
        :aria-label="collapsed ? 'Disconnect' : undefined"
        :title="collapsed ? 'Disconnect' : undefined"
        @click="disconnectKeyboard"
      >
        <Icon name="lucide:unplug" class="size-4" aria-hidden="true" />
        <span v-if="!collapsed">Disconnect</span>
      </button>
    </footer>
  </aside>
</template>
