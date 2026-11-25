import { useDebounceFn } from '@vueuse/core'
import { HUD_LAYER_COUNT } from '~/generated/protocol'
import { buildHudLayout } from '~/lib/hudLayout'

function readLayerColors() {
  // Canvas converts the Workbench's OKLCH tokens to the sRGB bytes used by the agent.
  const style = getComputedStyle(document.documentElement)
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 1
  const context = canvas.getContext('2d', { willReadFrequently: true })
  if (!context) return
  return Array.from({ length: 8 }, (_, index) => {
    context.fillStyle = style.getPropertyValue(`--layer-${index}`).trim()
    context.fillRect(0, 0, 1, 1)
    const color = context.getImageData(0, 0, 1, 1).data
    return `#${Array.from(color.subarray(0, 3), channel => channel.toString(16).padStart(2, '0')).join('')}`
  })
}

export function useHudLayoutSync(
  paired: () => boolean,
  write: (body: string) => Promise<void>,
  formatError: (error: unknown) => string,
) {
  const { session, status, layout, definition } = useKeyboard()
  const { layerNames, layers, loadLayer } = useKeymap()
  const { language } = useKeyboardLanguage()
  const { t } = useI18n()
  const error = ref('')
  const ready = computed(() => status.value === 'connected' && paired())
  let lastSent = ''
  let epoch = 0
  let writing = false
  let queued = false
  let disposed = false
  let colors: string[] | undefined

  watch([ready, session, layout, definition], () => {
    epoch++
    lastSent = ''
    error.value = ''
  }, { flush: 'sync' })

  const sync = useDebounceFn(async () => {
    const owner = session.value
    const board = layout.value
    const def = definition.value
    const current = epoch
    const names = layerNames.value
    const count = Math.min(names.length, HUD_LAYER_COUNT)
    if (disposed || !ready.value || !owner || !board?.keys.length || !def || !count) return
    if (writing) { queued = true; return }
    writing = true
    const isCurrent = () => !disposed && current === epoch
    try {
      const cached = layers.value
      const legendLanguage = language.value
      // loadLayer synchronizes the shared cache's session before returning any data.
      await loadLayer(0)
      if (!isCurrent() || names !== layerNames.value) return
      // Keep the HID queue responsive by reading one missing layer at a time.
      for (let index = 1; index < count; index++) {
        if (!layers.value.has(index)) await loadLayer(index)
        if (!isCurrent() || names !== layerNames.value) return
      }
      // A cache fill or edit during the read starts a new debounce window.
      if (cached !== layers.value || legendLanguage !== language.value) return
      const frame = Array.from({ length: count }, (_, index) => layers.value.get(index))
      if (!frame.every(layer => layer !== undefined)) return
      colors ??= readLayerColors()
      if (!colors) throw new Error(t('apps.overlay.colorsUnavailable'))
      const { vendorId: vid, productId: pid } = owner.info
      const payload = buildHudLayout({ vid, pid, name: def.name }, board, names, frame, colors, legendLanguage)
      const signature = JSON.stringify(payload)
      if (signature === lastSent) return
      await write(signature)
      if (isCurrent()) {
        lastSent = signature
        error.value = ''
      }
    } catch (cause) {
      if (isCurrent()) error.value = formatError(cause)
    } finally {
      writing = false
      if (queued) {
        queued = false
        if (!disposed && ready.value) void sync()
      }
    }
  }, 1000)

  watch([ready, session, layout, definition, layerNames, layers, language], () => {
    if (ready.value) void sync()
  }, { immediate: true })
  onScopeDispose(() => { disposed = true; sync.cancel() })
  return readonly(error)
}
