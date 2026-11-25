export const keycodeDragType = 'application/x-charybdis-keycode'
export const boardKeyDragType = 'application/x-charybdis-board-key'

export function startBoardKeyDrag(data: DataTransfer, id: string) {
  // A swap uses native move feedback; Alt/Option selects copy on the target.
  data.effectAllowed = 'copyMove'
  data.setData(boardKeyDragType, id)
}

export function startKeycodeDrag(event: DragEvent, code: number, allowed: boolean) {
  const data = event.dataTransfer
  if (!data || !allowed) {
    event.preventDefault()
    return
  }
  data.effectAllowed = 'copy'
  data.setData(keycodeDragType, String(code))
}

export function readDraggedKeycode(data: Pick<DataTransfer, 'getData'>): number | undefined {
  const raw = data.getData(keycodeDragType)
  if (!/^\d{1,5}$/.test(raw)) return
  const code = Number(raw)
  return code <= 0xffff ? code : undefined
}
