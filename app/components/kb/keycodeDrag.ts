export const keycodeDragType = 'application/x-charybdis-keycode'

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
