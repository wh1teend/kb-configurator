import { LAYER_NAME_MAX_BYTES } from '../protocol/layerMeta'

/** Model the firmware's immediately persisted layer count and name records. */
export function simulateLayerMeta(maxLayers: number): (report: Uint8Array<ArrayBuffer>) => boolean {
  let visibleCount = maxLayers
  const names = Array.from({ length: maxLayers }, () => new Uint8Array(0))

  return (report) => {
    const [command, , value, index = 0, length = 0] = report
    switch (value) {
      case 0x74:
        if (command !== 0x08) return false
        report.set([1, maxLayers, visibleCount, LAYER_NAME_MAX_BYTES], 3)
        return true
      case 0x75:
        if (index >= maxLayers) return false
        if (command === 0x08) {
          const name = names[index]!
          report[4] = name.length
          report.fill(0, 5, 5 + LAYER_NAME_MAX_BYTES)
          report.set(name, 5)
        } else if (command === 0x07 && length <= LAYER_NAME_MAX_BYTES) {
          names[index] = report.slice(5, 5 + length)
        } else return false
        return true
      case 0x76:
        if (command !== 0x07 || index < 1 || index > maxLayers) return false
        visibleCount = index
        return true
      default:
        return false
    }
  }
}
