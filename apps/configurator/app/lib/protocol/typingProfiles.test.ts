import { expect, it, vi } from 'vitest'
import { createSimulatedDevice } from '../sim/device'
import { parseLayerStateEvent, type LayerStateEvent } from './layerMeta'
import { HostOs } from './osProfile'
import { openSession } from './session'
import { TapHoldFeature } from './tapHold'

it('probes Tap-hold and encodes the global and per-key records in firmware order', async () => {
  const device = createSimulatedDevice({ productId: 0x1834, tapHold: true })
  const { tapHold, osProfile, info, close } = await openSession(device)
  try {
    expect(osProfile).toBeNull()
    expect(info.osKeys).toBe(false)
    expect(await tapHold!.info()).toEqual({ version: 1, rows: 8, cols: 6, supported: 0x3f })
    expect(await tapHold!.getGlobal()).toMatchObject({ flowTap: true, flowTapTerm: 150, quickTapTerm: 200, tappingTerm: 0 })
    const global = {
      chordalHold: true, permissiveHold: false, holdOnOtherKeyPress: true, flowTap: false,
      tappingTerm: 0x1337, quickTapTerm: 0x5678, flowTapTerm: 0x3210,
    }
    const key = { permissiveHold: 'off', holdOnOtherKeyPress: 'on', chordalHold: 'inherit', tappingTerm: 0x5678 } as const
    const send = vi.spyOn(device, 'sendReport')
    await tapHold!.setGlobal(global)
    await tapHold!.setKey(3, 4, key)
    const reports = send.mock.calls.map(([, data]) => Array.from(data as Uint8Array))
    expect(reports[0]!.slice(0, 11)).toEqual([7, 0, 0x79, 1, TapHoldFeature.ChordalHold | TapHoldFeature.HoldOnOtherKeyPress, 0x37, 0x13, 0x78, 0x56, 0x10, 0x32])
    expect(reports[1]!.slice(0, 8)).toEqual([7, 0, 0x7a, 3, 4, 0b000110, 0x78, 0x56])
    expect(await tapHold!.getGlobal()).toEqual(global)
    expect(await tapHold!.getKey(3, 4)).toEqual(key)
    expect(await tapHold!.getKey(4, 3)).toEqual({ ...key, permissiveHold: 'inherit', holdOnOtherKeyPress: 'inherit', tappingTerm: 0 })
    await tapHold!.resetKeys()
    expect((await tapHold!.getKey(3, 4)).tappingTerm).toBe(0)
    expect(await tapHold!.getGlobal()).toEqual(global)
  } finally {
    await close()
  }
})

it('stores OS settings independently of applying them; echoes a 0xFF keep-layer sentinel', async () => {
  const device = createSimulatedDevice({ productId: 0x1834, osProfile: true, detectedOs: HostOs.Linux })
  const { tapHold, osProfile, info, close } = await openSession(device)
  try {
    expect(tapHold).toBeNull()
    expect(info.osKeys).toBe(true)
    expect(await osProfile!.info()).toEqual({ version: 1, detectedOs: HostOs.Linux, applied: false, osKeys: true })
    const profile = { enabled: true, swapCtrlGui: true, defaultLayer: null }
    const send = vi.spyOn(device, 'sendReport')
    await osProfile!.setProfile(HostOs.Linux, profile)
    expect(Array.from(send.mock.calls[0]![1] as Uint8Array).slice(0, 7)).toEqual([7, 0, 0x7d, 1, 1, 1, 0xff])
    expect(await osProfile!.getProfile(HostOs.Linux)).toEqual(profile)
    expect((await osProfile!.getProfile(HostOs.Windows)).enabled).toBe(false)
    expect((await osProfile!.info()).applied).toBe(false)
    await osProfile!.reapply()
    expect((await osProfile!.info()).applied).toBe(true)
    await expect(osProfile!.setProfile(HostOs.Linux, { ...profile, defaultLayer: 8 })).rejects.toThrow('default layer')
  } finally {
    await close()
  }
})

it('routes initial and coalesced layer snapshots around serialized request replies', async () => {
  vi.useFakeTimers()
  const device = createSimulatedDevice({ productId: 0x1834, expanded: true, layerEvents: true, osProfile: true })
  const { layerMeta, osProfile, transport, info, close } = await openSession(device)
  const events: LayerStateEvent[] = []
  transport.onUnsolicited(report => { const event = parseLayerStateEvent(report); if (event) events.push(event) })
  try {
    expect(await layerMeta!.info()).toMatchObject({ version: 4, nameMax: 24 })
    expect(info.argos?.rgbLayerCount).toBe(32)
    device.delayNextReply(5)
    const enabled = layerMeta!.setEvents(true)
    await vi.advanceTimersByTimeAsync(1)
    expect(events).toEqual([{ sequence: 0, layerState: 0, defaultLayerState: 1, highestLayer: 0 }])
    await vi.advanceTimersByTimeAsync(4)
    await enabled
    await layerMeta!.setEvents(true)
    device.setLayerState(2)
    device.setLayerState(0x80000002)
    await osProfile!.setProfile(HostOs.MacOS, { enabled: true, swapCtrlGui: true, defaultLayer: 3 })
    await osProfile!.reapply()
    expect(events).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(20)
    expect(events[1]).toEqual({ sequence: 1, layerState: 0x80000002, defaultLayerState: 8, highestLayer: 31 })
    await osProfile!.setProfile(HostOs.MacOS, { enabled: false, swapCtrlGui: false, defaultLayer: null })
    expect((await osProfile!.info()).applied).toBe(true)
    await osProfile!.reapply()
    await vi.advanceTimersByTimeAsync(20)
    expect(events[2]).toEqual({ sequence: 2, layerState: 0x80000002, defaultLayerState: 1, highestLayer: 31 })
    device.setLayerState(0)
    await layerMeta!.setEvents(false)
    await vi.advanceTimersByTimeAsync(20)
    expect(events).toHaveLength(3)
  } finally {
    await close()
    vi.useRealTimers()
  }
})
