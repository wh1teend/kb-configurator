import type { KeyboardSession } from './protocol/session'
import { parseMacroBuffer } from '~/utils/macros'

type MacroSource = { via: Pick<KeyboardSession['via'], 'getMacroCount' | 'getMacroBufferSize' | 'getMacroBuffer'> }
const counts = new WeakMap<MacroSource, Promise<number>>()

export function readStoredMacroCount(source: MacroSource) {
  let request = counts.get(source)
  if (!request) {
    request = source.via.getMacroCount().catch((error: unknown) => {
      if (counts.get(source) === request) counts.delete(source)
      throw error
    })
    counts.set(source, request)
  }
  return request
}

async function read(source: MacroSource) {
  const { via } = source
  const count = await readStoredMacroCount(source)
  const capacity = await via.getMacroBufferSize()
  const bytes = await via.getMacroBuffer(0, capacity)
  const { macros, used } = parseMacroBuffer(bytes, count)
  return { macros, capacity, bytes: bytes.subarray(0, used), interrupted: Boolean(bytes.at(-1)) }
}

const snapshots = new WeakMap<MacroSource, ReturnType<typeof read>>()

/** Share both in-flight and completed reads for this connection. */
export function readStoredMacros(source: MacroSource) {
  let request = snapshots.get(source)
  if (!request) {
    request = read(source).catch((error: unknown) => {
      if (snapshots.get(source) === request) snapshots.delete(source)
      throw error
    })
    snapshots.set(source, request)
  }
  return request
}

export function invalidateStoredMacros(source: MacroSource) {
  snapshots.delete(source)
}
