<script setup lang="ts">
import { decodeKeycode, KeycodeParseError, keycodeTable, parseKeycode, type KeycodeEntry } from '~/lib/keycodes'

/** Picks a 16-bit QMK keycode: by group, by search, or typed in QMK syntax. */
const props = defineProps<{
  /** Current keycode, shown and pre-filled in the text field. */
  modelValue?: number | null
  /** Number of layers offered for MO/TG/TO/… shortcuts. */
  layerCount?: number
}>()
const emit = defineEmits<{ 'update:modelValue': [code: number] }>()

const GROUPS: ReadonlyArray<{ label: string; groups: string[] }> = [
  { label: 'Basic', groups: ['basic', 'internal', 'modifiers'] },
  { label: 'Media', groups: ['media', 'system'] },
  { label: 'Mouse', groups: ['mouse'] },
  { label: 'Trackball', groups: ['pointer'] },
  { label: 'Lighting', groups: ['rgb_matrix', 'rgb', 'underglow', 'led_matrix', 'backlight'] },
  { label: 'Quantum', groups: ['quantum', 'magic', 'connection', 'swap_hands'] },
  { label: 'Macros', groups: ['macro'] },
]

const tab = ref(GROUPS[0]!.label)
const search = ref('')
const text = ref('')
const textError = ref<string | null>(null)

watch(() => props.modelValue, (v) => {
  text.value = v == null ? '' : decodeKeycode(v).text
  textError.value = null
}, { immediate: true })

const entries = computed<KeycodeEntry[]>(() => {
  const q = search.value.trim().toLowerCase()
  if (q) {
    return keycodeTable.filter(e =>
      e.name.toLowerCase().includes(q) || e.short.toLowerCase().includes(q) || e.label.toLowerCase().includes(q),
    ).slice(0, 200)
  }
  const groups = GROUPS.find(g => g.label === tab.value)!.groups
  return keycodeTable.filter(e => groups.includes(e.group))
})

const layers = computed(() => Array.from({ length: props.layerCount ?? 4 }, (_, i) => i))

function applyText() {
  try {
    emit('update:modelValue', parseKeycode(text.value))
    textError.value = null
  } catch (e) {
    if (!(e instanceof KeycodeParseError)) throw e
    textError.value = e.message
  }
}
</script>

<template>
  <div class="space-y-3">
    <form class="flex gap-2" @submit.prevent="applyText">
      <UInput
        v-model="text"
        class="flex-1 font-mono"
        placeholder="KC_A, LT(1, KC_SPC), C(KC_TAB), 0x5221…"
        :color="textError ? 'error' : undefined"
      />
      <UButton type="submit" variant="soft">Apply</UButton>
    </form>
    <p v-if="textError" class="text-sm text-error">{{ textError }}</p>

    <div class="flex flex-wrap items-center gap-1">
      <span class="text-sm text-muted mr-1">Layers:</span>
      <template v-for="l in layers" :key="l">
        <UButton size="xs" variant="outline" @click="emit('update:modelValue', parseKeycode(`MO(${l})`))">MO({{ l }})</UButton>
        <UButton size="xs" variant="outline" @click="emit('update:modelValue', parseKeycode(`TG(${l})`))">TG({{ l }})</UButton>
        <UButton size="xs" variant="outline" @click="emit('update:modelValue', parseKeycode(`TO(${l})`))">TO({{ l }})</UButton>
      </template>
    </div>

    <UInput v-model="search" icon="i-lucide-search" placeholder="Search keycodes" />
    <div v-if="!search" class="flex flex-wrap gap-1">
      <UButton
        v-for="g in GROUPS"
        :key="g.label"
        size="xs"
        :variant="tab === g.label ? 'solid' : 'ghost'"
        @click="tab = g.label"
      >
        {{ g.label }}
      </UButton>
    </div>

    <div class="grid max-h-72 grid-cols-[repeat(auto-fill,minmax(4.5rem,1fr))] gap-1 overflow-y-auto">
      <UButton
        v-for="e in entries"
        :key="e.code"
        size="xs"
        :variant="modelValue === e.code ? 'solid' : 'outline'"
        color="neutral"
        class="justify-center truncate"
        :title="`${e.short} — ${e.label}`"
        @click="emit('update:modelValue', e.code)"
      >
        {{ e.label }}
      </UButton>
    </div>
  </div>
</template>
