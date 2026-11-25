import { encoderSharesPointerSpot, type Handedness, type HardwareConfig, type KeyboardModel, type PointerKind } from './keyboards'

export interface DetectedHardware {
  encoderCount: number | undefined
  encoders: boolean
  pointer?: { side?: Handedness; kind?: Exclude<PointerKind, 'none'> }
}

export function pointingConstraint(stock: HardwareConfig, pointer?: DetectedHardware['pointer']) {
  if (!pointer?.side && !pointer?.kind) return
  const side = pointer.side ?? (stock.left.pointer !== 'none' ? 'left' : 'right')
  return { side, kind: pointer.kind }
}

export function resolveHardware(board: KeyboardModel, detected: DetectedHardware, saved?: HardwareConfig): HardwareConfig {
  const { stock } = board
  const current = saved ?? stock
  const config = { left: { ...current.left }, right: { ...current.right } }
  const pointer = pointingConstraint(stock, detected.pointer)
  if (pointer) {
    const { side } = pointer
    const other = side === 'left' ? 'right' : 'left'
    const stockKind = stock[side].pointer !== 'none' ? stock[side].pointer : stock[other].pointer
    const kind = pointer.kind ?? (config[side].pointer !== 'none' ? config[side].pointer : stockKind === 'none' ? 'trackball' : stockKind)
    if (!saved || (config[side].pointer === 'none' && config[other].pointer === kind)) config[other].pointer = 'none'
    config[side].pointer = kind
  }
  const { encoderCount, encoders } = detected
  const sharesSpot = encoderSharesPointerSpot(board)
  const leftFree = !sharesSpot || config.left.pointer === 'none'
  const rightFree = !sharesSpot || config.right.pointer === 'none'
  if (!encoders || encoderCount === 0) {
    config.left.encoder = config.right.encoder = false
  } else if (encoderCount !== undefined && encoderCount >= 2) {
    config.left.encoder = leftFree
    config.right.encoder = rightFree
  } else {
    config.left.encoder &&= leftFree
    config.right.encoder &&= rightFree
    if ((!config.left.encoder && !config.right.encoder) || (encoderCount === 1 && config.left.encoder && config.right.encoder)) {
      // Keep a known placement where possible; otherwise prefer a half without a pointer.
      const left = leftFree && (!rightFree || config.left.pointer === 'none' || config.right.pointer !== 'none')
      config.left.encoder = left
      config.right.encoder = !left && rightFree
    }
  }
  return config
}

export function encoderLocked(config: HardwareConfig, side: Handedness, count?: number, detected = false) {
  if (count === 0 || (count !== undefined && count >= 2)) return true
  if (!config[side].encoder) return false
  const other = side === 'left' ? 'right' : 'left'
  return count === 1 || (detected && !config[other].encoder)
}

export function changeEncoderSide(config: HardwareConfig, side: Handedness, encoder: boolean, count?: number, detected = false) {
  if (encoderLocked(config, side, count, detected)) return config
  const next = { ...config, [side]: { ...config[side], encoder } }
  if (count === 1 && encoder) {
    const other = side === 'left' ? 'right' : 'left'
    next[other] = { ...next[other], encoder: false }
  }
  return next
}
