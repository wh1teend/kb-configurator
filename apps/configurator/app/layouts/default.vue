<script setup lang="ts">
import AppCommandButton from '~/components/app/AppCommandButton.vue'
import AppSidebar from '~/components/app/AppSidebar.vue'
import AppLogo from '~/components/app/AppLogo.vue'
import { TriangleAlertIcon, XIcon } from '@lucide/vue'
import { Alert, AlertDescription, AlertTitle } from '~/components/ui/alert'
import { Button } from '~/components/ui/button'
import { SidebarInset, SidebarProvider, SidebarTrigger } from '~/components/ui/sidebar'

const { t } = useI18n()
const { session, status, recover, handednessKnown, probing } = useKeyboard()
const route = useRoute()
const router = useRouter()
const recovering = ref(false)
const publicRoutes = new Set(['/', '/design', '/apps', '/firmware'])
// Static hosts and cached 301s can add a trailing slash (`/firmware/`).
const onPublicPage = computed(() => publicRoutes.has(route.path.replace(/(.)\/$/, '$1')))
const showShell = computed(() => (!!session.value || recovering.value) && !probing.value)
const warningDismissedFor = shallowRef<NonNullable<typeof session.value>['transport']>()

function returnToConnect() {
  if (onPublicPage.value) return
  const next = route.path === '/keymap' && route.fullPath !== '/keymap' ? route.fullPath : undefined
  void router.replace({ path: '/', query: next ? { next } : {} })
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
  <SidebarProvider class="min-h-dvh bg-background text-foreground" :style="{ '--sidebar-width': '15rem', '--sidebar-width-icon': '3rem' }">
    <Transition name="shell">
      <AppSidebar v-if="showShell" :recovering="recovering" />
    </Transition>

    <SidebarInset class="min-w-0">
      <div v-if="showShell" class="flex items-center gap-2 border-b px-3 py-2 md:hidden">
        <SidebarTrigger :aria-label="t('shell.toggleNav')" />
        <AppLogo class="size-5 shrink-0" />
        <span class="text-sm font-semibold">BastardKB</span>
        <div class="ml-auto"><AppCommandButton compact /></div>
      </div>

      <div v-if="status === 'desynced' || recovering || (session && !handednessKnown && warningDismissedFor !== session.transport)" class="flex flex-col gap-3 px-4 pt-3">
        <Alert v-if="status === 'desynced' || recovering" variant="destructive">
          <TriangleAlertIcon aria-hidden="true" />
          <AlertTitle>{{ t('shell.recovery.title') }}</AlertTitle>
          <AlertDescription class="flex flex-wrap items-center gap-2">
            <span>{{ t('shell.recovery.description') }}</span>
            <Button type="button" variant="outline" size="sm" :disabled="recovering" @click="reconnectKeyboard">
              {{ t(recovering ? 'shell.recovery.working' : 'shell.recovery.action') }}
            </Button>
          </AlertDescription>
        </Alert>
        <Alert v-if="session && !handednessKnown && warningDismissedFor !== session.transport" role="status">
          <TriangleAlertIcon aria-hidden="true" />
          <AlertTitle>{{ t('shell.firmwareWarning.title') }}</AlertTitle>
          <AlertDescription>
            <p>{{ t('shell.firmwareWarning.description') }}</p>
            <i18n-t keypath="shell.firmwareWarning.guidance" tag="p" scope="global">
              <template #path><code>Firmwares/ec11/</code></template>
            </i18n-t>
            <Button type="button" variant="outline" size="sm" @click="warningDismissedFor = session.transport">
              <XIcon data-icon="inline-start" aria-hidden="true" />
              {{ t('shell.firmwareWarning.dismiss') }}
            </Button>
          </AlertDescription>
        </Alert>
      </div>

      <div class="flex-1 px-4 pt-3 pb-4">
        <slot />
      </div>
    </SidebarInset>
  </SidebarProvider>
</template>
