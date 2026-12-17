import { describe, expect, it } from 'vitest'
import {
  buildKeyboardLayout,
  findPreset,
  isBlackKey,
  KEYBOARD_PRESETS,
  noteName,
  parseNoteName,
  spanWidthMm,
  whiteKeyCount
} from '../src/shared/keyboard'

describe('note names', () => {
  it('maps MIDI numbers to scientific pitch names', () => {
    expect(noteName(60)).toBe('C4')
    expect(noteName(21)).toBe('A0')
    expect(noteName(108)).toBe('C8')
    expect(noteName(61)).toBe('C#4')
  })

  it('parses names, accidentals and raw numbers', () => {
    expect(parseNoteName('C4')).toBe(60)
    expect(parseNoteName('c4')).toBe(60)
    expect(parseNoteName('C#4')).toBe(61)
    expect(parseNoteName('Db3')).toBe(49)
    expect(parseNoteName('49')).toBe(49)
    expect(parseNoteName('H9')).toBeNull()
  })

  it('knows which keys are black', () => {
    expect(isBlackKey(60)).toBe(false)
    expect(isBlackKey(61)).toBe(true)
    expect(isBlackKey(66)).toBe(true)
    expect(isBlackKey(67)).toBe(false)
  })
})

describe('keyboard layout', () => {
  it('lays out 61 white keys of a C2-C7 keyboard', () => {
    const layout = buildKeyboardLayout({ firstMidi: 36, keyCount: 61, whiteWidth: 40 })
    expect(layout.keyCount).toBe(61)
    expect(layout.whiteCount).toBe(36)
    expect(layout.totalWidth).toBe(1440)
    expect(layout.keys).toHaveLength(61)
    expect(layout.byMidi.get(36)?.x).toBe(0)
    expect(layout.byMidi.get(36)?.black).toBe(false)
  })

  it('places white keys on a regular grid', () => {
    const layout = buildKeyboardLayout({ firstMidi: 36, keyCount: 61, whiteWidth: 40 })
    expect(layout.byMidi.get(48)?.x).toBe(280) // C4 is the 8th white key
    expect(layout.byMidi.get(48)?.whiteIndex).toBe(7)
    expect(layout.byMidi.get(96)?.x).toBe(35 * 40) // C7, last white key
  })

  it('centres black keys on the boundary between their white neighbours', () => {
    const layout = buildKeyboardLayout({ firstMidi: 36, keyCount: 61, whiteWidth: 40, blackRatio: 0.58 })
    const cSharp = layout.byMidi.get(49)
    expect(cSharp?.black).toBe(true)
    expect(cSharp?.width).toBeCloseTo(40 * 0.58, 5)
    expect(cSharp?.x).toBeCloseTo(8 * 40 - (40 * 0.58) / 2, 5)
  })

  it('applies the horizontal offset used to line up with a real piano', () => {
    const layout = buildKeyboardLayout({ firstMidi: 36, keyCount: 61, whiteWidth: 40, originX: 120 })
    expect(layout.byMidi.get(36)?.x).toBe(120)
    expect(layout.totalWidth).toBe(1440)
  })

  it('clamps the range at the top of the MIDI scale', () => {
    const layout = buildKeyboardLayout({ firstMidi: 100, keyCount: 88, whiteWidth: 20 })
    expect(layout.lastMidi).toBe(127)
    expect(layout.keyCount).toBe(28)
  })
})

describe('keyboard presets', () => {
  it('matches the real white key counts of common instruments', () => {
    expect(whiteKeyCount(21, 88)).toBe(52)
    expect(whiteKeyCount(36, 61)).toBe(36)
    expect(whiteKeyCount(48, 37)).toBe(22)
    expect(whiteKeyCount(48, 25)).toBe(15)
  })

  it('computes a physical width close to real instruments', () => {
    // a real 88-key keyboard spans about 1220mm
    expect(spanWidthMm(21, 88, 23.5)).toBeCloseTo(1222, 0)
    // a 61-key keyboard is roughly 85cm
    expect(spanWidthMm(36, 61, 23.5)).toBeCloseTo(846, 0)
  })

  it('falls back to a usable preset for unknown ids', () => {
    expect(findPreset('nope').id).toBe(KEYBOARD_PRESETS[3].id)
  })
})
