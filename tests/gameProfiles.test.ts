import { describe, expect, it } from 'vitest'
import {
  DELTA_PROFILE,
  FFXIV_PROFILE,
  GAME_PROFILES,
  GENSHIN_PROFILE,
  SKY_PROFILE,
  getProfile
} from '../src/shared/game/profiles'
import {
  applyOverrides,
  countBinds,
  keyCodeLabel,
  playableSet,
  resolvePlayable,
  shiftCombinations,
  triggerLabel
} from '../src/shared/game/profile'

describe('profile integrity', () => {
  it('has unique key codes and pitches in every row', () => {
    for (const profile of GAME_PROFILES) {
      const codes = new Set<string>()
      const midis = new Set<number>()
      for (const row of profile.rows) {
        for (const bind of row.binds) {
          expect(codes.has(bind.trigger.code), `${profile.id} duplicate key ${bind.trigger.code}`).toBe(false)
          expect(midis.has(bind.midi), `${profile.id} duplicate pitch ${bind.midi}`).toBe(false)
          codes.add(bind.trigger.code)
          midis.add(bind.midi)
          expect(bind.midi).toBeGreaterThanOrEqual(profile.range.min)
          expect(bind.midi).toBeLessThanOrEqual(profile.range.max)
        }
      }
    }
  })

  it('keeps every reachable pitch inside the declared range', () => {
    for (const profile of GAME_PROFILES) {
      for (const midi of resolvePlayable(profile).keys()) {
        expect(midi).toBeGreaterThanOrEqual(profile.range.min)
        expect(midi).toBeLessThanOrEqual(profile.range.max)
      }
    }
  })
})

describe('genshin windsong lyre', () => {
  it('has 21 diatonic keys spanning C3 to B5', () => {
    expect(countBinds(GENSHIN_PROFILE)).toBe(21)
    const playable = playableSet(GENSHIN_PROFILE)
    expect(playable.size).toBe(21)
    expect(playable.has(48)).toBe(true) // Z = C3
    expect(playable.has(83)).toBe(true) // U = B5
    expect(playable.has(60)).toBe(true) // A = C4
    expect(GENSHIN_PROFILE.rows[0].binds[0].trigger.code).toBe('KeyZ')
  })

  it('has no sharps at all', () => {
    const classes = new Set([...playableSet(GENSHIN_PROFILE)].map((midi) => midi % 12))
    expect([...classes].sort((a, b) => a - b)).toEqual([0, 2, 4, 5, 7, 9, 11])
  })

  it('allows chords and gives readable labels', () => {
    expect(GENSHIN_PROFILE.maxPolyphony).toBeNull()
    const playable = resolvePlayable(GENSHIN_PROFILE)
    expect(playable.get(60)?.label).toBe('A')
    expect(playable.get(48)?.label).toBe('Z')
  })
})

describe('sky 15-key instrument', () => {
  it('maps the three rows of five keys to C4-C6', () => {
    expect(countBinds(SKY_PROFILE)).toBe(15)
    expect(resolvePlayable(SKY_PROFILE).get(60)?.label).toBe('Y')
    expect(resolvePlayable(SKY_PROFILE).get(76)?.label).toBe(';')
    expect(resolvePlayable(SKY_PROFILE).get(84)?.label).toBe('/')
    expect(playableSet(SKY_PROFILE).size).toBe(15)
  })
})

describe('delta force harmonica', () => {
  it('reaches three octaves and semitones through mouse modifiers', () => {
    const playable = resolvePlayable(DELTA_PROFILE)
    expect(playable.get(60)?.label).toBe('Z')
    expect(playable.get(61)?.label).toBe('中键+Z')
    expect(playable.get(48)?.label).toBe('左键+Z')
    expect(playable.get(74)?.label).toBe('右键+X')
    expect(playable.get(84)?.label).toBe('右键+,')
    expect(DELTA_PROFILE.maxPolyphony).toBe(1)
  })

  it('is flagged as unverified so the UI asks for calibration', () => {
    expect(DELTA_PROFILE.confidence).toBe('unverified')
  })
})

describe('ffxiv bard', () => {
  it('covers three chromatic octaves with Ctrl/Shift', () => {
    const playable = resolvePlayable(FFXIV_PROFILE)
    expect(countBinds(FFXIV_PROFILE)).toBe(12)
    expect(playable.size).toBe(36) // 48..83
    expect(playable.get(60)?.label).toBe('Z')
    expect(playable.get(61)?.label).toBe('S')
    expect(playable.get(48)?.label).toBe('Ctrl+Z')
    expect(playable.get(72)?.label).toBe('Shift+Z')
  })

  it('is monophonic', () => {
    expect(FFXIV_PROFILE.maxPolyphony).toBe(1)
  })
})

describe('shift combinations', () => {
  it('grows as powers of two and prefers fewer modifiers', () => {
    expect(shiftCombinations([])).toEqual([[]])
    expect(shiftCombinations(DELTA_PROFILE.shifts)).toHaveLength(8)
    expect(shiftCombinations(DELTA_PROFILE.shifts)[0]).toEqual([])
  })

  it('lets the plain trigger win when a pitch is reachable twice', () => {
    const playable = resolvePlayable(DELTA_PROFILE)
    // 72 is reachable as "," and as "右键+Z"; the plain key must win
    expect(playable.get(72)?.label).toBe(',')
  })
})

describe('overrides and labels', () => {
  it('remaps a base key and a modifier without touching the rest', () => {
    const patched = applyOverrides(GENSHIN_PROFILE, { '48': 'KeyT' }, { '0': 'KeyK' })
    expect(resolvePlayable(patched).get(48)?.label).toBe('T')
    expect(resolvePlayable(patched).get(50)?.label).toBe('X')
    expect(patched.profileVersion).toBe(GENSHIN_PROFILE.profileVersion)

    const ffxivPatched = applyOverrides(FFXIV_PROFILE, {}, { '0': 'KeyK' })
    expect(resolvePlayable(ffxivPatched).get(48)?.label).toBe('K+Z')
  })

  it('names keys and mouse buttons for the UI', () => {
    expect(keyCodeLabel('KeyZ')).toBe('Z')
    expect(keyCodeLabel('Semicolon')).toBe(';')
    expect(keyCodeLabel('ControlLeft')).toBe('Ctrl')
    expect(keyCodeLabel('Digit2')).toBe('2')
    expect(triggerLabel({ kind: 'mouse', code: 'MouseMiddle' })).toBe('中键')
  })

  it('falls back to the first profile for unknown ids', () => {
    expect(getProfile('nope').id).toBe(GENSHIN_PROFILE.id)
  })
})