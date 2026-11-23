<script setup lang="ts">
import AppConfirm from '~/components/app/AppConfirm.vue'
import AppSidebar from '~/components/app/AppSidebar.vue'
import AppThemeSelect from '~/components/app/AppThemeSelect.vue'
import AppToasts from '~/components/app/AppToasts.vue'

const { session, status, recover, handednessKnown } = useKeyboard()
const route = useRoute()
const router = useRouter()
const recovering = ref(false)
const onConnectPage = computed(() => route.path === '/')
const onPublicPage = computed(() => onConnectPage.value || route.path === '/design')
const warningDismissedFor = shallowRef<typeof session.value>()

function returnToConnect() {
  if (!onPublicPage.value) void router.replace('/')
}

watch([status, onPublicPage], () => {
  if (!recovering.value && (status.value === 'disconnected' || status.value === 'error')) returnToConnect()
}, { immediate: true })

async function reconnectKeyboard() {
  if (recovering.value) return
  recovering.value = true
  try {
    await recover()
  } finally {
    recovering.value = false
    if (status.value !== 'connected') returnToConnect()
  }
}
</script>

<template>
  <div class="flex min-h-dvh bg-base-100 font-sans text-base-content">
    <AppSidebar v-if="session || recovering" :recovering="recovering" />

    <main class="relative flex min-w-0 flex-1 flex-col">
      <div v-if="!session && !recovering" class="pointer-events-none absolute inset-x-0 top-0 z-10 flex items-center justify-end gap-3 px-4 pt-3">
        <div v-if="onConnectPage" class="mr-auto">
          <p class="text-lg leading-tight font-bold">Charybdis</p>
          <p class="mt-0.5 text-xs text-base-content/75">Configurator</p>
        </div>
        <AppThemeSelect class="pointer-events-auto shrink-0" />
      </div>

      <div class="flex-1" :class="{ 'px-4 pt-3 pb-4': !onConnectPage }">
        <div v-if="status === 'desynced' || recovering" class="alert alert-error mb-4 flex flex-wrap gap-3">
          <Icon name="lucide:triangle-alert" class="size-5 shrink-0" aria-hidden="true" />
          <div role="alert" class="min-w-0 flex-1">
            <p class="font-semibold">Lost sync with the keyboard</p>
            <p class="text-sm text-pretty">Reconnect to resume sending commands.</p>
          </div>
          <button type="button" class="btn btn-sm" :disabled="recovering" @click="reconnectKeyboard">
            {{ recovering ? 'Reconnecting…' : 'Reconnect' }}
          </button>
        </div>
        <div
          v-if="session && !handednessKnown && warningDismissedFor !== session"
          class="alert alert-warning alert-soft mb-4 flex items-start gap-3"
        >
          <Icon name="lucide:triangle-alert" class="mt-0.5 size-5 shrink-0" aria-hidden="true" />
          <div class="min-w-0 flex-1 text-sm" role="status">
            <p class="font-semibold">Argos firmware not detected</p>
            <p class="text-pretty">
              Combos, key actions (tap dance), per-key RGB, trackball modes and term settings are unavailable.
              To use these features, install Argos-enabled firmware, such as the Charybdis builds in <code>Firmwares/ec11/</code>.
            </p>
          </div>
          <button
            type="button"
            class="btn btn-ghost btn-sm btn-square"
            aria-label="Dismiss Argos firmware warning"
            @click="warningDismissedFor = session"
          >
            <Icon name="lucide:x" class="size-4" aria-hidden="true" />
          </button>
        </div>
        <slot />
      </div>
    </main>

    <AppToasts />
    <AppConfirm />
  </div>
</template>
