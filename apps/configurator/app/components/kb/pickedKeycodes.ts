import { readonly, shallowRef } from 'vue'

const storageKey = 'charybdis.recent-keycodes'
const limit = 12
const codes = shallowRef<readonly number[]>([])
let loaded = false

function isKeycode(code: unknown): code is number {
  return typeof code === 'number' && Number.isInteger(code) && code >= 0 && code <= 0xffff
}

function loadRecent() {
  if (loaded || typeof window === 'undefined') return
  loaded = true
  try {
    const stored: unknown = JSON.parse(window.localStorage.getItem(storageKey) ?? '[]')
    if (Array.isArray(stored)) codes.value = [...new Set(stored.filter(isKeycode))].slice(0, limit)
  } catch { /* The picker still keeps recent assignments for this session. */ }
}

export function recentPickedKeycodes() {
  loadRecent()
  return readonly(codes)
}

export function rememberPickedKeycode(code: number) {
  if (!isKeycode(code)) return
  loadRecent()
  if (codes.value[0] === code) return
  codes.value = [code, ...codes.value.filter(item => item !== code)].slice(0, limit)
  try {
    window.localStorage.setItem(storageKey, JSON.stringify(codes.value))
  } catch { /* Storage may be unavailable or full. */ }
}
