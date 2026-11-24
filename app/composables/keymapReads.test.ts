import { afterEach, expect, it, vi } from 'vitest'
import { effectScope, nextTick, ref, shallowRef } from 'vue'
import { usePickerMacroCount } from './usePickerMacroCount'
import { useTextAssignmentInventory } from './useTextAssignmentInventory'
import { useTapHoldOverrides } from './useTapHoldOverrides'
import { useTextSlots } from './useTextSlots'
import { openSession, type KeyboardSession } from '~/lib/protocol/session'
import { createSimulatedDevice } from '~/lib/sim/device'
import { readTextSlotUsage } from '~/lib/textSlotAllocation'

function reportBytes(source: BufferSource) {
  return ArrayBuffer.isView(source)
    ? new Uint8Array(source.buffer, source.byteOffset, source.byteLength)
    : new Uint8Array(source)
}

async function withKeyboard(run: (board: KeyboardSession, packets: () => Uint8Array[]) => Promise<void>) {
  const device = createSimulatedDevice({ productId: 0x1834, expanded: true, tapHold: true })
  const board = await openSession(device)
  const sent = vi.spyOn(device, 'sendReport')
  const session = shallowRef<KeyboardSession | null>(board)
  const status = ref('connected')
  vi.stubGlobal('useKeyboard', () => ({ session, status }))
  const scope = effectScope()
  try {
    await scope.run(() => run(board, () => sent.mock.calls.map(([, source]) => reportBytes(source))))
  } finally {
    scope.stop()
    await board.close()
  }
}

afterEach(() => vi.unstubAllGlobals())

it('leaves optional firmware data alone on Keys and loads Text once per active inventory revision', async () => {
  // Register the composables synchronously so their watchers belong to the test scope.
  await withKeyboard(async (board, packets) => {
    const matrix = board.info.matrix!
    const textTab = ref(false)
    const revision = ref(0)
    const pickerMacroDemand = ref(false)
    const { count: macroCount } = usePickerMacroCount(shallowRef(board), () => pickerMacroDemand.value)
    const { slots, loading } = useTextAssignmentInventory(
      () => textTab.value, () => revision.value, () => board.info.layerCount,
      current => readTextSlotUsage(board, matrix, null, [], current),
    )
    const textRequests = () => packets().filter(bytes => bytes[0] === 0x08 && bytes[1] === 0 && bytes[2] === 0x71)
    const combos = () => packets().filter(bytes => bytes[0] === 0x90 && bytes[1] === 0x02).length
    const tapDances = () => packets().filter(bytes => bytes[0] === 0x90 && bytes[1] === 0x07).length
    const macros = () => packets().filter(bytes => [0x0c, 0x0d, 0x0e].includes(bytes[0]!)).length

    await board.via.getLayer(0, matrix.rows, matrix.cols)
    await board.via.setKeycode(0, 0, 3, 5)
    revision.value++
    await nextTick()
    expect(textRequests()).toHaveLength(0)
    expect([combos(), tapDances(), macros()]).toEqual([0, 0, 0])

    textTab.value = true
    await vi.waitFor(() => expect(slots.value).toBeDefined())
    expect(textRequests()).toHaveLength(256)
    expect(combos()).toBe(board.info.argos?.comboCount)
    expect(tapDances()).toBe(board.info.argos?.tapDanceCount)
    expect(macros()).toBe(0)

    const firstInventory = slots.value
    textTab.value = false
    await nextTick()
    textTab.value = true
    await nextTick()
    expect(loading.value).toBe(false)
    expect(slots.value).toBe(firstInventory)
    expect(combos()).toBe(board.info.argos?.comboCount)

    textTab.value = false
    revision.value++
    await nextTick()
    expect(combos()).toBe(board.info.argos?.comboCount)
    textTab.value = true
    await vi.waitFor(() => expect(slots.value).not.toBe(firstInventory))
    expect(combos()).toBe(board.info.argos!.comboCount * 2)
    expect(tapDances()).toBe(board.info.argos!.tapDanceCount * 2)
    expect(textRequests()).toHaveLength(256)

    pickerMacroDemand.value = true
    await vi.waitFor(() => expect(macroCount.value).toBe(128))
    pickerMacroDemand.value = false
    await nextTick()
    pickerMacroDemand.value = true
    await nextTick()
    expect(macros()).toBe(1)
  })
})

it('reads only visible text slots and shares cached and in-flight requests', async () => {
  await withKeyboard(async (_, packets) => {
    const boardPreview = useTextSlots()
    const inspector = useTextSlots()
    await Promise.all([boardPreview.load([3, 7]), inspector.load([3])])
    await boardPreview.load([7, 3])
    const reports = packets()
    expect(reports.filter(bytes => bytes[0] === 0x08 && bytes[1] === 0 && bytes[2] === 0x70)).toHaveLength(1)
    expect(reports.filter(bytes => bytes[0] === 0x08 && bytes[1] === 0 && bytes[2] === 0x71).map(bytes => bytes[3])).toEqual([3, 7])
    expect(Array.from(boardPreview.cache.value!.texts.keys())).toEqual([3, 7])
  })
})

it('shares position overrides across keymap consumers until a reset invalidates them', async () => {
  await withKeyboard(async (board, packets) => {
    const preview = useTapHoldOverrides()
    const editor = useTapHoldOverrides()
    const positions = [{ row: 0, col: 3 }, { row: 0, col: 4 }]
    await Promise.all([preview.load(positions, () => true), editor.read(0, 3)])
    const keyReads = () => packets().filter(bytes => bytes[0] === 0x08 && bytes[1] === 0 && bytes[2] === 0x7a)
    expect(keyReads().map(bytes => [bytes[3], bytes[4]])).toEqual([[0, 3], [0, 4]])

    const inherited = await editor.read(0, 3)
    expect(inherited?.tappingTerm).toBe(0)
    await editor.save(0, 3, { ...inherited!, tappingTerm: 245, chordalHold: 'off' })
    await preview.load(positions, () => true)
    expect(keyReads()).toHaveLength(2)
    expect(preview.state.value?.overrides.has('0,3')).toBe(true)
    expect(await editor.read(0, 3)).toMatchObject({ tappingTerm: 245, chordalHold: 'off' })

    await board.tapHold!.resetKeys()
    editor.invalidate()
    await preview.load(positions, () => true)
    expect(keyReads()).toHaveLength(4)
    expect(preview.state.value?.overrides.size).toBe(0)
    expect(await editor.read(0, 3)).toEqual(inherited)
  })
})
