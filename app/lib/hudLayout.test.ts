import { expect, it } from 'vitest'
import { buildHudLayout } from './hudLayout'
import { parseKeycode } from './keycodes'
import french from '~/data/languages/french.json'

it('projects VIA geometry and layer legends into the HUD wire format', () => {
  const identity = { vid: 0xa8f8, pid: 0x1834, name: 'Charybdis Mini' }
  const geometry = { x: 2, y: 3, w: 1.5, h: 1, r: -15, rx: 1, ry: 2 }
  const layout = {
    keys: [{ row: 2, col: 3, ...geometry }],
    pointers: [], rotary: [], width: 4, height: 4,
  }
  const keymap = [parseKeycode('MO(1)'), parseKeycode('KC_Q'), 0x7f00].map(code => ({
    keys: new Map([['2,3', code], ['2,4', 0x04]]), encoders: new Map(),
  }))
  expect(buildHudLayout(identity, layout, ['Base', 'Navigation', 'Symbols'], keymap, ['#abcdef', '#123456'], french)).toEqual({
    ...identity,
    keys: [{ id: '2,3', ...geometry }],
    layers: [
      { index: 0, name: 'Base', color: '#abcdef', legends: { '2,3': { label: 'Navigation', sub: 'MO 1' } } },
      { index: 1, name: 'Navigation', color: '#123456', legends: { '2,3': { label: 'A' } } },
      { index: 2, name: 'Symbols', color: '#abcdef', legends: { '2,3': { label: 'TS 192' } } },
    ],
  })
})
