import { describe, expect, it, vi } from 'vitest'
import { createSimulatedDevice } from '../sim/device'
import { LayerMetaClient } from './layerMeta'
import { openSession } from './session'

const NAME = '🙂'.repeat(4) // 16 UTF-8 bytes, not 16 JavaScript code units.

describe('VIA layer metadata', () => {
  it('preserves names and visibility across reconnects without touching key or encoder maps', async () => {
    const device = createSimulatedDevice({ productId: 0x1834 })
    const session = await openSession(device)
    const meta = session.layerMeta!
    try {
      expect(await meta.info()).toEqual({ version: 2, maxLayers: 8, visibleCount: 8, nameMax: 16 })
      expect(await meta.getName(7)).toBe('')
      await session.via.setKeycode(7, 0, 0, 0x1234)
      await session.via.setEncoder(7, 0, false, 0x002b)
      await meta.setVisibleCount(1)
      expect(await session.via.getLayerCount()).toBe(8)
      await meta.setName(7, NAME)
      expect(await meta.getName(7)).toBe(NAME)
      expect(await meta.info()).toMatchObject({ visibleCount: 1 })
      expect(await session.textSlots!.read(0)).toBe('')
    } finally {
      await session.close()
    }
    const reconnected = await openSession(device)
    try {
      const restored = reconnected.layerMeta!
      expect(await restored.info()).toMatchObject({ visibleCount: 1 })
      expect(await restored.getName(7)).toBe(NAME)
      expect(await reconnected.via.getKeycode(7, 0, 0)).toBe(0x1234)
      expect(await reconnected.via.getEncoder(7, 0, false)).toBe(0x002b)
      await restored.setName(7, '')
      expect(await restored.getName(7)).toBe('')
    } finally {
      await reconnected.close()
    }
  })

  it('reads capabilities for a new client and rejects invalid lengths and bounds without writes', async () => {
    const device = createSimulatedDevice({ productId: 0x1832 })
    const { layerMeta, transport, close } = await openSession(device)
    const send = vi.spyOn(device, 'sendReport')
    try {
      await expect(new LayerMetaClient(transport).setName(1, NAME + '!')).rejects.toThrow('UTF-8')
      expect(Array.from(send.mock.lastCall![1] as Uint8Array).slice(0, 3)).toEqual([0x08, 0, 0x74])
      send.mockClear()
      await expect(layerMeta!.setName(1, NAME + '!')).rejects.toThrow('UTF-8')
      await expect(layerMeta!.setName(8, 'x')).rejects.toThrow('Layer')
      await expect(layerMeta!.setVisibleCount(0)).rejects.toThrow('Visible layer count')
      await expect(layerMeta!.setVisibleCount(9)).rejects.toThrow('Visible layer count')
      expect(send).not.toHaveBeenCalled()
      await layerMeta!.setName(3, 'é')
      const report = send.mock.lastCall![1] as Uint8Array
      expect(Array.from(report)).toEqual([0x07, 0x00, 0x75, 3, 2, 0xc3, 0xa9, ...Array(25).fill(0)])
    } finally {
      await close()
    }
  })

  it('echoes FF for invalid requests and probes old firmware without the module', async () => {
    const enabled = await openSession(createSimulatedDevice({ productId: 0x1832, argos: false, layerMeta: true }))
    try {
      expect(await enabled.layerMeta!.info()).toMatchObject({ maxLayers: 7, visibleCount: 7 })
      for (const packet of [[8, 0, 0x75, 7], [7, 0, 0x75, 0, 17], [7, 0, 0x76, 0], [8, 0, 0x76, 1]]) {
        const reply = await enabled.transport.request(packet, { headerLength: 4 })
        expect(reply.kind).toBe('unsupported')
        expect(Array.from(new Uint8Array(reply.data.buffer)).slice(0, packet.length)).toEqual([0xff, ...packet.slice(1)])
      }
    } finally {
      await enabled.close()
    }
    const disabled = await openSession(createSimulatedDevice({ productId: 0x1832, argos: false }))
    try {
      expect(disabled.layerMeta).toBeNull()
      expect(disabled.transport.state).toBe('ready')
    } finally {
      await disabled.close()
    }
  })
})
