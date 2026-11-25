export type MacroKeyAction = { kind: 'tap' | 'down' | 'up'; keycode: number }
export type MacroAction =
  | { kind: 'text'; text: string }
  | MacroKeyAction
  | { kind: 'delay'; ms: number; original?: Uint8Array; endsMacro?: true }
  | { kind: 'raw'; bytes: Uint8Array; endsMacro?: true }

type MacroFormatIssue =
  | { code: 'missingTerminator'; slot: number }
  | { code: 'asciiOnly' | 'keycode' | 'mustStayLast'; slot: number; step: number }
  | { code: 'delay'; slot: number; step: number; max: number }

export class MacroFormatError extends Error {
  constructor(message: string, readonly issue: MacroFormatIssue) {
    super(message)
  }
}

const PREFIX = 0x01
const DELAY = 0x04
const PIPE = 0x7c
const keyKinds = ['tap', 'down', 'up'] as const
export const MAX_MACRO_DELAY = 0x7fffffff // QMK accumulates decimal digits in a signed int on these boards.

function isTextByte(byte: number) {
  return byte === 0x09 || byte === 0x0a || (byte >= 0x20 && byte <= 0x7e)
}

/** Decode the stream consumed by quantum/send_string/send_string.c, up to the slot's NUL. */
function parseMacro(bytes: Uint8Array): MacroAction[] {
  const actions: MacroAction[] = []
  let offset = 0
  while (offset < bytes.length) {
    const start = offset
    const byte = bytes[offset++]!
    if (byte !== PREFIX) {
      if (isTextByte(byte)) {
        let text = String.fromCharCode(byte)
        while (offset < bytes.length && isTextByte(bytes[offset]!)) text += String.fromCharCode(bytes[offset++]!)
        actions.push({ kind: 'text', text })
      } else {
        while (offset < bytes.length && bytes[offset] !== PREFIX && !isTextByte(bytes[offset]!)) offset++
        actions.push({ kind: 'raw', bytes: bytes.slice(start, offset) })
      }
      continue
    }

    const opcode = bytes[offset]
    if (opcode === undefined) {
      actions.push({ kind: 'raw', bytes: bytes.slice(start), endsMacro: true })
      break
    }
    offset++
    const kind = keyKinds[opcode - 1]
    if (kind) {
      const keycode = bytes[offset]
      if (keycode === undefined) {
        actions.push({ kind: 'raw', bytes: bytes.slice(start), endsMacro: true })
        break
      }
      actions.push({ kind, keycode })
      offset++
    } else if (opcode === DELAY) {
      let digits = ''
      while (offset < bytes.length && bytes[offset]! >= 0x30 && bytes[offset]! <= 0x39) {
        digits += String.fromCharCode(bytes[offset++]!)
      }
      // QMK consumes the first non-digit, which need not be '|', and stops on NUL.
      const terminator = bytes[offset]
      if (terminator !== undefined) offset++
      const ms = Number(digits)
      const ending = terminator === undefined ? { endsMacro: true as const } : {}
      if (ms > MAX_MACRO_DELAY) {
        actions.push({ kind: 'raw', bytes: bytes.slice(start, offset), ...ending })
      } else if (terminator === PIPE && digits === String(ms)) {
        actions.push({ kind: 'delay', ms })
      } else {
        actions.push({ kind: 'delay', ms, original: bytes.slice(start, offset), ...ending })
      }
    } else {
      // An unknown opcode consumes just the prefix and opcode. The next byte starts a new action.
      actions.push({ kind: 'raw', bytes: bytes.slice(start, offset) })
    }
  }
  return actions
}

export function parseMacroBuffer(bytes: Uint8Array, count: number) {
  const macros: MacroAction[][] = []
  let offset = 0
  for (let slot = 0; slot < count; slot++) {
    const end = bytes.indexOf(0, offset)
    if (end < 0) {
      throw new MacroFormatError(`Macro ${slot} is missing its NUL terminator.`, { code: 'missingTerminator', slot })
    }
    macros.push(parseMacro(bytes.subarray(offset, end)))
    offset = end + 1
  }
  return { macros, used: offset }
}

export function serializeMacros(macros: readonly (readonly MacroAction[])[]): Uint8Array {
  const bytes: number[] = []
  for (const [slot, actions] of macros.entries()) {
    for (const [index, action] of actions.entries()) {
      if ('endsMacro' in action && action.endsMacro && index !== actions.length - 1) {
        const step = index + 1
        throw new MacroFormatError(`Macro ${slot}: action ${step} uses the slot terminator and must stay last.`, { code: 'mustStayLast', slot, step })
      }
      switch (action.kind) {
        case 'text':
          for (let i = 0; i < action.text.length; i++) {
            const byte = action.text.charCodeAt(i)
            if (!isTextByte(byte)) {
              throw new MacroFormatError(`Macro ${slot}: use ASCII text, tabs or line breaks.`, { code: 'asciiOnly', slot, step: index + 1 })
            }
            bytes.push(byte)
          }
          break
        case 'tap':
        case 'down':
        case 'up':
          if (!Number.isInteger(action.keycode) || action.keycode < 1 || action.keycode > 0xff) {
            throw new MacroFormatError(`Macro ${slot}: choose an 8-bit keycode from 0x01 to 0xFF.`, { code: 'keycode', slot, step: index + 1 })
          }
          bytes.push(PREFIX, keyKinds.indexOf(action.kind) + 1, action.keycode)
          break
        case 'delay':
          if (!Number.isInteger(action.ms) || action.ms < 0 || action.ms > MAX_MACRO_DELAY) {
            throw new MacroFormatError(`Macro ${slot}: use a whole delay from 0 to ${MAX_MACRO_DELAY} ms.`, {
              code: 'delay', slot, step: index + 1, max: MAX_MACRO_DELAY,
            })
          }
          if (action.original) {
            for (const byte of action.original) bytes.push(byte)
          } else {
            bytes.push(PREFIX, DELAY)
            for (const digit of String(action.ms)) bytes.push(digit.charCodeAt(0))
            bytes.push(PIPE)
          }
          break
        case 'raw':
          for (const byte of action.bytes) bytes.push(byte)
          break
      }
    }
    bytes.push(0)
  }
  return Uint8Array.from(bytes)
}
