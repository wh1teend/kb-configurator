import {
  BKBOOT_VIA_CAPABILITY, BKBOOT_VIA_ENTER, BKBOOT_VIA_VALUE,
  EXPANDED_MACRO_BYTES, EXPANDED_MACRO_COUNT, EXPANDED_TAP_DANCE_COUNT, LAYER_META_EVENTS_VERSION,
  LAYER_META_HOST_VERSION, LAYER_META_LONG_NAME_VERSION, LAYER_STATE_BITS, LAYER_STATE_MASK_MAX,
  RAW_HID_REPORT_ID, REPORT_SIZE, TAP_HOLD_FLOW, TEXT_SLOT_COUNT, TEXT_SLOT_KEYCODE_BASE, TEXT_SLOT_V1_COUNT,
  TEXT_SLOT_V1_VERSION, TEXT_SLOT_VERSION, VIA_CUSTOM_CHANNEL, VIA_GET_CUSTOM, VIA_SET_CUSTOM, VIA_UNHANDLED,
} from '../../generated/protocol'
import type { HidDeviceLike, HidInputReport } from '../hid/types'
import { BASTARDKB_VENDOR_ID } from '../hid/webhid'
import { KEYBOARD_VARIANTS, MODELS, normalizeHardware, type HardwareConfig, type ModelId } from '../keyboards'
import { charybdisProfile, type BastardKbProductId } from '../protocol/profiles'
import { uint } from '../protocol/bytes'
import { HostOs } from '../protocol/osProfile'
import { createSimulatedBkboot, type SimulatedBkboot } from './bkboot'
import miniKeymap from './defaults/charybdis_3x6.json'
import nanoKeymap from './defaults/charybdis_3x5.json'
import vendorDefaults from './defaults/vendor.json'
import { simulateLayerMeta } from './layerMeta'
import { simulateTextSlots } from './textSlots'
import { simulateOsProfiles, simulateTapHold } from './typingProfiles'

/** Configure simulated firmware for a model and its physical hardware, or load a compiled fixture. */
export type SimulatedDeviceOptions = (
  | { model: ModelId; hardware: HardwareConfig; variant?: never; productId?: never }
  | { variant: string; model?: never; hardware?: never; productId?: never }
  | { productId: BastardKbProductId; model?: never; hardware?: never; variant?: never }
) & {
  /** Override the encoder-map handler on variants that have encoder slots. */
  encoders?: boolean
  pointer?: boolean
  argos?: boolean
  /** Default: enabled for the EC11 demo, disabled for the VIA-only demo. */
  textSlots?: boolean
  /** Default: enabled for the EC11 demo, disabled for the VIA-only demo. */
  layerMeta?: boolean
  /** Initial simulated secure state; locked by default. */
  secureUnlocked?: boolean
  /** Expanded firmware by default for composed Argos demos; legacy fixture forms retain old limits. */
  expanded?: boolean
  /** Override expanded Text Slots heap capacity for simulator fault tests. */
  textSlotHeapSize?: number
  /** Optional Tap-hold v1 and OS profile v1 extensions; enabled by default in composed expanded demos. */
  tapHold?: boolean
  osProfile?: boolean
  /** Defaults to macOS for demo profile selection. */
  detectedOs?: HostOs
  /** Upgrade an enabled layer metadata extension to v4 events. */
  layerEvents?: boolean
  /** Emulate the separate signed-updater USB device. */
  bkboot?: boolean
}

/** An in-memory Raw HID keyboard with controls for the next reply. */
export interface SimulatedDevice extends HidDeviceLike {
  readonly updater?: SimulatedBkboot
  dropNextReply(): void
  delayNextReply(ms: number): void
  emitUnsolicited(bytes: ArrayLike<number>): void
  /** Whether the simulated firmware currently exposes switch state. */
  readonly secureUnlocked: boolean
  /** Update a simulated physical key's pressed state. */
  pressKey(row: number, col: number, down: boolean): void
  /** Switch the simulated firmware between locked and unlocked. */
  setSecureUnlocked(unlocked: boolean): void
  /** Trigger a text slot without assigning it to a matrix key. */
  pressTextSlot(slot: number): void
  /** Change simulated active/default layer bitmasks (emits if subscribed). */
  setLayerState(active: number, fallback?: number): void
}

const ec11Defaults = {
  'charybdis-3x6-ec11': {
    keymap: miniKeymap.map(layer => layer.flat()),
    encoders: [[0xda, 0xd9, 0, 0], [0xa9, 0xaa, 0, 0], [0x012b, 0x032b, 0, 0], [0xdc, 0xdb, 0, 0]],
  },
  'charybdis-3x5-ec11': {
    keymap: nanoKeymap.map(layer => layer.flat()),
    encoders: [[0xda, 0xd9, 0, 0], [1, 1, 0, 0], [0x012b, 0x032b, 0, 0], [0xa9, 0xaa, 0, 0], [0xdc, 0xdb, 0, 0], [1, 1, 0, 0], [1, 1, 0, 0]],
  },
}
const defaults: Record<string, { keymap: number[][]; encoders: number[][] }> = { ...ec11Defaults, ...vendorDefaults }
const pointingTypes = { none: 0, procyon: 1, trackball: 2, cirque: 3 } as const

function compositionDefaults(model: ModelId, { left, right }: HardwareConfig) {
  if (model.startsWith('charybdis')) {
    if (left.pointer !== 'none' && right.pointer === 'none') return `${model}-left`
    if (left.encoder && left.pointer === 'none' && !right.encoder && right.pointer === 'trackball'
      && (model === 'charybdis-3x5' || model === 'charybdis-3x6')) return `${model}-ec11`
  }
  const pointer = left.pointer === 'none' ? right.pointer : left.pointer
  if (pointer === 'procyon' && (model === 'dilemma-3x5-3' || model === 'dilemma-4x6-4')) return `${model}-procyon`
  if (pointer === 'trackball' && model === 'dilemma-3x5-3') return `${model}-trackball`
  return model
}

/** Simulate an EC11 or vendor firmware's HID handling without a physical keyboard. */
export function createSimulatedDevice(options: SimulatedDeviceOptions): SimulatedDevice {
  const { pointer = true, argos = true, textSlots: hasTextSlots = argos, layerMeta: hasLayerMeta = argos } = options
  const model = options.model && MODELS.find(board => board.id === options.model)
  const legacyEc11 = options.productId === 0x1832 || options.productId === 0x1834
  const variant = options.model ? undefined : options.variant !== undefined
    ? KEYBOARD_VARIANTS.find(board => board.id === options.variant)
    : KEYBOARD_VARIANTS.find(board => board.productId === options.productId && board.handedness === 'right' && board.ec11 === legacyEc11)
  const board = model || variant
  if (!board) throw new Error(`Unknown demo keyboard: ${options.model ?? options.variant ?? options.productId}`)
  const { productId } = board
  const hardware = model && options.hardware ? normalizeHardware(model, options.hardware) : undefined
  const id = hardware && model ? compositionDefaults(model.id, hardware) : board.id
  const handedness = hardware ? (hardware.left.pointer !== 'none' ? 'left' : 'right') : variant!.handedness
  const updater = options.bkboot ? createSimulatedBkboot(`demo/${id}:sim`, handedness) : undefined
  const pointingType = pointingTypes[hardware ? hardware[handedness].pointer : variant!.pointing]
  const profile = charybdisProfile(productId, productId === 0x1837 && pointingType !== 1 ? 3 : pointingType)
  const compiled = defaults[id]
  if (!profile || profile.ledCount === undefined || !compiled) throw new Error(`Missing demo firmware data for ${id}`)
  const { rows, cols, ledCount } = profile
  const encodersEnabled = options.encoders ?? !(legacyEc11 && !argos)
  const encoderCount = !encodersEnabled ? 0 : hardware
    ? Number(hardware.left.encoder) + Number(hardware.right.encoder)
    : (compiled.encoders[0]?.length ?? 0) / 2
  const customRotation = hardware && [
    ...(hardware.left.encoder ? [0xa9, 0xaa] : []), // volume up/down, left
    ...(hardware.right.encoder ? [0xda, 0xd9] : []), // wheel up/down, right
  ]
  const encoderStride = encoderCount * 2
  const expanded = options.expanded ?? Boolean(options.model && argos)
  const latest = Boolean(options.model && expanded && argos)
  const layers = expanded ? LAYER_STATE_BITS : argos || productId === 0x1836 || productId === 0x1837 ? 8 : Math.max(4, compiled.keymap.length)
  const rgbLayers = expanded ? LAYER_STATE_BITS : 10
  const macroCount = expanded ? EXPANDED_MACRO_COUNT : 16
  let secureUnlocked = options.secureUnlocked ?? false
  const matrix = new Uint8Array(rows) // All built-in targets fit one byte per row.
  let heldLayers = 0 // Layers held by simulated MO presses.
  const layerSize = rows * cols
  const layerBytes = layerSize * 2
  const keyBytes = new Uint8Array(layers * layerBytes)
  const keys = new DataView(keyBytes.buffer)
  const encoders = new Uint16Array(layers * encoderStride)
  // Non-Argos RP2040 defaults: 4096 bytes minus core/VIA, keys, and optional encoder map.
  const macros = new Uint8Array(expanded ? EXPANDED_MACRO_BYTES : argos ? 8192 : 4096 - 41 - keys.byteLength - encoders.byteLength)

  const resetKeymap = () => {
    for (let layer = 0; layer < layers; layer++) {
      const keymap = compiled.keymap[layer]
      for (let i = 0; i < layerSize; i++) {
        keys.setUint16(layer * layerBytes + i * 2, keymap?.[i] ?? 1) // KC_TRNS above the compiled layers.
      }
      if (encoderStride) {
        const encoderMap = !customRotation || id.endsWith('-ec11') ? compiled.encoders[layer] : customRotation
        const start = layer * encoderStride
        for (let i = 0; i < encoderStride; i++) encoders[start + i] = encoderMap?.[i] ?? 1
      }
    }
  }
  resetKeymap()

  let opened = false
  let generation = 0
  let nextReply: number | 'drop' | undefined
  const listeners = new Set<(event: HidInputReport) => void>()
  const emit = (data: DataView) => {
    if (opened) for (const listener of listeners) listener({ data })
  }
  const heapSize = expanded ? uint(options.textSlotHeapSize ?? 24576, 0xffff, 'Text slot heap size') : 0
  const textSlots = hasTextSlots ? simulateTextSlots(emit, expanded ? TEXT_SLOT_VERSION : TEXT_SLOT_V1_VERSION, heapSize) : null
  const layerMeta = hasLayerMeta ? simulateLayerMeta(layers,
    (options.layerEvents ?? latest) ? LAYER_META_EVENTS_VERSION : expanded ? LAYER_META_LONG_NAME_VERSION : LAYER_META_HOST_VERSION, emit) : null
  const osProfiles = (options.osProfile ?? latest) ? simulateOsProfiles(layers,
    uint(options.detectedOs ?? HostOs.MacOS, HostOs.IOS, 'Detected host OS'), layer => layerMeta?.applyDefaultLayer(layer)) : null

  const rgbMax = board.family === 'Dilemma' ? 176 : 255
  const rgb = { enabled: true, brightness: board.family === 'Dilemma' ? 128 : 64, hue: 0, sat: 255, speed: 32, effect: 13 }
  const rgbEeprom = { ...rgb }
  const comboCount = 24
  const comboKeys = 4
  const tapDanceCount = expanded ? EXPANDED_TAP_DANCE_COUNT : 50
  const combos = Array.from({ length: comboCount }, () => new Uint16Array(1 + comboKeys))
  const taps = Array.from({ length: tapDanceCount }, () => new Uint16Array(5))
  const leds = new Uint8Array(rgbLayers * ledCount * 6)
  for (let layer = 1; layer < rgbLayers; layer++) {
    const color = fullSaturationRgb((layer * 36) & 255).map(value => Math.trunc(value * rgb.brightness / rgbMax))
    color.push(0, 1, 1)
    for (let i = 0; i < ledCount; i++) leds.set(color, (layer * ledCount + i) * 6)
  }
  let theme = 16
  let welcome = 0
  let tappingTerm = 200
  let comboTerm = 50
  let flowTerm = 150
  let quickTerm = 200
  const tapHold = (options.tapHold ?? latest) ? simulateTapHold(rows, cols, () => ({
    flags: flowTerm ? TAP_HOLD_FLOW : 0, quick: quickTerm, flow: flowTerm,
  })) : null
  let autoMouse = 0
  let autoPrecision = 0
  let autoMouseTime = 0
  const modes = Array.from({ length: 14 }, (_, mode) => ({
    step: mode === 0 ? 6 : 4,
    maxSteps: mode === 0 ? 30 : 20,
    invert: [0, 0],
    layer: 0,
    customKeys: new Uint16Array(4),
  }))

  function keyAddress(layer: number, row: number, col: number) {
    return layer < layers && row < rows && col < cols ? layer * layerBytes + 2 * (row * cols + col) : -1
  }

  function viaCommand(data: Uint8Array<ArrayBuffer>, view: DataView): boolean {
    const cmd = data[0]
    switch (cmd) {
      case 0x01: view.setUint16(1, 0x000d); break
      case 0x02: {
        if (data[1] !== 0x03) return false
        const offset = data[2]!
        const count = Math.min(28, matrix.length - offset)
        for (let i = 0; i < count; i++) data[3 + i] = secureUnlocked ? matrix[offset + i]! : 0
        break
      }
      case 0x04:
      case 0x05: {
        const address = keyAddress(data[1]!, data[2]!, data[3]!)
        if (cmd === 0x04) view.setUint16(4, address < 0 ? 0 : keys.getUint16(address))
        else if (address >= 0) keys.setUint16(address, view.getUint16(4))
        break
      }
      case 0x06: resetKeymap(); break
      case VIA_SET_CUSTOM:
      case VIA_GET_CUSTOM:
      case 0x09:
        if (data[1] === VIA_CUSTOM_CHANNEL) {
          if (updater && data[2] === BKBOOT_VIA_VALUE) {
            if (cmd === VIA_GET_CUSTOM) data.set(BKBOOT_VIA_CAPABILITY, 3)
            else if (cmd === VIA_SET_CUSTOM && data[3] === BKBOOT_VIA_ENTER) updater.enter()
            else return false
            return true
          }
          return (textSlots?.command(data) || layerMeta?.command(data) || tapHold?.(data) || osProfiles?.(data)) ?? false
        }
        if (data[1] !== 3 || !ledCount) return false
        if (cmd === 0x09) { Object.assign(rgbEeprom, rgb); break }
        switch (data[2]) {
          case 1:
            if (cmd === VIA_GET_CUSTOM) data[3] = Math.floor(rgb.brightness * 255 / rgbMax)
            else if (rgb.enabled) rgb.brightness = Math.floor(data[3]! * (rgbMax + 1) / 256)
            break
          case 2:
            if (cmd === VIA_GET_CUSTOM) data[3] = rgb.enabled ? rgb.effect : 0
            else {
              rgb.enabled = data[3] !== 0
              if (rgb.enabled) rgb.effect = Math.min(44, data[3]!)
            }
            break
          case 3:
            if (cmd === VIA_GET_CUSTOM) data[3] = rgb.speed
            else rgb.speed = data[3]!
            break
          case 4:
            if (cmd === VIA_GET_CUSTOM) { data[3] = rgb.hue; data[4] = rgb.sat }
            else if (rgb.enabled) { rgb.hue = data[3]!; rgb.sat = data[4]! }
            break
        }
        break
      case 0x0c: data[1] = macroCount; break
      case 0x0d: view.setUint16(1, macros.length); break
      case 0x0e:
      case 0x0f:
      case 0x12:
      case 0x13: {
        const buffer = cmd === 0x0e || cmd === 0x0f ? macros : keyBytes
        const offset = view.getUint16(1)
        for (let i = 0; i < Math.min(data[3]!, 28); i++) {
          if (cmd === 0x0e || cmd === 0x12) data[4 + i] = buffer[offset + i] ?? 0
          else buffer[offset + i] = data[4 + i]!
        }
        break
      }
      case 0x10: macros.fill(0); break
      case 0x11: data[1] = layers; break
      case 0x14:
      case 0x15: {
        if (!encoderCount || (hardware && data[2]! >= encoderCount)) return false
        const index = data[1]! < layers && data[2]! < encoderCount
          ? data[1]! * encoderStride + data[2]! * 2 + Number(data[3] === 0)
          : -1
        if (cmd === 0x14) view.setUint16(4, encoders[index] ?? 0)
        else if (index >= 0) encoders[index] = view.getUint16(4)
        break
      }
      default: return false
    }
    return true
  }

  function pointerCommand(data: Uint8Array<ArrayBuffer>, view: DataView) {
    const id = data[3]!
    const mode = modes[id]
    switch (data[2]) {
      case 1:
        if (!mode) break // Firmware reads out-of-bounds for invalid modes; the client never sends these.
        view.setUint16(4, 100 + mode.step * 100, true)
        view.setUint16(6, 100, true)
        data[8] = 100
        view.setUint16(9, 100 + mode.maxSteps * 100, true)
        data[11] = mode.invert[0]!
        data[12] = mode.invert[1]!
        if (id >= 9) for (let i = 0; i < 4; i++) view.setUint16(13 + i * 2, mode.customKeys[i]!, true)
        data[21] = mode.layer
        break
      case 2:
        if (mode) mode.step = Math.trunc((view.getUint16(4, true) - 100) / 100) & 255
        break
      case 3:
        if (mode && data[4]! < 2) mode.invert[data[4]!] = Number(data[5] !== 0)
        break
      case 4:
        data[3] = pointingType
        data.fill(0, 4, 18)
        data[18] = autoMouse
        data[19] = autoPrecision
        break
      case 5: autoMouse = Number(data[3] !== 0); break
      case 6: autoPrecision = Number(data[3] !== 0); break
      case 7:
        if (mode && id >= 9) for (let i = 0; i < 4; i++) mode.customKeys[i] = view.getUint16(4 + i * 2, true)
        break
      case 8: if (mode) mode.layer = data[4]!; break
      case 9: view.setUint16(3, autoMouseTime); break
      case 10: autoMouseTime = view.getUint16(3); break
    }
  }

  // undefined means unsupported (VIA FF); false means handled silently by Argos.
  function argosCommand(data: Uint8Array<ArrayBuffer>, view: DataView): boolean | undefined {
    const index = data[2]!
    switch (data[1]) {
      case 1:
        view.setUint16(2, 7)
        data.set([tapDanceCount, comboCount, comboKeys, theme, 0, 0, 8, welcome], 4)
        view.setUint16(12, tappingTerm)
        view.setUint16(14, comboTerm)
        data[16] = Number(handedness === 'left')
        break
      case 2: {
        const combo = combos[index]
        if (!combo) return false
        data[3] = 1
        view.setUint16(4, combo[0]!, true)
        for (let i = 0; i < comboKeys; i++) view.setUint16(8 + i * 2, combo[i + 1]!, true)
        break
      }
      case 3:
      case 4:
      case 0x0f: return false
      case 6: theme = index; break
      case 7:
        for (let i = 0; i < 5; i++) view.setUint16(3 + i * 2, taps[index]?.[i] ?? 0, true)
        break
      case 8: {
        const tap = taps[index]
        if (tap) for (let i = 0; i < 5; i++) tap[i] = view.getUint16(3 + i * 2, i === 4)
        break
      }
      case 0x0c:
        if (!pointer || !pointingType) return undefined
        pointerCommand(data, view)
        break
      case 0x0e: {
        const combo = combos[index]
        if (!combo) break // Invalid writes are unsafe in C; don't emulate memory corruption.
        for (let part = 0; part <= comboKeys; part++) {
          const burst = new Uint8Array(REPORT_SIZE)
          burst[0] = 0x90
          emit(new DataView(burst.buffer))
          const value = view.getUint16(3 + part * 2)
          if (part === 0) combo[0] = value
          else if (!value || !combo.subarray(1).includes(value)) {
            combo[part] = value
            let deleted = 0
            for (let i = 1; i < comboKeys; i++) {
              if (combo[i] === 0) {
                combo.copyWithin(i, i + 1)
                combo[comboKeys - deleted++] = 0
              }
            }
          }
        }
        break
      }
      case 0x10: welcome = Number(index !== 0); break
      case 0x11: tappingTerm = view.getUint16(2); break
      case 0x12: comboTerm = view.getUint16(2); break
      case 0x13: {
        const address = keyAddress(index, data[3]!, data[4]!)
        const current = address < 0 ? 0 : keys.getUint16(address)
        const action = data[7]!
        const keycode = view.getUint16(5)
        const existing = current >= 0x5700 && current < 0x5700 + tapDanceCount
        const tapIndex = existing ? current - 0x5700 : Math.max(0, taps.findIndex(tap => !tap[0] && !tap[1] && !tap[2] && !tap[3]))
        const tap = taps[tapIndex]!
        let assigned = 0x5700 + tapIndex
        if (!existing && action !== 0) tap[0] = current
        if (action < 4) tap[action] = keycode
        if (!keycode && !tap[1] && !tap[2] && !tap[3]) {
          assigned = tap[0]!
          tap[0] = 0
        }
        if (address >= 0) keys.setUint16(address, assigned)
        data[2] = tapIndex
        view.setUint16(3, assigned)
        for (let i = 0; i < 4; i++) view.setUint16(5 + i * 2, tap[i]!)
        break
      }
      case 0x14: {
        if (!ledCount) break
        const address = (index * ledCount + data[3]! + data[4]!) * 6
        for (let i = 0; i < 6; i++) data[2 + i] = leds[address + i] ?? 0
        break
      }
      case 0x15: {
        const address = (index * ledCount + data[11]! + data[12]!) * 6
        if (address < leds.length) leds.set([data[5]!, data[6]!, data[7]!, Number(data[8] !== 0), Number(data[9] !== 0), Number(data[10] !== 0)], address)
        break
      }
      case 0x1a:
        switch (index) {
          case 1: view.setUint16(3, flowTerm); break
          case 2: flowTerm = view.getUint16(3); break
          case 3: view.setUint16(3, quickTerm); break
          case 4: quickTerm = view.getUint16(3); break
          default: return false
        }
        break
      default: return undefined
    }
    return true
  }

  return {
    get opened() { return opened },
    vendorId: BASTARDKB_VENDOR_ID,
    productId,
    productName: `${board.label} · Demo`,
    updater,
    async open() {
      if (updater?.active) throw new Error('Simulated keyboard is in updater mode')
      if (opened) return
      opened = true
      generation++
    },
    async close() {
      opened = false
      layerMeta?.stopEvents()
    },
    get secureUnlocked() { return secureUnlocked },
    pressKey(row, col, down) {
      uint(row, rows - 1, 'Row')
      const mask = 1 << uint(col, cols - 1, 'Column')
      const wasDown = (matrix[row]! & mask) !== 0
      matrix[row] = down ? matrix[row]! | mask : matrix[row]! & ~mask
      if (down === wasDown) return
      const code = keys.getUint16(keyAddress(0, row, col))
      if (down && textSlots) {
        const slot = code - TEXT_SLOT_KEYCODE_BASE
        if (slot >= 0 && slot < (expanded ? TEXT_SLOT_COUNT : TEXT_SLOT_V1_COUNT)) textSlots.press(slot)
      }
      // QMK MO(layer) on the base layer, enough for the demo to report layer changes.
      if (code >= 0x5220 && code < 0x5240) {
        const bit = (1 << (code - 0x5220)) >>> 0
        heldLayers = down ? (heldLayers | bit) >>> 0 : (heldLayers & ~bit) >>> 0
        layerMeta?.setLayerState(heldLayers)
      }
    },
    setSecureUnlocked(unlocked) { secureUnlocked = unlocked },
    pressTextSlot(slot) { textSlots?.press(slot) },
    setLayerState(active, fallback) {
      layerMeta?.setLayerState(uint(active, LAYER_STATE_MASK_MAX, 'Active layer mask'),
        fallback === undefined ? undefined : uint(fallback, LAYER_STATE_MASK_MAX, 'Default layer mask'))
    },
    addEventListener(_type, listener) { listeners.add(listener) },
    removeEventListener(_type, listener) { listeners.delete(listener) },
    dropNextReply() { nextReply = 'drop' },
    delayNextReply(ms) {
      if (!Number.isFinite(ms) || ms < 0) throw new RangeError('Invalid simulated delay')
      nextReply = ms
    },
    emitUnsolicited(bytes) {
      const report = new Uint8Array(REPORT_SIZE)
      report.set(bytes)
      emit(new DataView(report.buffer))
    },
    async sendReport(reportId, source) {
      if (!opened) throw new Error('Simulated HID device is closed')
      if (updater?.active) throw new Error('Simulated keyboard is in updater mode')
      if (reportId !== RAW_HID_REPORT_ID || source.byteLength !== REPORT_SIZE) throw new RangeError('Expected a 32-byte Raw HID report with ID 0')
      const report = ArrayBuffer.isView(source)
        ? new Uint8Array(source.buffer, source.byteOffset, source.byteLength).slice()
        : new Uint8Array(source).slice()
      const view = new DataView(report.buffer)
      const reply = argos && report[0] === 0x90 ? argosCommand(report, view) : viaCommand(report, view) || undefined
      if (reply === false) return
      if (reply === undefined) report[0] = VIA_UNHANDLED
      const fault = nextReply
      nextReply = undefined
      if (fault === 'drop') return
      const sentOn = generation
      const deliver = () => { if (generation === sentOn) emit(view) }
      if (fault === undefined) queueMicrotask(deliver)
      else setTimeout(deliver, fault)
    },
  }
}

function fullSaturationRgb(hue: number): [number, number, number] {
  const region = Math.floor(hue * 6 / 255)
  const remainder = ((hue * 2 - region * 85) * 3) & 255
  const q = (255 * (255 - ((255 * remainder) >> 8))) >> 8
  const t = (255 * (255 - ((255 * (255 - remainder)) >> 8))) >> 8
  switch (region) {
    case 0:
    case 6: return [255, t, 0]
    case 1: return [q, 255, 0]
    case 2: return [0, 255, t]
    case 3: return [0, q, 255]
    case 4: return [t, 0, 255]
    default: return [255, 0, q]
  }
}
