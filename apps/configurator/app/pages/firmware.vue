<script setup lang="ts">
import { ArrowLeftIcon, ChevronRightIcon, CircleCheckIcon, TriangleAlertIcon } from '@lucide/vue'
import AppFirmwareUpdate from '~/components/app/AppFirmwareUpdate.vue'
import AppLanguageSwitch from '~/components/app/AppLanguageSwitch.vue'
import { Alert, AlertDescription, AlertTitle } from '~/components/ui/alert'
import { Button } from '~/components/ui/button'
import { Card, CardContent } from '~/components/ui/card'
import { Progress } from '~/components/ui/progress'
import { flashFirmware, PICOBOOT_FILTER, PicobootError, webUsb, type FlashProgress } from '~/lib/flash/picoboot'
import { MAX_UF2_BYTES, parseUf2, Uf2Error, type Uf2Firmware } from '~/lib/flash/uf2'
import manifest from '../../public/uf2/manifest.json'

const { t, n } = useI18n()
const { session, status, model, modelName, demo, webHidAvailable, probing, connect, disconnect } = useKeyboard()
const appBase = useRuntimeConfig().app.baseURL
const firmware = shallowRef<{ image: Uf2Firmware; name: string; size: number; modelId?: string }>()
const progress = shallowRef<FlashProgress>()
const busy = ref(false)
const updateBusy = ref(false)
const loadingFile = ref(false)
const done = ref(false)
const otherHalf = ref(false)
const selectionError = shallowRef<unknown>()
const flashError = shallowRef<unknown>()
const fileInput = useTemplateRef<HTMLInputElement>('fileInput')
const rebootStep = useTemplateRef<HTMLElement>('rebootStep')
const flashStep = useTemplateRef<HTMLElement>('flashStep')
// Firmware that answers the VIA probe can reboot itself into the ROM bootloader; stock firmware cannot.
const canReboot = ref(false)
const rebooting = ref(false)
const rebooted = ref(false)
const rebootError = shallowRef<unknown>()
// Model of the half switched from this page: the ROM bootloader cannot report it, so flashing checks against it.
const bootselModel = ref<string>()
const matchingBuild = computed(() => manifest.find(build => build.modelId === model.value?.id))
const available = !!webUsb()
const hasBackup = computed(() => !!session.value && status.value === 'connected')
// Regular UF2 flashing is folded away unless it is the way to update the connected firmware or is in use.
const recoveryOpen = ref(false)
watch(
  () => canReboot.value || busy.value || done.value || rebooted.value || !!firmware.value
    || (status.value === 'connected' && !!session.value && !session.value.info.bkboot),
  (needed) => { if (needed) recoveryOpen.value = true },
  { immediate: true },
)
const progressLabel = computed(() => {
  const current = progress.value
  return current ? t(`firmware.phase.${current.phase}`, { completed: current.completed, total: current.total }) : t('firmware.chooser')
})
let controller: AbortController | undefined

watch([session, status], async ([current, state]) => {
  canReboot.value = false
  if (!current || state !== 'connected' || demo.value) return
  const supported = await current.via.supportsBootsel().catch(() => false)
  if (session.value === current) canReboot.value = supported
}, { immediate: true })

function describeError(error: unknown) {
  if (error instanceof Uf2Error) return t(`firmware.errors.${error.reason}`)
  if (error instanceof PicobootError) {
    if (error.reason === 'claim' || error.reason === 'device' || error.reason === 'timeout') return t(`firmware.errors.${error.reason}`)
    return t(`firmware.errors.${error.reason}`, { detail: error.message })
  }
  if (error instanceof DOMException && error.name === 'AbortError') return t('firmware.errors.cancelled')
  return t('firmware.errors.unexpected', { detail: error instanceof Error ? error.message : String(error) })
}

async function loadImage(name: string, load: () => Promise<ArrayBuffer>, modelId?: string) {
  if (busy.value || updateBusy.value || loadingFile.value) return
  firmware.value = undefined
  selectionError.value = undefined
  flashError.value = undefined
  done.value = false
  otherHalf.value = false
  loadingFile.value = true
  try {
    const buffer = await load()
    firmware.value = { image: parseUf2(buffer), name, size: buffer.byteLength, modelId }
  } catch (error) {
    selectionError.value = error
  } finally {
    loadingFile.value = false
  }
}

function chooseFile(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (rebooting.value) return
  if (!file) return
  return loadImage(file.name, () => {
    if (file.size > MAX_UF2_BYTES) throw new Uf2Error('size')
    return file.arrayBuffer()
  })
}

function chooseBundled(build: typeof manifest[number]) {
  if (!rebooting.value) return loadBundled(build)
}

function loadBundled(build: typeof manifest[number]) {
  return loadImage(build.label, async () => {
    const response = await fetch(`${appBase}uf2/${build.file}`)
    if (!response.ok) throw new Error(t('firmware.errors.download'))
    const buffer = await response.arrayBuffer()
    if (buffer.byteLength !== build.size) throw new Error(t('firmware.errors.checksum'))
    const digest = await crypto.subtle.digest('SHA-256', buffer)
    const hash = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('')
    if (hash !== build.sha256) throw new Error(t('firmware.errors.checksum'))
    return buffer
  }, build.modelId)
}

async function connectKeyboard() {
  rebootError.value = undefined
  try {
    await connect()
  } catch (error) {
    rebootError.value = error
  }
}

function wrongBuild(modelId: string | undefined) {
  const name = manifest.find(build => build.modelId === modelId)?.model ?? modelName.value ?? ''
  return new Error(t('firmware.errors.wrongBuild', { model: name }))
}

async function rebootToBootsel() {
  const current = session.value
  if (!current || !canReboot.value || busy.value || updateBusy.value || loadingFile.value || rebooting.value) return
  const modelId = model.value?.id
  rebootError.value = undefined
  rebooted.value = false
  bootselModel.value = undefined
  // Locks file choice and flashing until the keyboard has left, so the checked build cannot change mid-switch.
  rebooting.value = true
  try {
    // The ROM bootloader cannot identify the board, so pick the build while the keyboard still can.
    if (!firmware.value) {
      if (!matchingBuild.value) throw new Error(t('firmware.errors.noBuild'))
      await loadBundled(matchingBuild.value)
      if (!firmware.value) return
    }
    if (firmware.value.modelId && firmware.value.modelId !== modelId) throw wrongBuild(modelId)
    if (session.value !== current) throw new Error(t('firmware.errors.connectionChanged'))
    await current.via.rebootToBootloader()
    if (session.value === current) await disconnect()
    bootselModel.value = modelId
    done.value = false
    rebooted.value = true
    await nextTick()
    flashStep.value?.focus()
  } catch (error) {
    rebootError.value = error
  } finally {
    rebooting.value = false
  }
}

async function flash() {
  const usb = webUsb()
  const selected = firmware.value
  if (!usb || !selected || busy.value || updateBusy.value || loadingFile.value || rebooting.value || done.value) return
  if (bootselModel.value && selected.modelId && selected.modelId !== bootselModel.value) {
    flashError.value = wrongBuild(bootselModel.value)
    return
  }
  flashError.value = undefined
  rebooted.value = false
  busy.value = true
  controller = new AbortController()
  try {
    const device = await usb.requestDevice({ filters: [PICOBOOT_FILTER] })
    await flashFirmware(device, selected.image, {
      signal: controller.signal,
      onProgress: value => { progress.value = value },
    })
    done.value = true
  } catch (error) {
    // The device chooser uses NotFoundError when dismissed. After submission, disconnections are errors.
    if (progress.value || !(error instanceof DOMException && error.name === 'NotFoundError')) flashError.value = error
  } finally {
    busy.value = false
    controller = undefined
    progress.value = undefined
  }
}

async function flashOtherHalf() {
  done.value = false
  flashError.value = undefined
  rebootError.value = undefined
  bootselModel.value = undefined
  otherHalf.value = true
  await nextTick()
  rebootStep.value?.focus()
}

function protectUnload(event: BeforeUnloadEvent) {
  if (!progress.value && !updateBusy.value) return
  event.preventDefault()
  event.returnValue = ''
}
onMounted(() => window.addEventListener('beforeunload', protectUnload))
onBeforeUnmount(() => {
  controller?.abort()
  window.removeEventListener('beforeunload', protectUnload)
})
onBeforeRouteLeave(() => !progress.value && !updateBusy.value)
</script>

<template>
  <main class="mx-auto flex w-full max-w-3xl flex-col gap-5 pb-6">
    <div v-if="!session || probing" class="flex items-center justify-between gap-2">
      <Button variant="ghost" size="sm" as-child class="-ml-2">
        <NuxtLink to="/"><ArrowLeftIcon data-icon="inline-start" aria-hidden="true" />{{ t('firmware.back') }}</NuxtLink>
      </Button>
      <AppLanguageSwitch />
    </div>
    <header class="flex flex-col gap-2">
      <h1 class="text-2xl font-semibold text-balance">{{ t('firmware.title') }}</h1>
      <p class="max-w-prose text-sm text-pretty text-muted-foreground">{{ t('firmware.description') }}</p>
      <NuxtLink v-if="hasBackup && !busy && !updateBusy" to="/settings#backup-heading" class="self-start text-sm font-medium underline underline-offset-4">
        {{ t('firmware.backupLink') }}
      </NuxtLink>
    </header>
    <AppFirmwareUpdate v-model:busy="updateBusy" :disabled="busy || loadingFile" />
    <h2 id="firmware-recovery" class="text-lg font-semibold text-balance">
      <button type="button" class="flex items-center gap-2 text-left" :aria-expanded="recoveryOpen" aria-controls="firmware-recovery-card" @click="recoveryOpen = !recoveryOpen">
        <ChevronRightIcon class="size-4 shrink-0 transition-transform" :class="recoveryOpen && 'rotate-90'" aria-hidden="true" />
        {{ t('firmware.recovery') }}
      </button>
    </h2>
    <p v-show="recoveryOpen" class="max-w-prose text-sm text-pretty text-muted-foreground">{{ t('firmware.recoveryHint') }}</p>
    <Alert v-if="!available" v-show="recoveryOpen">
      <TriangleAlertIcon aria-hidden="true" />
      <AlertTitle>{{ t('firmware.webUsbTitle') }}</AlertTitle>
      <AlertDescription>{{ t('firmware.webUsb') }}</AlertDescription>
    </Alert>
    <Card v-show="recoveryOpen" id="firmware-recovery-card" class="py-0" aria-labelledby="firmware-recovery">
      <CardContent class="p-0">
        <ol class="divide-y divide-border">
          <li class="grid grid-cols-[1.75rem_minmax(0,1fr)] gap-3 p-4 sm:p-5">
            <span aria-hidden="true" class="flex size-7 items-center justify-center rounded-full bg-muted text-xs font-semibold tabular-nums">1</span>
            <section aria-labelledby="firmware-choose" class="flex min-w-0 flex-col gap-3 pt-0.5">
              <h2 id="firmware-choose" class="font-semibold">{{ t('firmware.choose') }}</h2>
              <div class="flex flex-wrap gap-2">
                <Button type="button" variant="outline" size="sm" :disabled="busy || updateBusy || loadingFile || rebooting" @click="fileInput?.click()">
                  {{ t('firmware.chooseFile') }}
                </Button>
                <input ref="fileInput" type="file" hidden accept=".uf2" @change="chooseFile">
                <Button v-for="build in manifest" :key="build.file" type="button" variant="secondary" size="sm" :disabled="busy || updateBusy || loadingFile || rebooting" @click="chooseBundled(build)">
                  {{ build.model }} EC11
                </Button>
              </div>
              <p class="text-sm text-pretty text-muted-foreground">{{ t('firmware.matchHardware') }}</p>
              <p v-if="loadingFile || firmware" class="text-sm wrap-anywhere" role="status">
                <template v-if="loadingFile">{{ t('firmware.checkingFile') }}</template>
                <template v-else-if="firmware">{{ t('firmware.selected', { name: firmware.name, size: n(firmware.size / 1024, { maximumFractionDigits: 1 }) }) }}</template>
              </p>
              <Alert v-if="selectionError" variant="destructive" role="alert"><AlertDescription>{{ describeError(selectionError) }}</AlertDescription></Alert>
            </section>
          </li>
          <li class="grid grid-cols-[1.75rem_minmax(0,1fr)] gap-3 p-4 sm:p-5">
            <span aria-hidden="true" class="flex size-7 items-center justify-center rounded-full bg-muted text-xs font-semibold tabular-nums">2</span>
            <section aria-labelledby="firmware-boot" class="flex flex-col gap-2 pt-0.5">
              <h2 id="firmware-boot" ref="rebootStep" tabindex="-1" class="font-semibold">{{ t('firmware.boot') }}</h2>
              <p v-if="otherHalf" class="text-sm font-medium" role="status">{{ t('firmware.otherHalfHint') }}</p>
              <template v-if="canReboot">
                <p class="text-sm text-pretty text-muted-foreground">{{ t('firmware.bootAuto') }}</p>
                <Button type="button" size="sm" class="self-start" :disabled="busy || loadingFile || rebooting" @click="rebootToBootsel">{{ t('firmware.bootButton') }}</Button>
              </template>
              <template v-else-if="!session && webHidAvailable && !busy">
                <p class="text-sm text-pretty text-muted-foreground">{{ t('firmware.bootConnectHint') }}</p>
                <Button type="button" variant="outline" size="sm" class="self-start" @click="connectKeyboard">{{ t('firmware.bootConnect') }}</Button>
              </template>
              <p v-if="rebooted" class="text-sm font-medium" role="status">{{ t('firmware.bootSent') }}</p>
              <Alert v-if="rebootError" variant="destructive" role="alert"><AlertDescription class="wrap-anywhere">{{ describeError(rebootError) }}</AlertDescription></Alert>
              <p class="text-sm text-pretty text-muted-foreground">{{ t(canReboot ? 'firmware.bootManual' : 'firmware.bootHint') }}</p>
            </section>
          </li>
          <li class="grid grid-cols-[1.75rem_minmax(0,1fr)] gap-3 p-4 sm:p-5">
            <span aria-hidden="true" class="flex size-7 items-center justify-center rounded-full bg-muted text-xs font-semibold tabular-nums">3</span>
            <section aria-labelledby="firmware-flash" class="flex min-w-0 flex-col gap-3 pt-0.5">
              <h2 id="firmware-flash" ref="flashStep" tabindex="-1" class="font-semibold">{{ t('firmware.flash') }}</h2>
              <template v-if="done">
                <Alert role="status">
                  <CircleCheckIcon aria-hidden="true" />
                  <AlertTitle>{{ t('firmware.success') }}</AlertTitle>
                  <AlertDescription>{{ t('firmware.splitSuccess') }}</AlertDescription>
                </Alert>
                <Button type="button" variant="outline" size="sm" class="self-start" :disabled="updateBusy" @click="flashOtherHalf">{{ t('firmware.otherHalf') }}</Button>
              </template>
              <template v-else>
                <p class="text-sm text-pretty text-muted-foreground">{{ t('firmware.flashHint') }}</p>
                <div class="flex flex-wrap gap-2">
                  <Button type="button" :disabled="!firmware || !available || busy || updateBusy || loadingFile || rebooting" @click="flash">{{ t('firmware.connect') }}</Button>
                  <Button v-if="progress && progress.phase !== 'reboot'" type="button" variant="outline" @click="controller?.abort()">{{ t('common.cancel') }}</Button>
                </div>
                <p v-if="busy" class="text-sm text-muted-foreground" role="status">{{ progressLabel }}</p>
                <Progress v-if="progress" :model-value="progress.completed / progress.total * 100" :aria-label="progressLabel" />
                <Alert v-if="flashError" variant="destructive" role="alert">
                  <TriangleAlertIcon aria-hidden="true" />
                  <AlertTitle>{{ t('firmware.flashError') }}</AlertTitle>
                  <AlertDescription class="wrap-anywhere">{{ describeError(flashError) }}</AlertDescription>
                </Alert>
              </template>
            </section>
          </li>
        </ol>
      </CardContent>
    </Card>
    <details v-show="recoveryOpen" class="text-sm text-muted-foreground">
      <summary class="w-fit cursor-pointer font-medium text-foreground">{{ t('firmware.troubleshooting') }}</summary>
      <ul class="mt-3 flex list-disc flex-col gap-2 pl-5">
        <li>{{ t('firmware.busyHint') }}</li>
        <li>{{ t('firmware.windows') }} <a href="https://github.com/raspberrypi/picotool#zadig" class="underline underline-offset-4" target="_blank" rel="noopener noreferrer">{{ t('firmware.windowsLink') }}</a></li>
        <li>{{ t('firmware.linux') }} <a href="https://github.com/raspberrypi/picotool/blob/master/udev/60-picotool.rules" class="underline underline-offset-4" target="_blank" rel="noopener noreferrer">60-picotool.rules</a></li>
      </ul>
    </details>
  </main>
</template>
