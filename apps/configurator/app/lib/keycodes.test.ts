import { describe, expect, it } from 'vitest'
import en from '../../i18n/locales/en/keycodes.json'
import ru from '../../i18n/locales/ru/keycodes.json'
import { decodeKeycode, keycodeDescription, parseKeycode, KeycodeParseError, MOD, withLayerTap, withModTap, withTapKey } from './keycodes'

describe('keycodes', () => {
  // Values checked against the QMK macros in quantum_keycodes.h.
  it.each([
    ['KC_A', 0x0004],
    ['KC_TRNS', 0x0001],
    ['C(S(KC_TAB))', 0x0300 | 0x2b],
    ['RCTL(KC_A)', 0x1104],
    ['HYPR(KC_A)', 0x0f04],
    ['LT(3, KC_SPC)', 0x4300 | 0x2c],
    ['MT(MOD_LCTL | MOD_LSFT, KC_A)', 0x2000 | (0x03 << 8) | 0x04],
    ['MT(MOD_RALT, KC_ENT)', 0x2000 | (0x14 << 8) | 0x28],
    ['LM(2, MOD_LGUI)', 0x5000 | (2 << 5) | 0x08],
    ['MO(1)', 0x5221],
    ['TG(4)', 0x5264],
    ['OSM(MOD_LSFT)', 0x52a2],
    ['TD(7)', 0x5707],
    ['QK_MACRO_3', 0x7703],
    ['QK_MACRO_127', 0x777f],
    ['MS_WHLU', 0x00d9],
    ['DPI_MOD', 0x7e00],
    ['INVY', 0x7e1f],
    ['0x7e12', 0x7e12],
  ])('parses %s', (src, code) => {
    expect(parseKeycode(src)).toBe(code)
  })

  it('round-trips decode -> parse for every composite kind', () => {
    for (const code of [0x0004, 0x032b, 0x1104, 0x0f04, 0x432c, 0x2304, 0x3428, 0x5048, 0x5221, 0x52a2, 0x5707, 0x7703, 0x7e05]) {
      expect(parseKeycode(decodeKeycode(code).text)).toBe(code)
    }
  })

  it('wraps the selected code’s underlying basic key for Mod-Tap and Layer-Tap', () => {
    expect(withModTap(MOD.SFT, parseKeycode('KC_Q'))).toBe(0x2214)
    expect(withModTap(MOD.RIGHT | MOD.ALT, parseKeycode('LT(2, KC_W)'))).toBe(0x341a)
    expect(withLayerTap(2, parseKeycode('MT(MOD_LSFT, KC_W)'))).toBe(0x421a)
    expect(withLayerTap(3, parseKeycode('S(KC_1)'))).toBe(0x431e)
    expect(withLayerTap(1, parseKeycode('TD(3)'))).toBe(0x4100)
    expect(withModTap(MOD.CTL)).toBe(0x2100)
  })

  it('keeps the hold of a Mod-Tap or Layer-Tap key when a plain key is picked', () => {
    const tab = parseKeycode('KC_TAB')
    expect(withTapKey(parseKeycode('LT(1, KC_A)'), tab)).toBe(parseKeycode('LT(1, KC_TAB)'))
    expect(withTapKey(parseKeycode('MT(MOD_RSFT, KC_A)'), tab)).toBe(parseKeycode('MT(MOD_RSFT, KC_TAB)'))
    // Whole-key choices and non-tap keys are replaced as is.
    expect(withTapKey(parseKeycode('LT(1, KC_A)'), parseKeycode('MO(2)'))).toBe(parseKeycode('MO(2)'))
    expect(withTapKey(parseKeycode('LT(1, KC_A)'), parseKeycode('KC_TRNS'))).toBe(parseKeycode('KC_TRNS'))
    expect(withTapKey(parseKeycode('S(KC_A)'), tab)).toBe(tab)
    expect(withTapKey(undefined, tab)).toBe(tab)
  })

  it('reuses a recent plain pick on keys with different holds without moving either hold', () => {
    // The recent list keeps the picked Tab, not LT(1, KC_TAB) written to the first key.
    const recentTab = parseKeycode('KC_TAB')
    expect(withTapKey(parseKeycode('LT(1, KC_A)'), recentTab)).toBe(parseKeycode('LT(1, KC_TAB)'))
    expect(withTapKey(parseKeycode('LT(2, KC_B)'), recentTab)).toBe(parseKeycode('LT(2, KC_TAB)'))
    // An explicitly picked Layer-Tap stays whole.
    expect(withTapKey(parseKeycode('LT(2, KC_B)'), parseKeycode('LT(1, KC_TAB)'))).toBe(parseKeycode('LT(1, KC_TAB)'))
  })

  it('rejects malformed input instead of guessing', () => {
    for (const bad of ['', 'KC_NOPE', 'LT(16, KC_A)', 'LT(1, MO(2))', 'C(RCTL(KC_A))', 'MO(1', 'MT(MOD_X, KC_A)', 'QK_MACRO_128']) {
      expect(() => parseKeycode(bad), bad).toThrow(KeycodeParseError)
    }
  })

  it('provides English and Russian descriptions for every decoded keycode', () => {
    const keys = new Set<string>()
    for (let code = 0; code <= 0xffff; code++) {
      keycodeDescription(decodeKeycode(code), (path) => {
        keys.add(path)
        return path
      })
    }
    for (const locale of [en, ru]) {
      expect([...keys].filter(path => !(path.slice('keycodes.description.'.length) in locale.keycodes.description))).toEqual([])
    }
  })
})
