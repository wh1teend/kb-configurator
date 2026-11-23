<script setup lang="ts">
const { status, error, webHidAvailable, connect, reconnect, connectDemo } = useKeyboard()
const opening = ref(false)
const actionError = ref<string>()
const connectionError = computed(() => actionError.value ?? error.value)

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
          <h1 id="connect-title" class="card-title text-lg text-balance">Let's connect to your keyboard</h1>
          <p class="text-pretty">
            Connect a Charybdis Mini or Nano with VIA/Argos firmware, or try an example keymap.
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
            </div>
          </div>

          <div class="mt-4 flex flex-wrap gap-3">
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
          <div class="mt-1 grid items-start justify-items-start gap-2">
            <button type="button" class="btn btn-outline h-auto min-h-10 px-3 py-2 leading-tight whitespace-normal" :disabled="opening" @click="run(() => connectDemo(0x1834))">
              Load example keymap — Charybdis Mini (3x6)
            </button>
            <button type="button" class="btn btn-outline h-auto min-h-10 px-3 py-2 leading-tight whitespace-normal" :disabled="opening" @click="run(() => connectDemo(0x1832))">
              Load example keymap — Charybdis Nano (3x5)
            </button>
          </div>
        </div>
      </div>

      <p class="rounded-box bg-base-300 p-6 text-center text-sm" role="status">
        {{ opening ? 'Status: Opening keyboard…' : 'Status: No keyboard connected.' }}
      </p>
    </div>
  </section>
</template>
