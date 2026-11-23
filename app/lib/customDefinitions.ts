import { parseLayout, type KeyboardDefinition } from './keyboards'

export function formatUsbId(id: number) {
  return `0x${id.toString(16).padStart(4, '0').toUpperCase()}`
}

export function definitionKey(vendorId: number, productId: number) {
  return `${formatUsbId(vendorId)}:${formatUsbId(productId)}`
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function usbId(value: unknown, field: string) {
  const id = typeof value === 'string' && /^0x[\da-f]{1,4}$/i.test(value) ? Number(value) : value
  if (typeof id !== 'number' || !Number.isInteger(id) || id < 0 || id > 0xffff) {
    throw new Error(`${field} must be a 16-bit USB ID such as "0x1834".`)
  }
  return formatUsbId(id)
}

function matrixSize(value: unknown, field: string) {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > 255) {
    throw new Error(`matrix.${field} must be a whole number from 1 to 255.`)
  }
  return value
}

export function validateCustomDefinition(value: unknown) {
  if (!isObject(value)) throw new Error('The definition must be a VIA v3 JSON object.')
  if (typeof value.name !== 'string' || !value.name.trim()) throw new Error('name is required.')
  const name = value.name.trim()
  const vendorId = usbId(value.vendorId, 'vendorId')
  const productId = usbId(value.productId, 'productId')
  if (!isObject(value.matrix)) throw new Error('matrix must contain rows and cols.')
  const rows = matrixSize(value.matrix.rows, 'rows')
  const cols = matrixSize(value.matrix.cols, 'cols')
  if (!isObject(value.layouts) || !Array.isArray(value.layouts.keymap) || !value.layouts.keymap.length) {
    throw new Error('layouts.keymap must be a nonempty array of KLE rows.')
  }
  const keymap: unknown[][] = value.layouts.keymap.map((row: unknown, y: number) => {
    if (!Array.isArray(row)) throw new Error(`layouts.keymap[${y}] must be a KLE row.`)
    let decal = false
    for (const [x, item] of row.entries()) {
      const path = `layouts.keymap[${y}][${x}]`
      if (typeof item === 'string') {
        if (!decal && !/^\d+,\d+$/.test(item.split('\n', 1)[0] ?? '')) {
          throw new Error(`${path} must start with a matrix position such as "0,0".`)
        }
        decal = false
      } else {
        if (!isObject(item)) throw new Error(`${path} must be a key label or a KLE properties object.`)
        for (const prop of ['x', 'y', 'w', 'h', 'r', 'rx', 'ry']) {
          if (!(prop in item)) continue
          const number = item[prop]
          if (typeof number !== 'number' || !Number.isFinite(number) || ((prop === 'w' || prop === 'h') && number <= 0)) {
            throw new Error(`${path}.${prop} must be a ${prop === 'w' || prop === 'h' ? 'positive' : 'finite'} number.`)
          }
        }
        if ('d' in item) {
          if (typeof item.d !== 'boolean') throw new Error(`${path}.d must be true or false.`)
          decal = item.d
        }
      }
    }
    return row
  })
  const definition: KeyboardDefinition = { name, vendorId, productId, matrix: { rows, cols }, layouts: { keymap } }
  const layout = parseLayout(definition)
  if (!layout.keys.length) throw new Error('layouts.keymap contains no matrix keys.')
  if (!Number.isFinite(layout.width) || !Number.isFinite(layout.height)) {
    throw new Error('layouts.keymap produced invalid keyboard dimensions.')
  }
  const positions = new Set<string>()
  for (const key of layout.keys) {
    const position = `${key.row},${key.col}`
    if (key.row >= rows || key.col >= cols) {
      throw new Error(`Key ${position} is outside the ${rows} × ${cols} matrix (positions start at 0).`)
    }
    if (positions.has(position)) throw new Error(`Duplicate matrix position ${position}.`)
    if (key.encoder !== undefined && key.encoder > 255) throw new Error(`Key ${position} has an invalid encoder index.`)
    positions.add(position)
  }
  return { definition, layout }
}

export function parseCustomDefinition(text: string) {
  let value: unknown
  try { value = JSON.parse(text) } catch (error) {
    throw new Error(`Invalid JSON: ${error instanceof Error ? error.message : String(error)}`)
  }
  return validateCustomDefinition(value)
}
