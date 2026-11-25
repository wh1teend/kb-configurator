import {
  EVENT_MAGIC, LAYER_EVENT, LAYER_EVENT_MIN_MS, LAYER_EVENTS_ENABLE, LAYER_META_EVENTS_VERSION,
  LAYER_META_HOST_VERSION, LAYER_META_LONG_NAME_VERSION, LAYER_NAME_MAX_BYTES, LAYER_NAME_V1_V2_MAX_BYTES,
  LAYER_STATE_BITS, NO_LAYER, REPORT_SIZE, VIA_GET_CUSTOM, VIA_LAYER_META_COUNT, VIA_LAYER_META_EVENTS,
  VIA_LAYER_META_HOST, VIA_LAYER_META_INFO, VIA_LAYER_META_NAME, VIA_SET_CUSTOM,
} from '../../generated/protocol'

/** Model legacy names, the RAM-only host layer, and optional v4 subscriptions. */
export function simulateLayerMeta(
  maxLayers: number,
  version: typeof LAYER_META_HOST_VERSION | typeof LAYER_META_LONG_NAME_VERSION | typeof LAYER_META_EVENTS_VERSION,
  emit: (report: DataView) => void,
) {
  const nameMax = version >= LAYER_META_LONG_NAME_VERSION ? LAYER_NAME_MAX_BYTES : LAYER_NAME_V1_V2_MAX_BYTES
  let visibleCount = maxLayers
  let hostLayer: number = NO_LAYER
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
      view.setUint8(0, EVENT_MAGIC)
      view.setUint8(1, LAYER_EVENT)
      view.setUint8(2, sequence++)
      view.setUint32(3, layerState, true)
      view.setUint32(7, defaultLayerState, true)
      view.setUint8(11, Math.max(0, LAYER_STATE_BITS - 1 - Math.clz32(layerState | defaultLayerState)))
      emit(view)
    }, Math.max(0, lastEvent + LAYER_EVENT_MIN_MS - Date.now()))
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
      case VIA_LAYER_META_EVENTS:
        if (version < LAYER_META_EVENTS_VERSION || command !== VIA_SET_CUSTOM || index > LAYER_EVENTS_ENABLE) return false
        setEvents(index === LAYER_EVENTS_ENABLE)
        return true
      case VIA_LAYER_META_INFO:
        if (command !== VIA_GET_CUSTOM) return false
        report.set([version, maxLayers, visibleCount, nameMax], 3)
        return true
      case VIA_LAYER_META_NAME:
        if (index >= maxLayers) return false
        if (command === VIA_GET_CUSTOM) {
          const name = names[index]!
          report[4] = name.length
          report.fill(0, 5, 5 + nameMax)
          report.set(name, 5)
        } else if (command === VIA_SET_CUSTOM && length <= nameMax) {
          names[index] = report.slice(5, 5 + length)
        } else return false
        return true
      case VIA_LAYER_META_COUNT:
        if (command !== VIA_SET_CUSTOM || index < 1 || index > maxLayers) return false
        visibleCount = index
        return true
      case VIA_LAYER_META_HOST:
        if (command === VIA_GET_CUSTOM) report[3] = hostLayer
        else if (command === VIA_SET_CUSTOM && (index === NO_LAYER || index < visibleCount)) hostLayer = index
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
