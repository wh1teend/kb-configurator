<script setup lang="ts">
import KbPicker from '~/components/kb/KbPicker.vue'
import SettingsRange from '~/components/settings/SettingsRange.vue'
import { keyLegend } from '~/lib/legends'
import type { PointerClient, PointerCustomKeys, PointerDeviceInfo, PointerModeInfo } from '~/lib/protocol/pointer'

const props = defineProps<{ mode?: number | 'general'; blocked?: boolean }>()
const { session, status } = useKeyboard()
const { layerNames } = useKeymap()
const { language } = useKeyboardLanguage()
const { notify } = useNotify()
const blocked = computed(() => props.blocked || status.value !== 'connected')
const { change, changeDpi, flushWrites, pending } = useSettingWrites(blocked)

// Position in this list is the firmware's mode ID.
const modes = [
  ['Normal', 'Moves the mouse pointer.', 'lucide:mouse-pointer-2', 'Normal'],
  ['Precision', 'Slows the mouse pointer for precise movement.', 'lucide:crosshair', 'Precise'],
  ['Dragscroll', 'Scrolls horizontally and vertically instead of moving the pointer.', 'lucide:scroll', 'Scroll'],
  ['Cursor', 'Sends an arrow key in the direction you move.', 'lucide:move', 'Cursor'],
  ['Brightness', 'Changes the keyboard’s RGB brightness with vertical motion.', 'lucide:sun', 'Light'],
  ['Zoom', 'Sends Ctrl + Plus or Ctrl + Minus with vertical motion.', 'lucide:zoom-in', 'Zoom'],
  ['Volume', 'Changes the system volume with vertical motion.', 'lucide:volume-2', 'Volume'],
  ['Tab switch', 'Sends Ctrl + Tab or Ctrl + Shift + Tab with horizontal motion.', 'lucide:panels-top-left', 'Tabs'],
  ['History', 'Sends undo or redo with horizontal motion.', 'lucide:history', 'History'],
  ...Array.from({ length: 5 }, (_, i) => [`Custom ${i + 1}`, 'Taps the assigned key in the direction you move.', 'lucide:command', `C${i + 1}`] as const),
] as const
const directions = ['left', 'right', 'up', 'down'] as const
const autoOptions = [
  { key: 'autoMouseLayerEnabled', label: 'Auto mouse layer', write: (p: PointerClient, checked: boolean) => p.setAutoMouseLayerEnabled(checked) },
  { key: 'autoPrecisionEnabled', label: 'Auto precision on mouse layer', write: (p: PointerClient, checked: boolean) => p.setAutoPrecisionOnMouseLayerEnabled(checked) },
] as const
const axes = [{ field: 'invertX', label: 'Invert X axis', index: 0 }, { field: 'invertY', label: 'Invert Y axis', index: 1 }] as const

const device = ref<(PointerDeviceInfo & { timeout: number }) | null>(null)
const modeSettings = ref<PointerModeInfo[]>([])
const selection = ref(0)
const modeIndex = computed(() => typeof props.mode === 'number' ? props.mode : selection.value)
const mode = computed(() => modeSettings.value[modeIndex.value])
const showGeneral = computed(() => props.mode === undefined || props.mode === 'general')
const showMode = computed(() => props.mode !== 'general')
const direction = ref<keyof PointerCustomKeys | null>(null)
const pickerId = useId()
const controlId = useId()
const pointerError = ref('')
let revision = 0

const slots = computed(() => modes.map(([label, , icon, short], index) => {
  const settings = modeSettings.value[index]
  const dpi = settings?.dpiStep ? settings.dpi : undefined
  return {
    id: `pointer:mode:${index}`, mode: index, label, icon,
    value: index < 9 && dpi !== undefined ? String(dpi) : short,
    title: dpi === undefined ? label : `${label}: ${dpi} DPI`,
  }
}))
const customLegends = computed(() => {
  const keys = mode.value?.customKeys
  return keys && {
    left: keyLegend(keys.left, language.value, layerNames.value),
    right: keyLegend(keys.right, language.value, layerNames.value),
    up: keyLegend(keys.up, language.value, layerNames.value),
    down: keyLegend(keys.down, language.value, layerNames.value),
  }
})

async function load() {
  const pointer = session.value?.pointer
  const request = ++revision
  device.value = null
  modeSettings.value = []
  direction.value = null
  pointerError.value = ''
  if (!pointer || status.value !== 'connected') return
  try {
    const values = { ...await pointer.getDeviceInfo(), timeout: await pointer.getAutoMouseTime() }
    const details: PointerModeInfo[] = []
    for (let i = 0; i < modes.length; i++) {
      if (revision !== request) return
      details.push(await pointer.getModeInfo(i))
    }
    if (revision === request) {
      device.value = values
      modeSettings.value = details
    }
  } catch (error) {
    if (revision === request) {
      pointerError.value = error instanceof Error ? error.message : String(error)
      notify.error(`Could not read trackball settings: ${pointerError.value}`)
    }
  }
}

watch([session, status], () => {
  selection.value = 0
  void load()
}, { immediate: true })
watch([modeIndex, showMode], () => { direction.value = null })
onBeforeUnmount(() => { revision++; void flushWrites() })
defineExpose({ slots, load, flushWrites })

function changeAutoOption(option: typeof autoOptions[number], event: Event) {
  const pointer = session.value?.pointer
  const values = device.value
  const checked = (event.target as HTMLInputElement).checked
  if (pointer && values) change(option.key, values, option.key, checked, () => option.write(pointer, checked))
}

function changeLayer(event: Event) {
  const layer = Number((event.target as HTMLSelectElement).value)
  changeMode('activateOnLayer', layer, (pointer, index) => pointer.setActivateOnLayer(index, layer))
}

function changeAxis(axis: typeof axes[number], event: Event) {
  const checked = (event.target as HTMLInputElement).checked
  changeMode(axis.field, checked, (pointer, index) => pointer.setInvert(index, axis.index, checked))
}

function changeMode<K extends keyof PointerModeInfo>(
  field: K, value: PointerModeInfo[K], write: (pointer: PointerClient, index: number) => Promise<void>,
) {
  const index = modeIndex.value
  const current = mode.value
  const pointer = session.value?.pointer
  if (current && pointer) change(`${index}:${field}`, current, field, value, () => write(pointer, index))
}

function changeCustomKey(code: number) {
  const keys = mode.value?.customKeys
  const slot = direction.value
  if (!keys || !slot || keys[slot] === code) return
  const next = { ...keys, [slot]: code }
  changeMode('customKeys', next, (pointer, index) => pointer.setCustomMode(index, next))
}

function changeTimeout(event: Event) {
  const input = event.target as HTMLInputElement
  const pointer = session.value?.pointer
  const values = device.value
  if (!pointer || !values) return
  if (!input.validity.valid) {
    input.reportValidity()
    input.value = String(values.timeout)
    return
  }
  const timeout = input.valueAsNumber
  change('timeout', values, 'timeout', timeout, () => pointer.setAutoMouseTime(timeout))
}
</script>

<template>
  <section v-if="session?.pointer" class="space-y-3 rounded-box bg-base-200 p-4 text-sm sm:p-6" aria-labelledby="trackball-heading">
    <h2 id="trackball-heading" class="text-lg font-bold text-balance">
      Trackball settings<template v-if="props.mode !== undefined"> · {{ props.mode === 'general' ? 'General' : modes[modeIndex]?.[0] }}</template>
    </h2>
    <p v-if="pointerError" role="alert" class="alert alert-error alert-soft">{{ pointerError }}</p>
    <div v-else-if="!device" role="status" class="skeleton h-32" aria-label="Reading trackball settings" />
    <template v-else>
      <div v-if="showGeneral" class="grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)] items-center gap-x-6 gap-y-4 [&>label]:text-right">
        <template v-for="option in autoOptions" :key="option.key">
          <label :for="`${controlId}-${option.key}`">{{ option.label }}</label>
          <input
            :id="`${controlId}-${option.key}`" type="checkbox" class="toggle"
            :checked="device[option.key]" :disabled="blocked || pending.has(option.key)"
            @change="changeAutoOption(option, $event)"
          >
        </template>
        <label :for="`${controlId}-timeout`">Auto mouse timeout (ms)</label>
        <input
          :id="`${controlId}-timeout`" type="number" min="0" max="65535" step="1" required
          class="input input-sm w-28 max-w-full tabular-nums"
          :value="device.timeout" :disabled="blocked || pending.has('timeout')" @change="changeTimeout"
        >
      </div>

      <h3 v-if="props.mode === undefined" :id="`${controlId}-modes`" class="divider my-5 text-sm">Pointing modes configuration</h3>
      <div v-if="showMode" class="grid items-start gap-3" :class="props.mode === undefined && 'sm:grid-cols-[minmax(0,30%)_minmax(0,1fr)]'">
        <ul v-if="props.mode === undefined" class="menu w-full max-h-58 flex-nowrap overflow-y-auto bg-base-300" :aria-labelledby="`${controlId}-modes`">
          <li v-for="([label], index) in modes" :key="index">
            <button
              type="button" class="w-full rounded-field border-s-4 border-transparent text-left"
              :class="index === modeIndex && 'border-s-primary bg-base-100'"
              :aria-pressed="index === modeIndex"
              @click="selection = index"
            >{{ label }}</button>
          </li>
        </ul>
        <div v-if="mode" class="min-w-0 space-y-4 sm:pt-2" aria-label="Pointing mode settings">
          <p class="rounded-box bg-info/10 px-4 py-3 text-pretty text-info">{{ modes[modeIndex]?.[1] }}</p>
          <div class="grid items-center gap-x-6 gap-y-4 sm:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
            <label :for="`${controlId}-layer`" class="sm:text-right">Auto activate on layer:</label>
            <select
              :id="`${controlId}-layer`" class="select w-full max-w-50"
              :value="mode.activateOnLayer" :disabled="blocked || pending.has(`${modeIndex}:activateOnLayer`)"
              @change="changeLayer"
            >
              <option value="0">None</option>
              <option v-for="(name, index) in layerNames.slice(1)" :key="index" :value="index + 1">{{ index + 1 }} {{ name }}</option>
            </select>
            <SettingsRange
              label="DPI" :value="mode.dpi" :min="mode.minDpi" :max="mode.maxDpi" :step="mode.dpiStep"
              :disabled="blocked || !mode.dpiStep || pending.has(`${modeIndex}:dpi`)"
              @change="value => mode && changeDpi(modeIndex, mode, value)"
            />
            <template v-for="axis in axes" :key="axis.field">
              <label :for="`${controlId}-${axis.field}`" class="sm:text-right">{{ axis.label }}</label>
              <input
                :id="`${controlId}-${axis.field}`" type="checkbox" class="toggle"
                :checked="mode[axis.field]" :disabled="blocked || pending.has(`${modeIndex}:${axis.field}`)"
                @change="changeAxis(axis, $event)"
              >
            </template>
          </div>
          <fieldset v-if="mode.customKeys && customLegends" class="grid grid-cols-2 gap-2 sm:grid-cols-4" :disabled="blocked || pending.has(`${modeIndex}:customKeys`)">
            <legend class="mb-2 font-medium">Directional keycodes</legend>
            <button
              v-for="slot in directions" :key="slot" type="button" class="btn btn-sm h-auto min-h-12 min-w-0 flex-col gap-0 px-1 py-1"
              :class="direction === slot ? 'btn-primary' : 'btn-soft'"
              :aria-expanded="direction === slot" :aria-controls="direction === slot ? pickerId : undefined"
              :title="customLegends[slot].title"
              @click="direction = direction === slot ? null : slot"
            >
              <span class="capitalize">{{ slot }}</span>
              <span class="w-full truncate text-xs font-normal">{{ mode.customKeys[slot] ? customLegends[slot].label : 'None' }}</span>
            </button>
          </fieldset>
        </div>
      </div>
      <div v-if="direction && mode?.customKeys" :id="pickerId" class="space-y-2 pt-2">
        <p class="font-medium">{{ modes[modeIndex]?.[0] }} · <span class="capitalize">{{ direction }}</span></p>
        <KbPicker
          :layer-count="session.info.layerCount" :layer-names="layerNames" :current="mode.customKeys[direction]"
          :disabled="blocked || pending.has(`${modeIndex}:customKeys`)" @pick="changeCustomKey"
        />
      </div>
    </template>
  </section>
</template>
