import { describe, expect, it } from 'vitest'
import german from '~/data/languages/german.json'
import french from '~/data/languages/french.json'
import russian from '~/data/languages/russian.json'
import { decodeKeycode, parseKeycode } from './keycodes'
import { keyboardLanguages, keyLegend, pickerLabel, textSlotIndex } from './legends'

describe('keyboard languages', () => {
  it('names shortcuts by the Latin key whatever the local layout', () => {
    const ru = keyboardLanguages.find(language => language.name === russian.name)
    expect(keyLegend(parseKeycode('G(KC_MINS)'), ru)).toMatchObject({ label: '-', badge: 'L.Gui', shift: undefined })
    expect(keyLegend(parseKeycode('C(KC_Z)'), ru)).toMatchObject({ label: 'Z', badge: 'L.Ctrl' })
    // Shift alone still shows the shifted character of the layout.
    expect(keyLegend(parseKeycode('S(KC_1)'), ru).badge).toBeUndefined()
  })

  it('generates base, shift and AltGr legends from QMK aliases', () => {
    expect(german.name).toBe('Deutsch (German)')
    expect(german.keys[28]).toEqual({ base: 'Z' })
    expect(german.keys[29]).toEqual({ base: 'Y' })
    expect(german.keys[20]).toEqual({ base: 'Q', altGr: '@' })
    expect(german.keys[45]).toEqual({ base: 'ß', shift: '?', altGr: '\\' })
    expect(french.keys[20]).toEqual({ base: 'A' })
    expect(french.keys[31]).toMatchObject({ base: 'é', shift: '2', altGr: '~' })
    expect(russian.keys[20]).toEqual({ base: 'Й' })
    expect(keyboardLanguages[0]?.name).toBe('English (US)')
  })

  it('localizes the picker, including the tap side of composite keycaps', () => {
    expect(pickerLabel(parseKeycode('KC_Q'), russian)).toBe('Й')
    expect(keyLegend(parseKeycode('MT(MOD_LSFT, KC_Q)'), french)).toMatchObject({ label: 'A', badge: 'L.Shift' })
    expect(keyLegend(parseKeycode('LT(2, KC_2)'), french, ['Base', 'Lower', 'Raise'])).toMatchObject({
      label: 'é', shift: '2', badge: 'Raise',
    })
    expect(keyLegend(parseKeycode('OSM(MOD_RSFT)'))).toMatchObject({ label: 'OSM', badge: 'R.Shift' })
    expect(keyLegend(parseKeycode('TD(1)'))).toMatchObject({ label: 'TD 1', badge: 'Tap Dance' })
    expect(keyLegend(parseKeycode('KC_TRNS')).label).toBe('▽')
  })

  it.each(['MO', 'TG', 'TO', 'DF', 'PDF', 'OSL', 'TT'])('displays %s as a named layer and secondary function', fn => {
    const code = parseKeycode(`${fn}(1)`)
    expect(keyLegend(code, undefined, ['Base', 'Lower'])).toMatchObject({
      label: 'Lower', secondary: `${fn} 1`, title: `Lower · ${fn}(1)`,
    })
    expect(keyLegend(code).label).toBe('Layer 1')
  })

  it.each([
    ['MS_WHLU', 'Wheel ↑', 'Mouse Wheel Up'],
    ['MS_WHLD', 'Wheel ↓', 'Mouse Wheel Down'],
    ['KC_VOLU', 'Vol +', 'Volume Up'],
    ['KC_VOLD', 'Vol −', 'Volume Down'],
  ])('provides a readable short encoder legend for %s', (code, short, label) => {
    expect(keyLegend(parseKeycode(code))).toMatchObject({ label, short })
  })

  it('renders and parses all 256 reserved Text Slots v2 keycodes without including the next code', () => {
    expect(parseKeycode('TS_0')).toBe(0x7e40)
    expect(parseKeycode('TS_255')).toBe(0x7f3f)
    expect(decodeKeycode(0x7f3f).text).toBe('TS_255')
    expect(keyLegend(0x7f3f)).toMatchObject({ label: 'TS 255', title: 'TS_255' })
    expect(keyLegend(0x7f3f, undefined, [], new Map([[255, 'Example']]))).toMatchObject({
      label: 'Example', title: 'TS_255 · Example',
    })
    expect(textSlotIndex(0x7f40)).toBeUndefined()
    expect(() => parseKeycode('TS_256')).toThrow()
  })
})
