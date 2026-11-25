import { afterEach, expect, it, vi } from 'vitest'

const storageKey = 'charybdis.recent-keycodes'

// Re-evaluate module-local state to cover a fresh picker boot from storage.
afterEach(() => {
  vi.unstubAllGlobals()
  vi.resetModules()
})

it('keeps twelve unique assignments in most-recent-first order and persists them', async () => {
  const storage = new Map([[storageKey, '[5,5,4,null,65536,"2"]']])
  vi.stubGlobal('window', {
    localStorage: { getItem: (key: string) => storage.get(key) ?? null, setItem: (key: string, value: string) => storage.set(key, value) },
  })
  const { recentPickedKeycodes, rememberPickedKeycode } = await import('./pickedKeycodes')
  const recent = recentPickedKeycodes()
  expect(recent.value).toEqual([5, 4])
  for (let code = 10; code <= 21; code++) rememberPickedKeycode(code)
  rememberPickedKeycode(15)
  rememberPickedKeycode(0x1_0000)
  expect(recent.value).toEqual([15, 21, 20, 19, 18, 17, 16, 14, 13, 12, 11, 10])
  vi.resetModules()
  const rebuilt = await import('./pickedKeycodes')
  expect(rebuilt.recentPickedKeycodes().value).toEqual(recent.value)
})

it('still records an assignment when local storage is unavailable', async () => {
  vi.stubGlobal('window', { get localStorage(): never { throw new Error('Unavailable') } })
  const { recentPickedKeycodes, rememberPickedKeycode } = await import('./pickedKeycodes')
  rememberPickedKeycode(0)
  expect(recentPickedKeycodes().value).toEqual([0])
})
