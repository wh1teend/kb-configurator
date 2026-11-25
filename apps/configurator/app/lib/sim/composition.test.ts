import { expect, it } from 'vitest'
import { buildDefinition, layoutEncoderIndices, parseLayout, type HardwareConfig } from '../keyboards'
import { HidUnsupportedError } from '../protocol/bytes'
import { openSession } from '../protocol/session'
import { createSimulatedDevice } from './device'

const empty = { pointer: 'none', encoder: false } as const
const encoder = { pointer: 'none', encoder: true } as const

it('finds standalone encoder indices in VIA order', () => {
  const hardware = { left: { pointer: 'cirque', encoder: true }, right: encoder } as const
  const layout = parseLayout(buildDefinition('dilemma-3x5-2', hardware))
  expect(layout.rotary.map(knob => knob.index)).toEqual([0, 1])
  expect(layout.keys.some(key => key.encoder !== undefined)).toBe(false)
  expect(layoutEncoderIndices(layout)).toEqual([0, 1])
  expect(layoutEncoderIndices({ ...layout, rotary: [...layout.rotary, ...layout.rotary] })).toEqual([0, 1])
})

it('prefers pointers over conflicting encoders on Charybdis halves', async () => {
  const hardware = { left: { pointer: 'cirque', encoder: true }, right: encoder } as const
  const session = await openSession(createSimulatedDevice({ model: 'charybdis-3x6', hardware }))
  try {
    expect(session.info.pointerType).toBe(3)
    expect(session.info.argos?.pointingSide).toBe('left')
    expect(session.info.encoderCount).toBe(1)
    expect(await session.via.getEncoder(0, 0, true)).toBe(0x00da)
    await expect(session.via.getEncoder(0, 1, true)).rejects.toBeInstanceOf(HidUnsupportedError)
  } finally {
    await session.close()
  }
})

it.each([
  [{ left: empty, right: empty }, 0],
  [{ left: empty, right: encoder }, 1],
  [{ left: encoder, right: empty }, 1],
  [{ left: encoder, right: encoder }, 2],
] as const satisfies readonly [HardwareConfig, number][])('probes the exact number of encoders in %j', async (hardware, count) => {
  const session = await openSession(createSimulatedDevice({ model: 'charybdis-4x6', hardware }))
  try {
    expect(session.info.encoderCount).toBe(count)
    expect(session.info.encoders).toBe(count > 0)
    expect(session.info.profile?.encoderCount).toBe(count)
    expect(session.pointer).toBeNull()
    if (hardware.left.encoder) expect(await session.via.getEncoder(0, 0, true)).toBe(0x00a9)
    if (hardware.right.encoder) expect(await session.via.getEncoder(0, Number(hardware.left.encoder), true)).toBe(0x00da)
    await expect(session.via.getEncoder(0, count, true)).rejects.toBeInstanceOf(HidUnsupportedError)
  } finally {
    await session.close()
  }
})

it('reports the leftmost active pointer driver and uses its Max LED stride', async () => {
  const hardware = { left: { pointer: 'procyon', encoder: false }, right: { pointer: 'cirque', encoder: true } } as const
  const session = await openSession(createSimulatedDevice({ model: 'dilemma-4x6-4', hardware }))
  try {
    expect(session.info.argos?.pointingSide).toBe('left')
    expect(session.info.pointerType).toBe(1)
    expect(session.info.profile?.ledCount).toBe(104)
    expect(await session.pointer!.getModeInfo(0)).toMatchObject({ dpi: 700 })
  } finally {
    await session.close()
  }
})

it.each([
  ['charybdis-3x5', 1, 0, 0x2804],
  ['charybdis-3x6', 2, 1, 0x431d],
] as const)('uses the compiled %s EC11 keymap with one physical encoder', async (model, row, col, code) => {
  const hardware = { left: encoder, right: { pointer: 'trackball', encoder: false } } as const
  const session = await openSession(createSimulatedDevice({ model, hardware }))
  try {
    expect(session.info.encoderCount).toBe(1)
    expect(await session.via.getKeycode(0, row, col)).toBe(code)
    expect(await session.via.getEncoder(0, 0, true)).toBe(0x00da)
    expect(await session.via.getEncoder(2, 0, false)).toBe(0x032b)
  } finally {
    await session.close()
  }
})

it('leaves encoder count unknown for stock QMK echo replies, even when maps contain KC_NO', async () => {
  const device = createSimulatedDevice({ variant: 'charybdis-3x6-ec11' })
  const first = await openSession(device)
  await first.via.setEncoder(0, 0, false, 0)
  await first.close()
  const session = await openSession(device)
  try {
    expect(await session.via.getEncoder(0, 0, false)).toBe(0)
    expect(await session.via.getEncoder(0, 3, false)).toBe(0)
    expect(session.info.encoders).toBe(true)
    expect(session.info.encoderCount).toBeUndefined()
  } finally {
    await session.close()
  }
})
