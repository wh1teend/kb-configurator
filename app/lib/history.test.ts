import { computed, shallowReactive } from 'vue'
import { describe, expect, it } from 'vitest'
import { EditHistory } from './history'

const noop = async () => {}

describe('EditHistory', () => {
  it('undoes newest first and redoes oldest first', async () => {
    const history = new EditHistory<string>()
    history.record('key')
    history.record('encoder')
    expect(await history.replay('undo', noop)).toBe('encoder')
    expect(await history.replay('undo', noop)).toBe('key')
    expect(history.canUndo).toBe(false)
    expect(await history.replay('undo', noop)).toBeUndefined()
    expect(await history.replay('redo', noop)).toBe('key')
    expect(await history.replay('redo', noop)).toBe('encoder')
    expect(history.canRedo).toBe(false)
  })

  it('discards the redo branch only when a new edit is recorded', async () => {
    const history = new EditHistory<number>()
    history.record(1)
    history.record(2)
    await history.replay('undo', noop)
    history.record(3)
    expect(history.canRedo).toBe(false)
    expect(await history.replay('undo', noop)).toBe(3)
    expect(await history.replay('undo', noop)).toBe(1)
  })

  it('invalidates the reactive redo state when clearing at the start of history', async () => {
    const history = shallowReactive(new EditHistory<number>())
    const canRedo = computed(() => history.canRedo)
    history.record(1)
    await history.replay('undo', noop)
    expect(canRedo.value).toBe(true)
    history.clear()
    expect(canRedo.value).toBe(false)
    expect([...history.reachableSteps()]).toEqual([])
  })

  it('replays a whole batch as one step and retains the step when writing fails', async () => {
    const history = new EditHistory<{ before: number[]; after: number[] }>()
    const layerCopy = { before: [1, 2, 3], after: [4, 5, 6] }
    history.record(layerCopy)
    const fail = async () => { throw new Error('write failed') }
    await expect(history.replay('undo', fail)).rejects.toThrow('write failed')
    expect(history.canUndo).toBe(true)
    expect(history.canRedo).toBe(false)
    const applied: number[][] = []
    await history.replay('undo', async step => { applied.push(step.before) })
    await expect(history.replay('redo', fail)).rejects.toThrow('write failed')
    expect(history.canUndo).toBe(false)
    expect(history.canRedo).toBe(true)
    await history.replay('redo', async step => { applied.push(step.after) })
    expect(applied).toEqual([[1, 2, 3], [4, 5, 6]])
  })

  it('drops the oldest step when the cap is exceeded', async () => {
    const history = new EditHistory<number>(2)
    for (const index of [1, 2, 3]) history.record(index)
    expect(await history.replay('undo', noop)).toBe(3)
    expect(await history.replay('undo', noop)).toBe(2)
    expect(await history.replay('undo', noop)).toBeUndefined()
  })
})
