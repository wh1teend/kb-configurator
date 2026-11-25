import { keyboardLanguages } from '~/lib/legends'

const storageKey = 'charybdis.keyboard-language'
const defaultLanguage = keyboardLanguages[0]!

export function useKeyboardLanguage() {
  const selected = useState('keyboard-language', () => {
    if (import.meta.client) {
      try {
        const stored = localStorage.getItem(storageKey)
        if (keyboardLanguages.some(language => language.id === stored)) return stored!
      } catch { /* Storage can be blocked by the browser. */ }
    }
    return defaultLanguage.id
  })
  const languageId = computed({
    get: () => selected.value,
    set: (id: string) => {
      if (!keyboardLanguages.some(language => language.id === id)) return
      selected.value = id
      if (import.meta.client) {
        try { localStorage.setItem(storageKey, id) } catch { /* Keep the in-memory choice. */ }
      }
    },
  })
  const language = computed(() => keyboardLanguages.find(item => item.id === selected.value) ?? defaultLanguage)
  return { languageId, language }
}
