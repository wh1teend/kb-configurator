const themes = [
  'light', 'dark', 'cupcake', 'bumblebee', 'emerald', 'corporate', 'synthwave', 'retro',
  'cyberpunk', 'valentine', 'halloween', 'garden', 'forest', 'aqua', 'lofi', 'pastel',
  'fantasy', 'wireframe', 'black', 'luxury', 'dracula', 'cmyk', 'autumn', 'business',
  'acid', 'lemonade', 'night', 'coffee', 'winter', 'dim', 'nord', 'sunset',
  'caramellatte', 'abyss', 'silk',
]
const storageKey = 'charybdis-theme'

export function useTheme() {
  const theme = useState('charybdis-theme', () => {
    if (import.meta.client) {
      try {
        const stored = localStorage.getItem(storageKey)
        if (stored && themes.includes(stored)) return stored
      } catch {
        // The current tab can still use a theme when storage is blocked.
      }
    }
    return 'dim'
  })

  function setTheme(value: string) {
    if (!themes.includes(value)) return
    theme.value = value
    if (import.meta.client) {
      try {
        localStorage.setItem(storageKey, value)
      } catch {
        // The current tab keeps its selection without storage.
      }
    }
  }

  return { theme: readonly(theme), themes, setTheme }
}
