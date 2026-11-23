<script setup lang="ts">
const { status, error, webHidAvailable, connect, reconnect, connectDemo } = useKeyboard()
const hidBlocked = !webHidAvailable

watch(status, (s) => {
  if (s === 'connected') navigateTo('/keymap')
})

async function run(action: () => Promise<void>) {
  try {
    await action()
  } catch (e) {
    // requestDevice rejects when the picker is dismissed; nothing to report.
    if (!(e instanceof DOMException && e.name === 'NotFoundError')) throw e
  }
}
</script>

<template>
  <div class="mx-auto max-w-xl space-y-6 pt-16">
    <h1 class="text-2xl font-semibold">Connect your keyboard</h1>
    <p class="text-muted">
      Charybdis Mini (3x6) or Nano (3x5) with the VIA/Argos firmware. Chrome or Edge is required for WebHID.
    </p>

    <UAlert
      v-if="!webHidAvailable"
      color="warning"
      title="WebHID is not available"
      description="Open this page in Chrome or Edge, over http://localhost or HTTPS."
    />
    <UAlert v-if="error" color="error" title="Could not open the keyboard" :description="error" />

    <div class="flex flex-wrap gap-3">
      <UButton
        size="lg"
        icon="i-lucide-usb"
        :loading="status === 'connecting'"
        :disabled="hidBlocked"
        @click="run(connect)"
      >
        Connect
      </UButton>
      <UButton size="lg" variant="outline" :disabled="hidBlocked" @click="run(reconnect)">
        Reopen last keyboard
      </UButton>
    </div>

    <USeparator label="or try it without a keyboard" />
    <div class="flex flex-wrap gap-3">
      <UButton variant="soft" color="neutral" @click="connectDemo(0x1834)">Demo: Charybdis Mini (3x6)</UButton>
      <UButton variant="soft" color="neutral" @click="connectDemo(0x1832)">Demo: Charybdis Nano (3x5)</UButton>
    </div>
  </div>
</template>
