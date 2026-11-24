import { parseLayout, type KeyboardDefinition } from './keyboards'

export class DefinitionError extends Error {
  constructor(readonly key: string, message: string, readonly params: Record<string, string | number> = {}) {
    super(message)
  }
}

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
    throw new DefinitionError('usbId', `${field} must be a 16-bit USB ID such as "0x1834".`, { field })
  }
  return formatUsbId(id)
}

function matrixSize(value: unknown, field: string) {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > 255) {
    throw new DefinitionError('matrixSize', `matrix.${field} must be a whole number from 1 to 255.`, { field })
  }
  return value
}

export function validateCustomDefinition(value: unknown) {
  if (!isObject(value)) throw new DefinitionError('object', 'The definition must be a VIA v3 JSON object.')
  if (typeof value.name !== 'string' || !value.name.trim()) throw new DefinitionError('name', 'name is required.')
  const name = value.name.trim()
  const vendorId = usbId(value.vendorId, 'vendorId')
  const productId = usbId(value.productId, 'productId')
  if (!isObject(value.matrix)) throw new DefinitionError('matrix', 'matrix must contain rows and cols.')
  const rows = matrixSize(value.matrix.rows, 'rows')
  const cols = matrixSize(value.matrix.cols, 'cols')
  if (!isObject(value.layouts) || !Array.isArray(value.layouts.keymap) || !value.layouts.keymap.length) {
    throw new DefinitionError('keymap', 'layouts.keymap must be a nonempty array of KLE rows.')
  }
  const keymap: unknown[][] = value.layouts.keymap.map((row: unknown, y: number) => {
    if (!Array.isArray(row)) throw new DefinitionError('row', `layouts.keymap[${y}] must be a KLE row.`, { row: y })
    let decal = false
    for (const [x, item] of row.entries()) {
      const path = `layouts.keymap[${y}][${x}]`
      if (typeof item === 'string') {
        if (!decal && !/^\d+,\d+$/.test(item.split('\n', 1)[0] ?? '')) {
          throw new DefinitionError('position', `${path} must start with a matrix position such as "0,0".`, { path })
        }
        decal = false
      } else {
        if (!isObject(item)) throw new DefinitionError('key', `${path} must be a key label or a KLE properties object.`, { path })
        for (const prop of ['x', 'y', 'w', 'h', 'r', 'rx', 'ry']) {
          if (!(prop in item)) continue
          const number = item[prop]
          if (typeof number !== 'number' || !Number.isFinite(number) || ((prop === 'w' || prop === 'h') && number <= 0)) {
            const field = `${path}.${prop}`
            if (prop === 'w' || prop === 'h') {
              throw new DefinitionError('positiveNumber', `${field} must be a positive number.`, { field })
            }
            throw new DefinitionError('finiteNumber', `${field} must be a finite number.`, { field })
          }
        }
        if ('d' in item) {
          if (typeof item.d !== 'boolean') throw new DefinitionError('decal', `${path}.d must be true or false.`, { path })
          decal = item.d
        }
      }
    }
    return row
  })
  const definition: KeyboardDefinition = { name, vendorId, productId, matrix: { rows, cols }, layouts: { keymap } }
  const layout = parseLayout(definition)
  if (!layout.keys.length) throw new DefinitionError('noKeys', 'layouts.keymap contains no matrix keys.')
  if (!Number.isFinite(layout.width) || !Number.isFinite(layout.height)) {
    throw new DefinitionError('dimensions', 'layouts.keymap produced invalid keyboard dimensions.')
  }
  const positions = new Set<string>()
  for (const key of layout.keys) {
    const position = `${key.row},${key.col}`
    if (key.row >= rows || key.col >= cols) {
      throw new DefinitionError('outside', `Key ${position} is outside the ${rows} × ${cols} matrix (positions start at 0).`, { position, rows, cols })
    }
    if (positions.has(position)) throw new DefinitionError('duplicate', `Duplicate matrix position ${position}.`, { position })
    if (key.encoder !== undefined && key.encoder > 255) throw new DefinitionError('encoder', `Key ${position} has an invalid encoder index.`, { position })
    positions.add(position)
  }
  return { definition, layout }
}

export function parseCustomDefinition(text: string) {
  let value: unknown
  try { value = JSON.parse(text) } catch (error) {
    const detail = error instanceof Error ? error.message : String(error)
    throw new DefinitionError('json', `Invalid JSON: ${detail}`, { detail })
  }
  return validateCustomDefinition(value)
}
