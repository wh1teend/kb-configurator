import { describe, expect, it } from 'vitest'
import { changeEncoderSide, encoderLocked, resolveHardware } from './connectedHardware'
import type { HardwareConfig } from './keyboards'

const stock: HardwareConfig = {
  left: { pointer: 'none', encoder: false },
  right: { pointer: 'trackball', encoder: false },
}

function encoderSides(hardware: HardwareConfig) {
  return [hardware.left.encoder, hardware.right.encoder]
}

describe('physical keyboard hardware settings', () => {
  it('honors exact encoder counts, overriding conflicting choices', () => {
    const noEncoders = resolveHardware(stock, { encoderCount: 0, encoders: false }, changeEncoderSide(stock, 'right', true))
    expect(encoderSides(noEncoders)).toEqual([false, false])
    expect(encoderLocked(noEncoders, 'left', 0)).toBe(true)
    const oneEncoder = resolveHardware(stock, { encoderCount: 1, encoders: true })
    expect(encoderSides(oneEncoder)).toEqual([true, false])
    expect(changeEncoderSide(oneEncoder, 'left', false, 1)).toBe(oneEncoder)
    expect(encoderSides(changeEncoderSide(oneEncoder, 'right', true, 1))).toEqual([false, true])
    const twoEncoders = resolveHardware(stock, { encoderCount: 2, encoders: true })
    expect(encoderSides(twoEncoders)).toEqual([true, true])
    expect(encoderLocked(twoEncoders, 'right', 2)).toBe(true)
  })

  it('allows choosing one or both sides when firmware does not report a count', () => {
    const unknownCount = { encoderCount: undefined, encoders: true }
    const initial = resolveHardware(stock, unknownCount)
    expect(encoderSides(initial)).toEqual([true, false])
    expect(changeEncoderSide(initial, 'left', false, undefined, true)).toBe(initial)
    const dual = changeEncoderSide(initial, 'right', true, undefined, true)
    expect(resolveHardware(stock, unknownCount, dual)).toEqual(dual)
    expect(encoderSides(changeEncoderSide(dual, 'left', false, undefined, true))).toEqual([false, true])
  })

  it('moves stock hardware to the reported side and retains explicitly selected secondary hardware', () => {
    const detected = { encoderCount: 0, encoders: false, pointer: { side: 'left', kind: 'cirque' } } as const
    expect(resolveHardware(stock, detected)).toEqual({
      left: { pointer: 'cirque', encoder: false },
      right: { pointer: 'none', encoder: false },
    })
    const saved = resolveHardware(stock, detected, { ...stock, left: { pointer: 'procyon', encoder: false } })
    expect(saved.left.pointer).toBe('cirque')
    expect(saved.right.pointer).toBe('trackball')
  })

  it('does not turn a saved single trackball into two when the new firmware reports the opposite side', () => {
    const detected = { encoderCount: 0, encoders: false, pointer: { side: 'left', kind: 'trackball' } } as const
    expect(resolveHardware(stock, detected, stock)).toEqual({
      left: { pointer: 'trackball', encoder: false },
      right: { pointer: 'none', encoder: false },
    })
  })
})
