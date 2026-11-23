import { definitionKey, validateCustomDefinition } from '~/lib/customDefinitions'
import type { KeyboardDefinition } from '~/lib/keyboards'

const storageKey = 'charybdis.custom-definitions'

function loadDefinitions(): Record<string, KeyboardDefinition> {
  if (!import.meta.client) return {}
  try {
    const stored = JSON.parse(localStorage.getItem(storageKey) ?? '{}')
    return Object.fromEntries(Object.entries(stored).flatMap(([key, value]) => {
      try {
        const { definition } = validateCustomDefinition(value)
        return key === definitionKey(Number(definition.vendorId), Number(definition.productId)) ? [[key, definition]] : []
      } catch { return [] }
    }))
  } catch { return {} }
}

export function useCustomDefinitions() {
  const stored = useState('custom-definitions', loadDefinitions)

  function update(next: Record<string, KeyboardDefinition>) {
    localStorage.setItem(storageKey, JSON.stringify(next))
    stored.value = next
  }

  return {
    definitions: shallowReadonly(stored),
    find: (vendorId: number, productId: number) => stored.value[definitionKey(vendorId, productId)],
    save(definition: KeyboardDefinition) {
      const key = definitionKey(Number(definition.vendorId), Number(definition.productId))
      update({ ...stored.value, [key]: definition })
    },
    remove(key: string) {
      const next = { ...stored.value }
      delete next[key]
      update(next)
    },
  }
}
