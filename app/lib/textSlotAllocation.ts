import type { Layout } from './keyboards'
import { layoutEncoderIndices } from './keyboards'
import { textSlotIndex } from './legends'
import type { KeyboardSession } from './protocol/session'

export type TextSlotUsage = ReadonlyMap<number, readonly string[]>

export class TextSlotsFull extends Error {
  constructor(count: number, readonly usage: TextSlotUsage) {
    super(`All ${count} text slots are in use`)
  }
}

export function allocateTextSlot(text: string, count: number, texts: ReadonlyMap<number, string>, usage: TextSlotUsage, splitFrom?: number): number {
  let free: number | undefined
  for (let slot = 0; slot < count; slot++) {
    if (slot === splitFrom) continue
    const referenced = Boolean(usage.get(slot)?.length)
    if (texts.get(slot) === text && (splitFrom === undefined || !referenced)) return slot
    if (free === undefined && !referenced) free = slot
  }
  if (free !== undefined) return free
  throw new TextSlotsFull(count, usage)
}

export async function readTextSlotUsage(
  { info, via, argos, pointer }: KeyboardSession,
  matrix: { rows: number; cols: number },
  layout: Layout | null,
  names: readonly string[],
  isCurrent: () => boolean,
): Promise<TextSlotUsage> {
  const usage = new Map<number, string[]>()
  const record = (code: number, location: string) => {
    const slot = textSlotIndex(code)
    if (slot === undefined) return
    const references = usage.get(slot)
    if (references) references.push(location)
    else usage.set(slot, [location])
  }
  const checkConnection = () => {
    if (!isCurrent()) throw new Error('Keyboard connection changed while reading text slot usage.')
  }
  const encoderCount = info.encoderCount ?? info.profile?.encoderCount
  const encoderIndices = encoderCount === undefined
    ? info.encoders ? layoutEncoderIndices(layout) : []
    : Array.from({ length: encoderCount }, (_, index) => index)
  for (let layer = 0; layer < info.layerCount; layer++) {
    checkConnection()
    const label = names[layer] ? `Layer ${layer} (${names[layer]})` : `Layer ${layer} (hidden)`
    const keys = await via.getLayer(layer, matrix.rows, matrix.cols)
    for (const [index, code] of keys.entries()) {
      if (textSlotIndex(code) !== undefined) record(code, `${label}, key ${Math.floor(index / matrix.cols)},${index % matrix.cols}`)
    }
    for (const encoder of encoderIndices) {
      record(await via.getEncoder(layer, encoder, false), `${label}, encoder ${encoder} CCW`)
      record(await via.getEncoder(layer, encoder, true), `${label}, encoder ${encoder} CW`)
    }
  }
  if (argos && info.argos) {
    for (let index = 0; index < info.argos.comboCount; index++) {
      checkConnection()
      const { result, keys } = await argos.getCombo(index)
      record(result, `Combo ${index}, result`)
      keys.forEach((code, i) => record(code, `Combo ${index}, trigger ${i + 1}`))
    }
    // The Key Actions editor stores its actions in Argos tap dance records.
    for (let index = 0; index < info.argos.tapDanceCount; index++) {
      checkConnection()
      const action = await argos.getTapDance(index)
      record(action.onTap, `Tap Dance ${index}, tap`)
      record(action.onHold, `Tap Dance ${index}, hold`)
      record(action.onDoubleTap, `Tap Dance ${index}, double tap`)
      record(action.onTapHold, `Tap Dance ${index}, tap and hold`)
    }
  }
  if (pointer) {
    for (let mode = 9; mode <= 13; mode++) {
      checkConnection()
      const { customKeys } = await pointer.getModeInfo(mode)
      for (const [direction, code] of Object.entries(customKeys ?? {})) record(code, `Pointer mode ${mode}, ${direction}`)
    }
  }
  checkConnection()
  return usage
}
