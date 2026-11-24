import { REPORT_SIZE } from '../hid/types'
import { LAYER_NAME_MAX_BYTES } from '../protocol/layerMeta'

/** Model legacy names, the RAM-only host layer, and optional v4 subscriptions. */
export function simulateLayerMeta(maxLayers: number, version: 2 | 3 | 4, emit: (report: DataView) => void) {
  const nameMax = version >= 3 ? LAYER_NAME_MAX_BYTES : 16
  let visibleCount = maxLayers
  let hostLayer = 0xFF
  const names = Array.from({ length: maxLayers }, () => new Uint8Array(0))
  let events = false
  let sequence = 0
  let layerState = 0
  let defaultLayerState = 1
  let pending: ReturnType<typeof setTimeout> | undefined
  let lastEvent = -Infinity
  let snapshotPending = false
  let lastLayers = 0
  let lastDefaultLayers = 1
  let savedDefault: number | undefined

  function queueEvent() {
    if (!events || pending !== undefined) return
    pending = setTimeout(() => {
      pending = undefined
      if (!snapshotPending && layerState === lastLayers && defaultLayerState === lastDefaultLayers) return
      snapshotPending = false
      lastLayers = layerState
      lastDefaultLayers = defaultLayerState
      lastEvent = Date.now()
      const view = new DataView(new ArrayBuffer(REPORT_SIZE))
      view.setUint8(0, 0xa7)
      view.setUint8(1, 0x4c)
      view.setUint8(2, sequence++)
      view.setUint32(3, layerState, true)
      view.setUint32(7, defaultLayerState, true)
      view.setUint8(11, Math.max(0, 31 - Math.clz32(layerState | defaultLayerState)))
      emit(view)
    }, Math.max(0, lastEvent + 20 - Date.now()))
  }

  function setEvents(enabled: boolean) {
    if (events === enabled) return
    events = enabled
    snapshotPending = enabled
    if (enabled) queueEvent()
    else if (pending !== undefined) {
      clearTimeout(pending)
      pending = undefined
    }
  }

  function command(report: Uint8Array<ArrayBuffer>) {
    const [command, , value, index = 0, length = 0] = report
    switch (value) {
      case 0x73:
        if (version < 4 || command !== 0x07 || index > 1) return false
        setEvents(index === 1)
        return true
      case 0x74:
        if (command !== 0x08) return false
        report.set([version, maxLayers, visibleCount, nameMax], 3)
        return true
      case 0x75:
        if (index >= maxLayers) return false
        if (command === 0x08) {
          const name = names[index]!
          report[4] = name.length
          report.fill(0, 5, 5 + nameMax)
          report.set(name, 5)
        } else if (command === 0x07 && length <= nameMax) {
          names[index] = report.slice(5, 5 + length)
        } else return false
        return true
      case 0x76:
        if (command !== 0x07 || index < 1 || index > maxLayers) return false
        visibleCount = index
        return true
      case 0x77:
        if (command === 0x08) report[3] = hostLayer
        else if (command === 0x07 && (index === 0xFF || index < visibleCount)) hostLayer = index
        else return false
        return true
      default:
        return false
    }
  }

  return {
    command,
    stopEvents: () => setEvents(false),
    setLayerState(active: number, fallback = defaultLayerState) {
      if (layerState === active && defaultLayerState === fallback) return
      layerState = active
      defaultLayerState = fallback
      queueEvent()
    },
    applyDefaultLayer(layer: number | null) {
      const fallback = layer === null ? savedDefault ?? defaultLayerState : (1 << layer) >>> 0
      savedDefault = layer === null ? undefined : savedDefault ?? defaultLayerState
      if (defaultLayerState === fallback) return
      defaultLayerState = fallback
      queueEvent()
    },
  }
}
