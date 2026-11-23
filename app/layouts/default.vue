<script setup lang="ts">
import AppConfirm from '~/components/app/AppConfirm.vue'
import AppSidebar from '~/components/app/AppSidebar.vue'
import AppThemeSelect from '~/components/app/AppThemeSelect.vue'
import AppToasts from '~/components/app/AppToasts.vue'

const { session, status, recover } = useKeyboard()
const route = useRoute()
const router = useRouter()
const recovering = ref(false)
const onConnectPage = computed(() => route.path === '/')

function returnToConnect() {
  if (!onConnectPage.value) void router.replace('/')
}

watch([status, onConnectPage], () => {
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
      <header
        class="flex items-start justify-end gap-3 px-4 pt-3"
        :class="onConnectPage ? 'absolute inset-x-0 top-0 z-10' : 'pb-1'"
      >
        <div v-if="status === 'desynced' || recovering" class="alert alert-error mr-auto flex flex-wrap gap-3 self-stretch">
          <Icon name="lucide:triangle-alert" class="size-5 shrink-0" aria-hidden="true" />
          <div role="alert" class="min-w-0 flex-1">
            <p class="font-semibold">Lost sync with the keyboard</p>
            <p class="text-sm text-pretty">Reconnect to resume sending commands.</p>
          </div>
          <button type="button" class="btn btn-sm" :disabled="recovering" @click="reconnectKeyboard">
            {{ recovering ? 'Reconnecting…' : 'Reconnect' }}
          </button>
        </div>
        <AppThemeSelect class="shrink-0" />
      </header>

      <div class="flex-1" :class="{ 'px-4 pb-4': !onConnectPage }">
        <slot />
      </div>
    </main>

    <AppToasts />
    <AppConfirm />
  </div>
</template>
