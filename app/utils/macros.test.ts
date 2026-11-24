import { describe, expect, it } from 'vitest'
import { MacroFormatError, MAX_MACRO_DELAY, parseMacroBuffer, serializeMacros } from './macros'

const enter = 0x28
const shift = 0xe1

describe('QMK dynamic macro stream', () => {
  it('encodes text, tap/down/up and decimal delays across NUL-terminated slots', () => {
    const macros = [[
      { kind: 'text', text: 'hello' },
      { kind: 'tap', keycode: enter },
      { kind: 'delay', ms: 50 },
    ], [], [
      { kind: 'down', keycode: shift },
      { kind: 'text', text: '\tA\n' },
      { kind: 'up', keycode: shift },
    ]] as const
    const bytes = Uint8Array.of(104, 101, 108, 108, 111, 1, 1, enter, 1, 4, 53, 48, 124, 0, 0,
      1, 2, shift, 9, 65, 10, 1, 3, shift, 0)
    expect(serializeMacros(macros)).toEqual(bytes)
    expect(parseMacroBuffer(Uint8Array.of(...bytes, 0, 0), 3)).toEqual({ macros, used: bytes.length })
  })

  it('preserves unknown opcodes and bytes without consuming subsequent actions', () => {
    const bytes = Uint8Array.of(1, 0xff, 0x80, 65, 1, 1, enter, 0)
    const { macros } = parseMacroBuffer(bytes, 1)
    expect(macros[0]).toEqual([
      { kind: 'raw', bytes: Uint8Array.of(1, 0xff) },
      { kind: 'raw', bytes: Uint8Array.of(0x80) },
      { kind: 'text', text: 'A' },
      { kind: 'tap', keycode: enter },
    ])
    expect(serializeMacros(macros)).toEqual(bytes)
  })

  it('preserves a would-be 16-bit action as bytes, and never emits an unsupported 16-bit keycode', () => {
    const bytes = Uint8Array.of(1, 5, 0x77, 0x03, 0)
    const { macros } = parseMacroBuffer(bytes, 1)
    expect(macros[0]?.[0]).toEqual({ kind: 'raw', bytes: Uint8Array.of(1, 5) })
    expect(serializeMacros(macros)).toEqual(bytes)
    expect(() => serializeMacros([[{ kind: 'tap', keycode: 0x7703 }]])).toThrow('8-bit keycode')
  })

  it('keeps QMK delay spellings, including a non-pipe delimiter and a slot-ending NUL', () => {
    const bytes = Uint8Array.of(1, 4, 48, 53, 33, 65, 1, 4, 57, 0, 0)
    const { macros } = parseMacroBuffer(bytes, 2)
    expect(macros[0]).toEqual([
      { kind: 'delay', ms: 5, original: Uint8Array.of(1, 4, 48, 53, 33) },
      { kind: 'text', text: 'A' },
      { kind: 'delay', ms: 9, original: Uint8Array.of(1, 4, 57), endsMacro: true },
    ])
    expect(serializeMacros(macros)).toEqual(bytes)
    expect(() => serializeMacros([[...macros[0]!, { kind: 'text', text: 'z' }]])).toThrow('must stay last')
  })

  it('preserves a truncated action without reading or dropping the next slot', () => {
    const bytes = Uint8Array.of(1, 2, 0, 65, 0, 1, 0)
    const { macros } = parseMacroBuffer(bytes, 3)
    expect(macros).toEqual([
      [{ kind: 'raw', bytes: Uint8Array.of(1, 2), endsMacro: true }],
      [{ kind: 'text', text: 'A' }],
      [{ kind: 'raw', bytes: Uint8Array.of(1), endsMacro: true }],
    ])
    expect(serializeMacros(macros)).toEqual(bytes)
  })

  it('rejects missing terminators and text that cannot be represented', () => {
    expect(() => parseMacroBuffer(Uint8Array.of(0, 65), 2)).toThrow('Macro 1 is missing')
    expect(() => serializeMacros([[{ kind: 'text', text: 'a\0b' }]])).toThrow('ASCII text')
    expect(() => serializeMacros([[{ kind: 'text', text: 'é' }]])).toThrow('ASCII text')
    expect(() => serializeMacros([[{ kind: 'tap', keycode: 0 }]])).toThrow('8-bit keycode')
  })

  it('exposes translation keys and parameters without changing diagnostics', () => {
    const missingTerminator = () => parseMacroBuffer(Uint8Array.of(0, 65), 2)
    expect(missingTerminator).toThrow(MacroFormatError)
    expect(missingTerminator).toThrow(expect.objectContaining({
      message: 'Macro 1 is missing its NUL terminator.',
      issue: { code: 'missingTerminator', slot: 1 },
    }))
    expect(() => serializeMacros([[], [{ kind: 'delay', ms: -1 }]])).toThrow(expect.objectContaining({
      issue: { code: 'delay', slot: 1, step: 1, max: MAX_MACRO_DELAY },
    }))
  })
})
