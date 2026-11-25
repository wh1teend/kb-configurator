import { describe, expect, it, vi } from 'vitest'
import { invalidateStoredMacros, readStoredMacroCount, readStoredMacros } from './storedMacros'

function reader() {
  return { via: {
    getMacroCount: vi.fn(async () => 2),
    getMacroBufferSize: vi.fn(async () => 5),
    getMacroBuffer: vi.fn(async () => Uint8Array.of(65, 0, 66, 0, 0)),
  } }
}

describe('stored macro snapshots', () => {
  it('reads one buffer even when a second macro is selected before the first loads', async () => {
    const board = reader()
    const first = readStoredMacros(board).then(snapshot => snapshot.macros[0])
    const second = readStoredMacros(board).then(snapshot => snapshot.macros[1])

    expect(await first).toEqual([{ kind: 'text', text: 'A' }])
    expect(await second).toEqual([{ kind: 'text', text: 'B' }])
    await readStoredMacros(board)
    expect(board.via.getMacroBuffer).toHaveBeenCalledExactlyOnceWith(0, 5)
    expect(board.via.getMacroCount).toHaveBeenCalledTimes(1)
  })

  it('reads fresh data after a write invalidates the snapshot', async () => {
    const board = reader()
    await readStoredMacros(board)
    board.via.getMacroBuffer.mockResolvedValueOnce(Uint8Array.of(67, 0, 66, 0, 0))
    invalidateStoredMacros(board)

    expect((await readStoredMacros(board)).macros[0]).toEqual([{ kind: 'text', text: 'C' }])
    expect(board.via.getMacroBuffer).toHaveBeenCalledTimes(2)
  })

  it('shares a lightweight picker count with a later editor read and loads all 128 slots', async () => {
    const board = reader()
    board.via.getMacroCount.mockResolvedValue(128)
    const bytes = new Uint8Array(130)
    bytes[127] = 90
    board.via.getMacroBufferSize.mockResolvedValue(bytes.length)
    board.via.getMacroBuffer.mockResolvedValue(bytes)

    await expect(readStoredMacroCount(board)).resolves.toBe(128)
    expect(board.via.getMacroBuffer).not.toHaveBeenCalled()
    const stored = await readStoredMacros(board)
    expect(stored.macros).toHaveLength(128)
    expect(stored.macros[127]).toEqual([{ kind: 'text', text: 'Z' }])
    expect(board.via.getMacroCount).toHaveBeenCalledTimes(1)
  })
})
