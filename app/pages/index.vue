<script setup lang="ts">
import AppHalfHardwareControls from '~/components/app/AppHalfHardwareControls.vue'
import { MODELS, type HardwareConfig, type ModelId } from '~/lib/keyboards'

const { status, error, needsCustomDefinition, webHidAvailable, connect, reconnect, connectDemo } = useKeyboard()
const opening = ref(false)
const actionError = ref<string>()
const connectionError = computed(() => actionError.value ?? error.value)
const families = (['Charybdis', 'Dilemma'] as const).map(label => ({
  label, models: MODELS.filter(item => item.family === label),
}))
const modelId = ref<ModelId>('charybdis-3x6')
const model = computed(() => MODELS.find(item => item.id === modelId.value)!)
const hardware = shallowRef<HardwareConfig>(model.value.stock)
const argos = ref(true)
watch(model, (board) => { hardware.value = board.stock }, { flush: 'sync' })

watch(status, (value) => {
  if (value === 'connected') void navigateTo('/keymap', { replace: true })
}, { immediate: true })

async function run(action: () => Promise<void>, noKeyboardMessage?: string) {
  if (opening.value) return
  opening.value = true
  actionError.value = undefined
  try {
    await action()
    if (noKeyboardMessage && status.value === 'disconnected') actionError.value = noKeyboardMessage
  } catch (cause) {
    // Closing the device chooser is not a failed connection.
    if (cause instanceof DOMException && cause.name === 'NotFoundError') return
    actionError.value = cause instanceof Error ? cause.message : String(cause)
  } finally {
    opening.value = false
  }
}
</script>

<template>
  <section class="grid min-h-dvh place-items-center px-4 py-20" aria-labelledby="connect-title">
    <div class="grid w-full max-w-sm gap-6">
      <div class="card bg-base-300">
        <div class="card-body p-6">
          <h1 id="connect-title" class="card-title justify-center text-center text-lg text-balance">Let's connect to your keyboard</h1>
          <p class="text-center text-balance">
            Connect a Charybdis or Dilemma with VIA firmware, or try an example keymap.
          </p>

          <div v-if="!webHidAvailable" class="alert alert-warning alert-soft flex items-start gap-2">
            <Icon name="lucide:triangle-alert" class="size-5 shrink-0" aria-hidden="true" />
            <div>
              <p class="font-semibold">WebHID is not available</p>
              <p>Open this page in Chrome or Edge over HTTPS or on localhost.</p>
            </div>
          </div>
          <div v-if="connectionError" class="alert alert-error alert-soft flex items-start gap-2" role="alert">
            <Icon name="lucide:circle-x" class="size-5 shrink-0" aria-hidden="true" />
            <div class="min-w-0">
              <p class="font-semibold">Could not open the keyboard</p>
              <p class="wrap-anywhere">{{ connectionError }}</p>
              <NuxtLink v-if="needsCustomDefinition && !actionError" to="/design" class="link font-semibold">
                Load a VIA definition on the Design page
              </NuxtLink>
            </div>
          </div>

          <div class="mt-4 flex flex-wrap justify-center gap-3">
            <button type="button" class="btn btn-primary" :disabled="!webHidAvailable || opening" @click="run(connect)">
              Connect
            </button>
            <button
              type="button"
              class="btn btn-ghost"
              :disabled="!webHidAvailable || opening"
              @click="run(reconnect, 'No previously granted keyboard was found. Use Connect to choose a keyboard.')"
            >
              Reopen last keyboard
            </button>
          </div>
          <form class="mt-2 grid gap-2" @submit.prevent="run(() => connectDemo(modelId, hardware, { argos }))">
            <p class="text-center text-sm text-base-content/75">Or try an example keymap:</p>
            <div class="grid gap-1">
              <label for="example-model" class="text-sm font-semibold">Model</label>
              <select id="example-model" v-model="modelId" class="select select-sm w-full" :disabled="opening">
                <optgroup v-for="family in families" :key="family.label" :label="family.label">
                  <option v-for="item in family.models" :key="item.id" :value="item.id">{{ item.label }}</option>
                </optgroup>
              </select>
            </div>
            <AppHalfHardwareControls v-model="hardware" :board="model" :disabled="opening" />
            <label class="flex min-h-9 cursor-pointer items-center gap-2 text-sm font-semibold">
              <input v-model="argos" type="checkbox" class="checkbox checkbox-primary checkbox-sm" :disabled="opening">
              Argos firmware
            </label>
            <button type="submit" class="btn btn-outline w-full" :disabled="opening">Load example</button>
          </form>
          <p class="mt-3 text-center text-sm text-balance text-base-content/75">
            Using another VIA keyboard?
            <NuxtLink to="/design" class="link font-semibold">Open Design</NuxtLink>
            to load its layout.
          </p>
        </div>
      </div>

      <p class="rounded-box bg-base-300 p-6 text-center text-sm" role="status">
        {{ opening ? 'Status: Opening keyboard…' : 'Status: No keyboard connected.' }}
      </p>
      <footer class="text-center text-sm text-base-content/75">
        <NuxtLink to="/apps" class="link link-hover font-semibold">Per-app layers</NuxtLink>
      </footer>
    </div>
  </section>
</template>
