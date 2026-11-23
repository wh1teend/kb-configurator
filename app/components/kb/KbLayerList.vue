<script setup lang="ts">
defineProps<{ names: readonly string[]; disabled?: boolean }>()
const layer = defineModel<number>({ required: true })
</script>

<template>
  <div class="w-max max-w-full text-center" role="group" aria-label="Layers">
    <h2 class="mb-2 text-sm font-semibold text-base-content/75">Layers</h2>
    <div class="join join-vertical rounded-box bg-base-content/10">
      <button
        v-for="(name, index) in names"
        :key="index"
        type="button"
        class="btn join-item min-h-9 justify-center text-sm tabular-nums"
        :class="layer === index ? 'btn-primary' : 'btn-ghost'"
        :aria-pressed="layer === index"
        :disabled="disabled"
        @click="layer = index"
      >
        {{ index }} {{ name || `Layer ${index}` }}
      </button>
    </div>
  </div>
</template>
