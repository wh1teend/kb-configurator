<script setup lang="ts">
import KbPicker from '~/components/kb/KbPicker.vue'
import SettingsRange from '~/components/settings/SettingsRange.vue'
import { exportConfig, importConfig } from '~/lib/backup'
import { keyLegend } from '~/lib/legends'
import type { ArgosClient } from '~/lib/protocol/argos'
import type { PointerClient, PointerCustomKeys, PointerDeviceInfo, PointerModeInfo } from '~/lib/protocol/pointer'

const { session, status, definition, layout, definitionSource, modelName } = useKeyboard()
const { layerNames, invalidate } = useKeymap()
const { language } = useKeyboardLanguage()
const { notify } = useNotify()
const { confirm } = useConfirm()
const pickerId = useId()

// Position in this list is the firmware's mode ID.
const modes = [
  ['Normal', 'Moves the mouse pointer.'],
  ['Precision', 'Slows the mouse pointer for precise movement.'],
  ['Dragscroll', 'Scrolls horizontally and vertically instead of moving the pointer.'],
  ['Cursor', 'Sends an arrow key in the direction you move.'],
  ['Brightness', 'Changes the keyboard’s RGB brightness with vertical motion.'],
  ['Zoom', 'Sends Ctrl + Plus or Ctrl + Minus with vertical motion.'],
  ['Volume', 'Changes the system volume with vertical motion.'],
  ['Tab switch', 'Sends Ctrl + Tab or Ctrl + Shift + Tab with horizontal motion.'],
  ['History', 'Sends undo or redo with horizontal motion.'],
  ...Array.from({ length: 5 }, (_, i) => [`Custom ${i + 1}`, 'Taps the assigned key in the direction you move.']),
]
const directions = ['left', 'right', 'up', 'down'] as const
const termFields = [
  { key: 'combo', label: 'Combo term', max: 200, write: (a: ArgosClient, value: number) => a.setGlobalComboTerm(value) },
  { key: 'tapping', label: 'Tapping term', max: 250, write: (a: ArgosClient, value: number) => a.setGlobalTappingTerm(value) },
  { key: 'flow', label: 'Flow tap term', max: 500, write: (a: ArgosClient, value: number) => a.setFlowTapTerm(value) },
  { key: 'quick', label: 'Quick tap term', max: 200, write: (a: ArgosClient, value: number) => a.setQuickTapTerm(value) },
] as const
const autoOptions = [
  { key: 'autoMouseLayerEnabled', label: 'Auto mouse layer', write: (p: PointerClient, checked: boolean) => p.setAutoMouseLayerEnabled(checked) },
  { key: 'autoPrecisionEnabled', label: 'Auto precision on mouse layer', write: (p: PointerClient, checked: boolean) => p.setAutoPrecisionOnMouseLayerEnabled(checked) },
] as const
const axes = [{ field: 'invertX', label: 'Invert X axis', index: 0 }, { field: 'invertY', label: 'Invert Y axis', index: 1 }] as const

type Term = typeof termFields[number]['key']
const terms = ref<Record<Term, number> | null>(null)
const termMax = ref<Record<Term, number> | null>(null)
const device = ref<(PointerDeviceInfo & { timeout: number }) | null>(null)
const modeSettings = ref<PointerModeInfo[]>([])
const modeIndex = ref(0)
const mode = computed(() => modeSettings.value[modeIndex.value])
const customLegends = computed(() => {
  const keys = mode.value?.customKeys
  return keys && {
    left: keyLegend(keys.left, language.value, layerNames.value),
    right: keyLegend(keys.right, language.value, layerNames.value),
    up: keyLegend(keys.up, language.value, layerNames.value),
    down: keyLegend(keys.down, language.value, layerNames.value),
  }
})
const direction = ref<keyof PointerCustomKeys | null>(null)
const termError = ref('')
const pointerError = ref('')
const backupTask = ref<'export' | 'import' | null>(null)
const progress = ref<{ completed: number; total: number; section: string } | null>(null)
const blocked = computed(() => status.value !== 'connected' || backupTask.value !== null)
const pending = reactive(new Set<string>())
const scheduled = new Map<string, { timer: ReturnType<typeof setTimeout>; run: () => void; rollback: () => void }>()
let writeQueue = Promise.resolve()
let revision = 0

function errorText(error: unknown) {
  return error instanceof Error ? error.message : String(error)
}

async function loadSettings() {
  const current = session.value
  const request = ++revision
  device.value = null
  modeSettings.value = []
  direction.value = null
  terms.value = null
  termMax.value = null
  termError.value = pointerError.value = ''

  async function loadPointer(pointer: PointerClient) {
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
        pointerError.value = errorText(error)
        notify.error(`Could not read trackball settings: ${pointerError.value}`)
      }
    }
  }

  async function loadTerms(argos: ArgosClient) {
    try {
      const { tappingTerm, comboTerm } = await argos.getKbInfo()
      const values = { tapping: tappingTerm, combo: comboTerm, flow: await argos.getFlowTapTerm(), quick: await argos.getQuickTapTerm() }
      if (revision !== request) return
      terms.value = values
      termMax.value = {
        combo: Math.max(termFields[0].max, values.combo),
        tapping: Math.max(termFields[1].max, values.tapping),
        flow: Math.max(termFields[2].max, values.flow),
        quick: Math.max(termFields[3].max, values.quick),
      }
    } catch (error) {
      if (revision === request) {
        termError.value = errorText(error)
        notify.error(`Could not read terms: ${termError.value}`)
      }
    }
  }

  await Promise.all([current?.pointer && loadPointer(current.pointer), current?.argos && loadTerms(current.argos)])
}

watch(session, () => {
  modeIndex.value = 0
  void loadSettings()
}, { immediate: true })

function change<T, K extends keyof T>(
  id: string, target: T, key: K, value: T[K], write: () => Promise<void>, debounce = false,
) {
  const current = session.value
  if (blocked.value || !current || pending.has(id) || target[key] === value) return
  const old = scheduled.get(id)
  const previous = target[key]
  const rollback = old?.rollback ?? (() => { target[key] = previous })
  target[key] = value
  const run = () => {
    const batch = scheduled.get(id)
    if (batch) clearTimeout(batch.timer)
    scheduled.delete(id)
    pending.add(id)
    writeQueue = writeQueue.then(async () => {
      try {
        if (session.value === current) await write()
        else rollback()
      } catch (error) {
        rollback()
        notify.error(`Could not save setting: ${errorText(error)}`)
      } finally {
        pending.delete(id)
      }
    })
  }
  if (old) clearTimeout(old.timer)
  if (debounce) scheduled.set(id, { timer: setTimeout(run, 160), run, rollback })
  else run()
}

function flushWrites() {
  for (const { run } of scheduled.values()) run()
  return writeQueue
}

function changeAutoOption(option: typeof autoOptions[number], event: Event) {
  const pointer = session.value?.pointer
  const values = device.value
  const checked = (event.target as HTMLInputElement).checked
  if (pointer && values) change(option.key, values, option.key, checked, () => option.write(pointer, checked))
}

function changeTerm(field: typeof termFields[number], value: number) {
  const argos = session.value?.argos
  const values = terms.value
  if (argos && values) change(field.key, values, field.key, value, () => field.write(argos, value), true)
}

function changeLayer(event: Event) {
  const layer = Number((event.target as HTMLSelectElement).value)
  changeMode('activateOnLayer', layer, (pointer, index) => pointer.setActivateOnLayer(index, layer))
}

function changeAxis(axis: typeof axes[number], event: Event) {
  const checked = (event.target as HTMLInputElement).checked
  changeMode(axis.field, checked, (pointer, index) => pointer.setInvert(index, axis.index, checked))
}

onBeforeRouteLeave(async () => {
  if (backupTask.value && status.value === 'connected') return false
  await flushWrites()
})
onBeforeUnmount(() => {
  revision++
  void flushWrites()
})

function changeMode<K extends keyof PointerModeInfo>(
  field: K, value: PointerModeInfo[K], write: (pointer: PointerClient, index: number) => Promise<void>, debounce = false,
) {
  const index = modeIndex.value
  const current = mode.value
  const pointer = session.value?.pointer
  if (current && pointer) change(`${index}:${field}`, current, field, value, () => write(pointer, index), debounce)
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
  const timeout = input.valueAsNumber
  if (!input.validity.valid) {
    input.reportValidity()
    input.value = String(values.timeout)
    return
  }
  change('timeout', values, 'timeout', timeout, () => pointer.setAutoMouseTime(timeout))
}

async function download() {
  const current = session.value
  const activeLayout = layout.value
  const source = definitionSource.value
  if (!current || !activeLayout || blocked.value) return
  backupTask.value = 'export'
  try {
    await flushWrites()
    const json = await exportConfig(current, activeLayout, source)
    const date = new Date()
    const stamp = `${date.getFullYear()}${String(date.getMonth() + 1).padStart(2, '0')}${String(date.getDate()).padStart(2, '0')}`
    const { vendorId, productId, profile } = current.info
    const model = profile
      ? `charybdis-${productId === 0x1834 ? 'mini' : 'nano'}`
      : `via-${vendorId.toString(16)}-${productId.toString(16)}`
    const url = URL.createObjectURL(new Blob([json], { type: 'application/json' }))
    const link = document.createElement('a')
    link.href = url
    link.download = `${model}-${stamp}.json`
    link.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
    notify.success('Configuration exported.')
  } catch (error) {
    notify.error(`Could not export configuration: ${errorText(error)}`)
  } finally {
    backupTask.value = null
  }
}

async function upload(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  const current = session.value
  input.value = ''
  if (!file || !current || blocked.value) return
  if (file.size > 1024 * 1024) {
    notify.error('The configuration file is too large (limit: 1 MiB).')
    return
  }
  const accepted = await confirm({
    title: 'Overwrite keyboard configuration?',
    message: `Importing ${file.name} replaces the settings in the backup on this keyboard. Export your current configuration first if you want to keep it.`,
    confirmLabel: 'Import configuration',
    danger: true,
  })
  const activeLayout = layout.value
  if (!accepted || session.value !== current || !activeLayout || blocked.value) return
  backupTask.value = 'import'
  let started = false
  try {
    await flushWrites()
    const summary = await importConfig(current, activeLayout, await file.text(), value => {
      started = true
      progress.value = value
    })
    notify.success(`Configuration imported.${summary.skipped.length ? ` Skipped: ${summary.skipped.join(', ')}.` : ''}`)
  } catch (error) {
    const cause = error instanceof Error && error.cause ? ` ${errorText(error.cause)}` : ''
    notify.error(`Could not import configuration: ${errorText(error)}${cause}`)
  } finally {
    if (started && session.value === current) {
      invalidate()
      if (status.value === 'connected') await loadSettings()
    }
    progress.value = null
    backupTask.value = null
  }
}
</script>

<template>
  <div v-if="session" class="mx-auto max-w-[800px] space-y-4 pb-4 text-sm">
    <section class="space-y-2 rounded-box bg-base-200 p-4 sm:p-6">
      <h1 class="text-lg font-bold text-balance">About your keyboard</h1>
      <p>{{ modelName ?? 'Charybdis' }}<template v-if="session.info.argos"> running Argos 0x{{ session.info.argos.protocolVersion.toString(16).padStart(3, '0').toUpperCase() }}</template></p>
    </section>

    <section v-if="session.pointer" class="space-y-3 rounded-box bg-base-200 p-4 sm:p-6" aria-labelledby="trackball-heading">
      <h2 id="trackball-heading" class="text-lg font-bold text-balance">Trackball settings</h2>
      <p v-if="pointerError" role="alert" class="alert alert-error alert-soft">{{ pointerError }}</p>
      <div v-else-if="!device" role="status" class="skeleton h-32" aria-label="Reading trackball settings" />
      <template v-else>
        <div class="grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)] items-center gap-x-6 gap-y-4 [&>label]:text-right">
          <template v-for="option in autoOptions" :key="option.key">
            <label :for="option.key">{{ option.label }}</label>
            <input
              :id="option.key" type="checkbox" class="toggle"
              :checked="device[option.key]" :disabled="blocked || pending.has(option.key)"
              @change="changeAutoOption(option, $event)"
            >
          </template>
          <label for="auto-mouse-timeout">Auto mouse timeout (ms)</label>
          <input
            id="auto-mouse-timeout" type="number" min="0" max="65535" step="1" required
            class="input input-sm w-28 max-w-full tabular-nums"
            :value="device.timeout" :disabled="blocked || pending.has('timeout')" @change="changeTimeout"
          >
        </div>

        <h3 id="pointing-mode-heading" class="divider my-5 text-sm">Pointing modes configuration</h3>
        <div class="grid items-start gap-3 sm:grid-cols-[minmax(0,30%)_minmax(0,1fr)]">
          <ul class="menu w-full max-h-58 flex-nowrap overflow-y-auto bg-base-300" aria-labelledby="pointing-mode-heading">
            <li v-for="([label], index) in modes" :key="index">
              <button
                type="button" class="w-full rounded-field border-s-4 border-transparent text-left"
                :class="index === modeIndex && 'border-s-primary bg-base-100'"
                :aria-pressed="index === modeIndex"
                @click="modeIndex = index; direction = null"
              >{{ label }}</button>
            </li>
          </ul>
          <div v-if="mode" class="min-w-0 space-y-4 sm:pt-2" aria-label="Pointing mode settings">
            <p class="rounded-box bg-info/10 px-4 py-3 text-pretty text-info">{{ modes[modeIndex]?.[1] }}</p>
            <div class="grid items-center gap-x-6 gap-y-4 sm:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
              <label for="activate-on-layer" class="sm:text-right">Auto activate on layer:</label>
              <select
                id="activate-on-layer" class="select w-full max-w-50"
                :value="mode.activateOnLayer" :disabled="blocked || pending.has(`${modeIndex}:activateOnLayer`)"
                @change="changeLayer"
              >
                <option value="0">None</option>
                <option v-for="(name, index) in layerNames.slice(1)" :key="index" :value="index + 1">{{ index + 1 }} {{ name }}</option>
              </select>
              <SettingsRange
                label="DPI" :value="mode.dpi" :min="mode.minDpi" :max="mode.maxDpi" :step="mode.dpiStep"
                :disabled="blocked || !mode.dpiStep || pending.has(`${modeIndex}:dpi`)"
                @change="value => changeMode('dpi', value, (pointer, index) => pointer.setDpi(index, value), true)"
              />
              <template v-for="axis in axes" :key="axis.field">
                <label :for="axis.field" class="sm:text-right">{{ axis.label }}</label>
                <input
                  :id="axis.field" type="checkbox" class="toggle"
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

    <section v-if="session.argos" class="space-y-3 rounded-box bg-base-200 p-4 sm:p-6" aria-labelledby="terms-heading">
      <h2 id="terms-heading" class="text-lg font-bold text-balance">Term settings</h2>
      <div class="rounded-box bg-info/10 px-4 py-3 text-pretty text-info">
        <p>Combo term sets how far apart you can press the keys of a combo and still trigger it.</p>
        <p>Tapping term is the time that separates a tap from a hold. This firmware stores the global value but uses its built-in default unless a tap dance has its own tapping term.</p>
        <p>Flow tap treats tap-hold keys as taps during fast typing so home-row modifiers don’t trigger by accident. Set it to 0 to disable it.</p>
        <p>Quick tap term sets how soon after a tap you can hold the same key to repeat the tap instead of activating its hold action. Set it to 0 to disable quick tap. It applies to mod-tap and layer-tap keys.</p>
      </div>
      <p v-if="termError" role="alert" class="alert alert-error alert-soft">{{ termError }}</p>
      <div v-else-if="!terms || !termMax" role="status" class="skeleton mt-5 h-32" aria-label="Reading term settings" />
      <div v-else class="mx-auto grid max-w-[43rem] items-center gap-x-6 gap-y-4 py-2 sm:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
        <SettingsRange
          v-for="field in termFields" :key="field.key" :label="field.label" :value="terms[field.key]"
          :min="0" :max="termMax[field.key]" :step="1" unit="ms" :disabled="blocked || pending.has(field.key)"
          @change="value => changeTerm(field, value)"
        />
      </div>
    </section>

    <section class="space-y-3 rounded-box bg-base-200 p-4 sm:p-6" aria-labelledby="backup-heading">
      <h2 id="backup-heading" class="text-lg font-bold text-balance">Export / Import configuration</h2>
      <p>Version 1 and 2 backups lack required keyboard identification. Export a new backup from the source keyboard.</p>
      <div class="grid grid-cols-[max-content_minmax(0,15rem)] items-center justify-center gap-x-4 gap-y-2">
        <span>Export</span>
        <button type="button" class="btn" :disabled="blocked" @click="download">
          {{ backupTask === 'export' ? 'Exporting…' : 'Export' }}
        </button>
        <label for="import-config">Import</label>
        <input id="import-config" type="file" class="file-input w-full" accept=".json,application/json" :disabled="blocked" @change="upload">
        <div v-if="backupTask" class="col-span-2 space-y-1 text-center" role="status">
          <p v-if="backupTask === 'export'">Reading configuration…</p>
          <p v-else-if="progress">Restoring {{ progress.section.toLowerCase() }} ({{ progress.completed }}/{{ progress.total }})…</p>
          <p v-else>Validating configuration…</p>
          <progress
            class="progress progress-primary w-full" :value="progress?.completed" :max="progress?.total ?? 1"
            :aria-label="backupTask === 'import' ? 'Import progress' : 'Export progress'"
          />
        </div>
      </div>
    </section>
  </div>
</template>
