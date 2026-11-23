<script setup lang="ts">
const { session, definition, handedness, handednessKnown, definitionSource } = useKeyboard()
</script>

<template>
  <details v-if="session && definition" class="shrink-0">
    <summary class="btn btn-ghost btn-sm gap-2" aria-controls="keyboard-information">
      <Icon name="lucide:info" class="size-4" aria-hidden="true" />
      Keyboard
    </summary>
    <section
      id="keyboard-information"
      aria-label="Keyboard information"
      class="absolute top-full right-4 z-20 w-80 max-w-[calc(100vw-2rem)] rounded-box border border-base-content/10 bg-base-200 p-4 shadow-md"
    >
      <dl class="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2 text-sm tabular-nums">
        <dt class="text-base-content/70">Model</dt>
        <dd class="font-semibold wrap-anywhere">{{ definition.name }}</dd>
        <dt class="text-base-content/70">Handedness</dt>
        <dd>{{ handednessKnown ? `${handedness === 'left' ? 'Left' : 'Right'}-handed` : 'Unknown — Argos not detected, assuming right-handed' }}</dd>
        <dt class="text-base-content/70">VIA protocol</dt>
        <dd>{{ session.info.viaProtocolVersion }}</dd>
        <dt class="text-base-content/70">Layers</dt>
        <dd>{{ session.info.layerCount }}</dd>
        <dt class="text-base-content/70">Encoder</dt>
        <dd>{{ session.info.encoderSupported ? 'Supported' : 'Not detected' }}</dd>
        <dt class="text-base-content/70">Argos protocol</dt>
        <dd>{{ session.info.argos ? `0x${session.info.argos.protocolVersion.toString(16).padStart(3, '0').toUpperCase()}` : 'Not detected' }}</dd>
        <dt class="text-base-content/70">Trackball controls</dt>
        <dd>{{ session.pointer ? 'Supported' : 'Not detected' }}</dd>
        <dt class="text-base-content/70">Definition</dt>
        <dd>{{ definitionSource === 'custom' ? 'Custom' : 'Built-in' }}</dd>
      </dl>
    </section>
  </details>
</template>
