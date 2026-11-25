import { computed, getCurrentScope, onScopeDispose, ref, shallowReactive, toValue, type MaybeRefOrGetter } from 'vue'

const groupOrder = ['navigation', 'layers', 'keycodes', 'actions', 'language'] as const
export type WorkbenchCommandGroup = typeof groupOrder[number]

export interface WorkbenchCommand {
  id: string
  group: WorkbenchCommandGroup
  label: string
  keywords?: readonly string[]
  shortcut?: string
  disabled?: boolean
  run: () => unknown
}

type CommandSource = MaybeRefOrGetter<readonly WorkbenchCommand[]>

// This SPA has one palette per tab; sources are removed with their owning page or layout.
const sources = shallowReactive(new Map<symbol, CommandSource>())
const open = ref(false)
const groups = computed(() => {
  const byId = new Map<string, WorkbenchCommand>()
  for (const source of sources.values()) {
    for (const command of toValue(source)) byId.set(command.id, command)
  }
  const grouped = new Map<WorkbenchCommandGroup, WorkbenchCommand[]>()
  for (const command of byId.values()) {
    const commands = grouped.get(command.group)
    if (commands) commands.push(command)
    else grouped.set(command.group, [command])
  }
  return groupOrder.flatMap(id => {
    const commands = grouped.get(id)
    return commands ? [{ id, commands }] : []
  })
})

function register(source: CommandSource) {
  const id = Symbol()
  sources.set(id, source)
  const unregister = () => { sources.delete(id) }
  if (getCurrentScope()) onScopeDispose(unregister)
  return unregister
}

export function useCommands() {
  return { groups, open, register }
}
