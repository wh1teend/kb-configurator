<script setup lang="ts">
import { CircleCheckIcon, TriangleAlertIcon } from '@lucide/vue'
import AppSplitCloneStatus from '~/components/app/AppSplitCloneStatus.vue'
import { Alert, AlertDescription, AlertTitle } from '~/components/ui/alert'
import { Button } from '~/components/ui/button'
import { Card, CardContent } from '~/components/ui/card'
import { Progress } from '~/components/ui/progress'
import type { UpdaterTarget } from '~/composables/useKeyboard'
import { BkbootClient, BkbootError, MAX_BKFW_BYTES, parseBkfw, type BkfwFirmware } from '~/lib/flash/bkboot'
import type { HidDeviceLike } from '~/lib/hid/types'
import { getGrantedKeyboards, getGrantedUpdaters, requestBkboot } from '~/lib/hid/webhid'

const props = defineProps<{ disabled: boolean }>()
const busy = defineModel<boolean>('busy', { required: true })
const { t, n } = useI18n()
const { session, status, model, error: connectionError, simulator, webHidAvailable, updaterTarget, attachGranted, connect, disconnect, quietly } = useKeyboard()
const appBase = useRuntimeConfig().app.baseURL
// Signed release builds the deploy bundles from the latest `fw-v*` GitHub release (see .github/workflows).
// `board` is the signed board ID (releases since it was added to the manifest).
type PublishedBuild = { modelId: string; model: string; file: string; version: number; size: number; sha256: string; board?: string }
const published = shallowRef<PublishedBuild[]>([])
// The board a bkboot reported when it refused a package; narrows the list for keyboards the editor does not know (Dilemma).
const deviceBoard = ref<string>()
// What that bkboot reported as installed (null: no app); shown after Connect bkboot without a package.
const deviceVersion = ref<number | null>()
const offered = computed(() => {
  const id = model.value?.id
  const matching = id
    ? published.value.filter(build => build.modelId === id)
    : published.value.filter(build => deviceBoard.value && build.board === deviceBoard.value)
  return matching.length ? matching : published.value
})
// Set when this card's Connect keyboard picked a device that then failed to open.
const connectError = ref<string>()
watch(status, (value) => { if (value === 'connected') connectError.value = undefined })
const target = shallowRef<UpdaterTarget>()
const capable = computed(() => status.value === 'connected' && !!session.value?.info.bkboot)
const demoUpdater = computed(() => target.value?.simulated ?? simulator.value?.updater)
const selected = shallowRef<{ name: string; firmware: BkfwFirmware }>()
const updateError = shallowRef<unknown>()
const fileInput = useTemplateRef<HTMLInputElement>('signedInput')
const phase = ref<'file' | 'enter' | 'choose' | 'check' | 'upload' | 'verify' | 'restart' | 'reconnect'>()
const percent = ref(0)
const installedVersion = ref<number>()
const reconnected = ref(false)
const canChoose = computed(() => capable.value || !!target.value || (!session.value && webHidAvailable))
const disabled = computed(() => props.disabled || busy.value)
const phaseLabel = computed(() => phase.value
  ? t(`firmware.signed.phase.${phase.value}`, { percent: n(percent.value) }) : '')

function describeError(error: unknown) {
  if (error instanceof BkbootError) {
    if (error.reason === 'rejected') return t(`firmware.signed.rejected.${error.status && error.status <= 11 ? error.status : 'unknown'}`)
    if (error.reason === 'board' && error.device) {
      // Early bkboot builds put the keymap into the board ID (`…/splinktegrated_rev1:ec11`).
      const legacy = selected.value && error.device.startsWith(`${selected.value.firmware.boardId}:`)
      return legacy ? t('firmware.signed.errors.legacyBoard') : t('firmware.signed.errors.otherBoard', { board: error.device })
    }
    return t(`firmware.signed.errors.${error.reason}`)
  }
  return t('firmware.signed.errors.transfer', { detail: error instanceof Error ? error.message : String(error) })
}

function chooseFile(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file) return
  return loadPackage(file.name, () => {
    if (file.size > MAX_BKFW_BYTES) throw new BkbootError('size')
    return file.arrayBuffer()
  })
}

function chooseDemoFile() {
  const demo = demoUpdater.value
  if (demo) return loadPackage('DEMO-signed.bkfw', () => demo.makePackage())
}

function choosePublished(build: PublishedBuild) {
  return loadPackage(build.file, async () => {
    const response = await fetch(`${appBase}bkfw/${build.file}`)
    if (!response.ok) throw new Error(t('firmware.errors.download'))
    const buffer = await response.arrayBuffer()
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', buffer))
    const hash = Array.from(digest, byte => byte.toString(16).padStart(2, '0')).join('')
    if (buffer.byteLength !== build.size || hash !== build.sha256) throw new Error(t('firmware.errors.checksum'))
    return buffer
  })
}

async function loadPackage(name: string, read: () => Promise<ArrayBuffer>) {
  if (disabled.value) return
  busy.value = true
  phase.value = 'file'
  selected.value = undefined
  installedVersion.value = undefined
  updateError.value = undefined
  try {
    selected.value = { name, firmware: parseBkfw(await read()) }
  } catch (error) {
    updateError.value = error
  } finally {
    phase.value = undefined
    busy.value = false
  }
}

// Reopen a granted keyboard that can enter bkboot, so an update needs no separate connect step.
async function attachCapable() {
  for (const device of await getGrantedKeyboards()) {
    if (await attachGranted(device) && session.value?.info.bkboot) return true
  }
  if (session.value && !session.value.info.bkboot) await disconnect()
  return false
}

onMounted(async () => {
  // Absent until a firmware release has been deployed; then this card offers it without a download.
  fetch(`${appBase}bkfw/manifest.json`).then(response => response.ok ? response.json() : [])
    .then((builds: unknown) => { if (Array.isArray(builds)) published.value = builds as PublishedBuild[] })
    .catch(() => {})
  if (!session.value && webHidAvailable && !busy.value) {
    busy.value = true
    try { await quietly(attachCapable) } finally { busy.value = false }
  }
})

async function waitForDevice(find: () => Promise<HidDeviceLike | undefined>) {
  const deadline = performance.now() + 2500
  do {
    const device = await find()
    if (device) return device
    await new Promise(resolve => setTimeout(resolve, 100))
  } while (performance.now() < deadline)
}

/** `fromUpdater`: the keyboard already runs bkboot, possibly not yet granted, so pick it directly. */
async function update(fromUpdater = false) {
  const firmware = selected.value?.firmware
  if (!firmware || disabled.value || installedVersion.value !== undefined) return
  busy.value = true
  updateError.value = undefined
  let client: BkbootClient | undefined
  try {
    let updater: HidDeviceLike | null | undefined
    if (!fromUpdater && capable.value && !target.value) {
      phase.value = 'enter'
      const current = updaterTarget()
      if (!current) throw new BkbootError('device')
      const others = current.simulated ? [] : await getGrantedUpdaters()
      await current.enter()
      target.value = current
      updater = current.simulated?.device ?? await waitForDevice(async () => {
        const candidates = (await getGrantedUpdaters()).filter(device => !others.includes(device))
        if (candidates.length === 1) return candidates[0]
      })
      // A new user gesture is needed to open the chooser after USB re-enumeration.
      if (!updater) return
    } else if (target.value?.simulated) {
      updater = target.value.simulated.device
    } else {
      phase.value = 'choose'
      updater = await pickUpdater()
      if (!updater) return
    }
    phase.value = 'check'
    client = await BkbootClient.open(updater)
    await client.install(firmware, (progress) => {
      phase.value = progress.phase
      if (progress.phase === 'upload') percent.value = Math.floor(progress.completed / progress.total * 100)
    })
    installedVersion.value = firmware.version
    const others = target.value ? [] : await getGrantedKeyboards()
    reconnected.value = false
    phase.value = 'restart'
    await client.reboot()
    await client.close().catch(() => {})
    client = undefined
    phase.value = 'reconnect'
    const attached = target.value
    const keyboard = await waitForDevice(attached?.findKeyboard ?? (async () => {
      const candidates = (await getGrantedKeyboards()).filter(device => !others.includes(device))
      if (candidates.length === 1) return candidates[0]
    }))
    if (keyboard) reconnected.value = await (attached ? attached.attach(keyboard) : attachGranted(keyboard))
  } catch (error) {
    if (error instanceof BkbootError && error.reason === 'board' && error.device) deviceBoard.value = error.device
    updateError.value = error
  } finally {
    await client?.close().catch(() => {})
    if (installedVersion.value !== undefined) target.value = undefined
    phase.value = undefined
    busy.value = false
  }
}

/** The one bkboot this page may already open, else the browser's picker; undefined when the picker was closed. */
async function pickUpdater() {
  const granted = await getGrantedUpdaters()
  if (granted.length === 1) return granted[0]
  try {
    return await requestBkboot() ?? undefined
  } catch (error) {
    if (!(error instanceof DOMException && error.name === 'NotFoundError')) throw error
  }
}

/** Read the board from a keyboard already in bkboot, so its builds can be offered before a package is chosen. */
async function identifyUpdater() {
  if (disabled.value) return
  busy.value = true
  updateError.value = undefined
  let client: BkbootClient | undefined
  try {
    phase.value = 'choose'
    const updater = await pickUpdater()
    if (!updater) return
    phase.value = 'check'
    client = await BkbootClient.open(updater)
    const info = await client.info()
    deviceBoard.value = info.boardId
    deviceVersion.value = info.installedVersion
  } catch (error) {
    updateError.value = error
  } finally {
    await client?.close().catch(() => {})
    phase.value = undefined
    busy.value = false
  }
}

async function connectKeyboard() {
  if (disabled.value) return
  busy.value = true
  updateError.value = undefined
  connectError.value = undefined
  // attach() reports failures through useKeyboard's error, not by throwing; only a device that was
  // actually picked starts connecting, so a closed picker or an older error is not shown.
  let attempted = false
  const stop = watch(status, (value) => { if (value === 'connecting') attempted = true }, { flush: 'sync' })
  try {
    await connect()
    if (attempted && status.value === 'error') connectError.value = connectionError.value ?? undefined
  } catch (error) {
    if (!(error instanceof DOMException && error.name === 'NotFoundError')) updateError.value = error
  } finally {
    stop()
    busy.value = false
  }
}

async function reconnectKeyboard() {
  if (disabled.value) return
  busy.value = true
  updateError.value = undefined
  phase.value = 'reconnect'
  try {
    await connect()
    reconnected.value = status.value === 'connected'
  } catch (error) {
    if (!(error instanceof DOMException && error.name === 'NotFoundError')) updateError.value = error
  } finally {
    busy.value = false
    phase.value = undefined
  }
}
</script>

<template>
  <section aria-labelledby="firmware-signed" class="flex flex-col gap-3">
    <h2 id="firmware-signed" class="text-lg font-semibold text-balance">{{ t('firmware.signed.title') }}</h2>
    <Card class="py-0">
      <CardContent class="flex flex-col gap-3 p-4 sm:p-5">
        <p class="text-sm text-pretty text-muted-foreground">{{ t('firmware.signed.description') }}</p>
        <p v-if="!canChoose" class="text-sm text-pretty text-muted-foreground">
          {{ t(webHidAvailable ? 'firmware.signed.unsupported' : 'connect.webHidMessage') }}
        </p>
        <template v-else>
          <p v-if="demoUpdater" class="text-sm text-pretty text-muted-foreground">{{ t('firmware.signed.demoHint') }}</p>
          <div class="flex flex-wrap gap-2">
            <Button
              v-for="build in offered" :key="build.file" type="button" variant="outline" :disabled="disabled"
              @click="choosePublished(build)"
            >
              {{ t('firmware.signed.latest', { model: build.model, version: n(build.version) }) }}
            </Button>
            <Button type="button" variant="outline" :disabled="disabled" @click="fileInput?.click()">{{ t('firmware.signed.chooseFile') }}</Button>
            <input ref="signedInput" type="file" hidden accept=".bkfw" @change="chooseFile">
            <Button v-if="demoUpdater" type="button" variant="outline" :disabled="disabled" @click="chooseDemoFile">
              {{ t('firmware.signed.demoFile') }}
            </Button>
            <Button v-if="installedVersion === undefined && !session && !target && !demoUpdater && webHidAvailable" type="button" :disabled="disabled" @click="connectKeyboard">
              {{ t('firmware.signed.reconnectKeyboard') }}
            </Button>
            <Button v-else-if="installedVersion === undefined" type="button" :disabled="disabled || !selected" @click="update()">
              {{ t(target && !demoUpdater ? 'firmware.signed.connectUpdater' : 'firmware.signed.update') }}
            </Button>
          </div>
          <p v-if="selected" class="text-sm wrap-anywhere tabular-nums" role="status">
            {{ t('firmware.signed.selected', { name: selected.name, version: n(selected.firmware.version), board: selected.firmware.boardId }) }}
          </p>
          <p v-if="deviceBoard && deviceVersion !== undefined && installedVersion === undefined" class="text-sm wrap-anywhere tabular-nums" role="status">
            {{ deviceVersion === null ? t('firmware.signed.updaterEmpty', { board: deviceBoard }) : t('firmware.signed.updaterInfo', { board: deviceBoard, version: n(deviceVersion) }) }}
          </p>
          <p v-if="!busy && installedVersion === undefined && !demoUpdater && !deviceBoard && (!capable || target)" class="text-sm text-pretty text-muted-foreground" role="status">
            {{ t(target ? 'firmware.signed.permissionHint' : 'firmware.signed.chooserHint') }}
          </p>
          <!-- A stopped update, or a keyboard the editor cannot open (Dilemma): WebHID cannot see an ungranted bkboot, so offer it on request. -->
          <details v-if="installedVersion === undefined && !capable && !target && !demoUpdater && webHidAvailable" class="text-sm text-muted-foreground">
            <summary class="w-fit cursor-pointer font-medium text-foreground">{{ t('firmware.signed.updaterQuestion') }}</summary>
            <div class="mt-2 flex flex-col gap-2">
              <p class="text-pretty">{{ t('firmware.signed.updaterAnswer') }}</p>
              <Button type="button" variant="outline" size="sm" class="self-start" :disabled="disabled" @click="selected ? update(true) : identifyUpdater()">
                {{ t('firmware.signed.alreadyUpdater') }}
              </Button>
            </div>
          </details>
        </template>
        <p v-if="phase" class="text-sm text-muted-foreground tabular-nums" :role="phase === 'upload' ? undefined : 'status'">{{ phaseLabel }}</p>
        <Progress v-if="phase === 'upload'" :model-value="percent" :aria-label="t('firmware.signed.uploadLabel')" />
        <Alert v-if="installedVersion !== undefined && !busy" role="status">
          <CircleCheckIcon aria-hidden="true" />
          <AlertTitle>{{ t('firmware.signed.success', { version: n(installedVersion) }) }}</AlertTitle>
          <AlertDescription>{{ t(reconnected ? 'firmware.signed.reconnected' : 'firmware.signed.notReconnected') }}</AlertDescription>
        </Alert>
        <Button v-if="installedVersion !== undefined && !reconnected && webHidAvailable" type="button" variant="outline" class="self-start" :disabled="disabled" @click="reconnectKeyboard">
          {{ t('firmware.signed.reconnectKeyboard') }}
        </Button>
        <AppSplitCloneStatus :paused="busy" />
        <Alert v-if="connectError" variant="destructive" role="alert">
          <TriangleAlertIcon aria-hidden="true" />
          <AlertTitle>{{ t('connect.errorTitle') }}</AlertTitle>
          <AlertDescription class="wrap-anywhere">{{ connectError }}</AlertDescription>
        </Alert>
        <Alert v-if="updateError" variant="destructive" role="alert">
          <TriangleAlertIcon aria-hidden="true" />
          <AlertTitle>{{ t('firmware.flashError') }}</AlertTitle>
          <AlertDescription class="wrap-anywhere">{{ describeError(updateError) }}</AlertDescription>
        </Alert>
      </CardContent>
    </Card>
  </section>
</template>
