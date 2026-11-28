import { expect, it, vi } from 'vitest'
import { createOwnedQueue } from './ownedQueue'

it('drops queued tasks of an owner replaced while an earlier task is pending', async () => {
  let owner = 'keyboard A'
  const queue = createOwnedQueue(() => owner)
  const ran: string[] = []
  const { promise: firstWrite, resolve: finishFirstWrite } = Promise.withResolvers<void>()
  const first = queue(async () => { ran.push('first'); await firstWrite; return true })
  const second = queue(async () => { ran.push('second'); return true })
  await vi.waitFor(() => expect(ran).toEqual(['first']))
  owner = 'keyboard B' // reconnected while the first write is still on the wire
  finishFirstWrite()
  expect(await first).toBe(true)
  expect(await second).toBe(false)
  expect(ran).toEqual(['first'])
  expect(await queue(async () => { ran.push('third'); return true })).toBe(true)
  expect(ran).toEqual(['first', 'third'])
})

it('keeps running after a task throws', async () => {
  const queue = createOwnedQueue(() => 'keyboard')
  const failed = queue(async () => { throw new Error('write failed') })
  await expect(failed).rejects.toThrow('write failed')
  expect(await queue(async () => true)).toBe(true)
})
