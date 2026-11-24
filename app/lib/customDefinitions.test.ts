import { describe, expect, it } from 'vitest'
import mini from '../data/keyboards/charybdis_3x6.json'
import { definitionKey, parseCustomDefinition, validateCustomDefinition } from './customDefinitions'

const definition = {
  name: 'Example', vendorId: '0xa8f8', productId: 0x1834,
  matrix: { rows: 2, cols: 2 }, layouts: { keymap: [['0,0', '0,1'], ['1,1']] },
}

describe('VIA v3 custom keyboard definitions', () => {
  it('parses the repository Mini definition including the encoder', () => {
    const { definition, layout } = parseCustomDefinition(JSON.stringify(mini))
    expect(definition.name).toBe(mini.name)
    expect(layout.keys).toHaveLength(41)
    expect(layout.keys).toContainEqual(expect.objectContaining({ row: 3, col: 4, encoder: 0 }))
  })

  it('normalizes USB identifiers for storage', () => {
    const { definition: custom } = validateCustomDefinition(definition)
    expect(definitionKey(Number(custom.vendorId), Number(custom.productId))).toBe('0xA8F8:0x1834')
    expect(() => validateCustomDefinition({ ...definition, productId: '0x10000' })).toThrow('productId')
  })

  it('rejects invalid matrix dimensions and keys outside the matrix', () => {
    expect(() => validateCustomDefinition({ ...definition, matrix: { rows: 2, cols: 0 } })).toThrow('matrix.cols')
    expect(() => validateCustomDefinition({ ...definition, matrix: { rows: 1, cols: 2 } })).toThrow('Key 1,1 is outside the 1 × 2 matrix')
    expect(() => validateCustomDefinition({ ...definition, matrix: { rows: 1, cols: 2 } })).toThrow(
      expect.objectContaining({ key: 'outside', params: { position: '1,1', rows: 1, cols: 2 } }),
    )
  })

  it('rejects repeated matrix positions', () => {
    expect(() => validateCustomDefinition({ ...definition, layouts: { keymap: [['0,0'], ['0,0']] } })).toThrow('Duplicate matrix position 0,0')
  })

  it('identifies the invalid row item when a matrix label is malformed', () => {
    expect(() => validateCustomDefinition({ ...definition, layouts: { keymap: [['A']] } })).toThrow('layouts.keymap[0][0]')
  })

  it('reports invalid JSON before validating the schema', () => {
    expect(() => parseCustomDefinition('{')).toThrow('Invalid JSON')
  })
})
