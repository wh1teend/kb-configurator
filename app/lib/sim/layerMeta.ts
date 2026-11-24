import { LAYER_NAME_MAX_BYTES } from '../protocol/layerMeta'

/** Model legacy v2 or expanded v3 names and the RAM-only host layer. */
export function simulateLayerMeta(maxLayers: number, version: 2 | 3): (report: Uint8Array<ArrayBuffer>) => boolean {
  const nameMax = version === 3 ? LAYER_NAME_MAX_BYTES : 16
  let visibleCount = maxLayers
  let hostLayer = 0xFF
  const names = Array.from({ length: maxLayers }, () => new Uint8Array(0))

  return (report) => {
    const [command, , value, index = 0, length = 0] = report
    switch (value) {
      case 0x74:
        if (command !== 0x08) return false
        report.set([version, maxLayers, visibleCount, nameMax], 3)
        return true
      case 0x75:
        if (index >= maxLayers) return false
        if (command === 0x08) {
          const name = names[index]!
          report[4] = name.length
          report.fill(0, 5, 5 + nameMax)
          report.set(name, 5)
        } else if (command === 0x07 && length <= nameMax) {
          names[index] = report.slice(5, 5 + length)
        } else return false
        return true
      case 0x76:
        if (command !== 0x07 || index < 1 || index > maxLayers) return false
        visibleCount = index
        return true
      case 0x77:
        if (command === 0x08) report[3] = hostLayer
        else if (command === 0x07 && (index === 0xFF || index < visibleCount)) hostLayer = index
        else return false
        return true
      default:
        return false
    }
  }
}
