<script setup lang="ts">
const { theme, themes, setTheme } = useTheme()

function changeTheme(event: Event) {
  setTheme((event.target as HTMLSelectElement).value)
}
</script>

<template>
  <div class="rounded-box border border-base-content/5 bg-base-200/90 p-1">
    <select
      :value="theme"
      aria-label="Theme"
      class="select select-sm w-auto min-w-0 border-base-content/15 [field-sizing:content]"
      @change="changeTheme"
    >
      <option v-for="name in themes" :key="name" :value="name">{{ name }}</option>
    </select>
  </div>
</template>
