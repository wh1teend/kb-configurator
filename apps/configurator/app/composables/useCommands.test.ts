import { describe, expect, it } from 'vitest'
import { effectScope, ref } from 'vue'
import { useCommands } from './useCommands'

const { groups, register } = useCommands()

describe('Workbench command registry', () => {
  it('groups reactive commands and removes them when their scope stops', () => {
    const scope = effectScope()
    const label = ref('Undo')
    const run = () => {}
    scope.run(() => register(() => [
      { id: 'undo', group: 'actions', label: label.value, run },
      { id: 'keymap', group: 'navigation', label: 'Keymap', run },
    ]))
    try {
      expect(groups.value.map(group => group.id)).toEqual(['navigation', 'actions'])
      label.value = 'Отменить'
      expect(groups.value[1]?.commands[0]?.label).toBe('Отменить')
    } finally {
      scope.stop()
    }
    expect(groups.value).toEqual([])
  })

  it('restores the previous command after an overlapping route unregisters', () => {
    const run = () => {}
    const unregister = register([{ id: 'undo', group: 'actions', label: 'Old', run }])
    const unregisterNext = register([{ id: 'undo', group: 'actions', label: 'New', run }])
    try {
      expect(groups.value[0]?.commands.map(({ label }) => label)).toEqual(['New'])
      unregisterNext()
      expect(groups.value[0]?.commands.map(({ label }) => label)).toEqual(['Old'])
    } finally {
      unregisterNext()
      unregister()
    }
    expect(groups.value).toEqual([])
  })
})
