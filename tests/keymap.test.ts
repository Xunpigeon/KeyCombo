import { describe, expect, it } from 'vitest'
import {
  DEFAULT_KEY_MAP,
  bindKey,
  buildKeyHints,
  codeForMidi,
  defaultKeyMap,
  keyLabel,
  midiForKey,
  nextUnboundMidi,
  normalizeKeyMap,
  normalizeModifier,
  shiftOctaves,
  unbindMidi
} from '../src/shared/keymap'
import { isBlackKey } from '../src/shared/keyboard'

describe('default key map', () => {
  it('lays the QWERTY piano over one and a half octaves from C4', () => {
    expect(DEFAULT_KEY_MAP).toHaveLength(17)
    expect(midiForKey(DEFAULT_KEY_MAP, 'KeyA')).toBe(60)
    expect(midiForKey(DEFAULT_KEY_MAP, 'KeyW')).toBe(61)
    expect(midiForKey(DEFAULT_KEY_MAP, 'KeyK')).toBe(72)
    expect(midiForKey(DEFAULT_KEY_MAP, 'Semicolon')).toBe(76)
    expect(midiForKey(DEFAULT_KEY_MAP, 'KeyP')).toBe(75)
    expect(midiForKey(DEFAULT_KEY_MAP, 'KeyQ')).toBeNull()
  })

  it('sorts bindings by pitch and keeps the codes unique', () => {
    const map = defaultKeyMap(48)
    const midis = map.map((binding) => binding.midi)
    expect([...midis].sort((a, b) => a - b)).toEqual(midis)
    expect(new Set(map.map((binding) => binding.code)).size).toBe(map.length)
  })
})

describe('binding keys', () => {
  it('replaces both the old code and the old note so the map stays one-to-one', () => {
    const map = bindKey(DEFAULT_KEY_MAP, 'KeyA', 62)
    expect(midiForKey(map, 'KeyA')).toBe(62)
    expect(midiForKey(map, 'KeyS')).toBeNull()
    expect(codeForMidi(map, 60)).toBeNull()
    expect(codeForMidi(map, 62)).toBe('KeyA')
    expect(map).toHaveLength(DEFAULT_KEY_MAP.length - 1)
  })

  it('unbinds by pitch', () => {
    const map = unbindMidi(DEFAULT_KEY_MAP, 60)
    expect(midiForKey(map, 'KeyA')).toBeNull()
    expect(map).toHaveLength(DEFAULT_KEY_MAP.length - 1)
  })

  it('shifts whole octaves and refuses to leave the MIDI range', () => {
    const up = shiftOctaves(DEFAULT_KEY_MAP, 1)
    expect(up).not.toBeNull()
    expect(midiForKey(up!, 'KeyA')).toBe(72)

    const top = [{ code: 'KeyA', midi: 120 }]
    expect(shiftOctaves(top, 1)).toBeNull()
    expect(shiftOctaves([{ code: 'KeyA', midi: 5 }], -1)).toBeNull()
  })

  it('finds the next piano key without a binding', () => {
    const map = [
      { code: 'KeyA', midi: 60 },
      { code: 'KeyS', midi: 62 }
    ]
    expect(nextUnboundMidi(map, 60, 60, 64)).toBe(61)
    expect(nextUnboundMidi(map, 61, 60, 64)).toBe(61)
    expect(nextUnboundMidi(map, 62, 60, 64)).toBe(63)
    expect(nextUnboundMidi([{ code: 'KeyA', midi: 60 }], 60, 60, 60)).toBeNull()
  })

  it('wraps around when everything above is already bound', () => {
    const map = [
      { code: 'KeyS', midi: 61 },
      { code: 'KeyD', midi: 62 },
      { code: 'KeyF', midi: 63 },
      { code: 'KeyG', midi: 64 }
    ]
    expect(nextUnboundMidi(map, 62, 60, 64)).toBe(60)
  })
})

describe('falling-note key hints', () => {
  it('maps every bound note to its key label', () => {
    const hints = buildKeyHints(DEFAULT_KEY_MAP)
    expect(hints.size).toBe(DEFAULT_KEY_MAP.length)
    expect(hints.get(60)).toBe('A')
    expect(hints.get(61)).toBe('W')
    expect(hints.get(76)).toBe(';')
    expect(hints.get(59)).toBeUndefined()
  })

  it('follows rebinds and octave shifts', () => {
    const rebound = bindKey(DEFAULT_KEY_MAP, 'KeyQ', 60)
    expect(buildKeyHints(rebound).get(60)).toBe('Q')

    const shifted = shiftOctaves(rebound, 1)
    expect(shifted).not.toBeNull()
    expect(buildKeyHints(shifted!).get(72)).toBe('Q')
    expect(buildKeyHints(shifted!).get(60)).toBeUndefined()
  })
})

describe('key labels', () => {  it('turns physical codes into something readable', () => {
    expect(keyLabel('KeyA')).toBe('A')
    expect(keyLabel('Digit1')).toBe('1')
    expect(keyLabel('Semicolon')).toBe(';')
    expect(keyLabel('ArrowUp')).toBe('↑')
    expect(keyLabel('Numpad4')).toBe('小键盘4')
    expect(keyLabel('Space')).toBe('空格')
    expect(keyLabel('F5')).toBe('F5')
    expect(keyLabel('SomethingOdd')).toBe('SomethingOdd')
  })
})

describe('normalizeKeyMap', () => {
  it('falls back to the default map for junk', () => {
    expect(normalizeKeyMap(null)).toEqual(DEFAULT_KEY_MAP)
    expect(normalizeKeyMap('nope')).toEqual(DEFAULT_KEY_MAP)
    expect(normalizeKeyMap([])).toEqual([])
  })

  it('drops duplicate codes and pitches and clamps the range', () => {
    const map = normalizeKeyMap([
      { code: 'KeyA', midi: 60 },
      { code: 'KeyA', midi: 62 },
      { code: 'KeyS', midi: 60 },
      { code: 'KeyD', midi: 999 },
      { code: 'KeyF', midi: -5 },
      { code: 7, midi: 64 },
      { midi: 65 },
      null
    ])
    expect(map).toEqual([
      { code: 'KeyF', midi: 0 },
      { code: 'KeyA', midi: 60 },
      { code: 'KeyD', midi: 127 }
    ])
  })
})

describe('mapping helpers', () => {
  it('can skip the black keys when walking to the next free key', () => {
    const map = defaultKeyMap(60)
    const last = 60 + 24
    const plain = nextUnboundMidi(map, 62, 60, last)
    const white = nextUnboundMidi(map, 62, 60, last, { skipBlack: true })
    expect(plain).not.toBeNull()
    expect(white).not.toBeNull()
    expect(isBlackKey(white!)).toBe(false)
    // skipping black keys must still land past the starting point
    expect(white!).toBeGreaterThanOrEqual(62)
  })

  it('never returns an already bound key when skipping black keys', () => {
    const map = defaultKeyMap(60)
    for (let from = 60; from < 80; from++) {
      const next = nextUnboundMidi(map, from, 60, 84, { skipBlack: true })
      if (next === null) continue
      expect(isBlackKey(next)).toBe(false)
      expect(map.some((binding) => binding.midi === next)).toBe(false)
    }
  })

  it('treats both sides of a modifier as the same shortcut key', () => {
    expect(normalizeModifier('ControlLeft')).toBe('Control')
    expect(normalizeModifier('ControlRight')).toBe('Control')
    expect(normalizeModifier('ShiftRight')).toBe('Shift')
    expect(normalizeModifier('KeyZ')).toBe('KeyZ')
    expect(keyLabel('ControlLeft')).toBe('Ctrl')
    expect(keyLabel('ShiftLeft')).toBe('Shift')
  })
})
