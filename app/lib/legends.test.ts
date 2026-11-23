import { describe, expect, it } from 'vitest'
import german from '~/data/languages/german.json'
import french from '~/data/languages/french.json'
import russian from '~/data/languages/russian.json'
import { parseKeycode } from './keycodes'
import { keyboardLanguages, keyLegend, pickerLabel } from './legends'

describe('keyboard languages', () => {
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
})
