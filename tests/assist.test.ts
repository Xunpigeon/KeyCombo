import { describe, expect, it } from 'vitest'
import {
  AssistSession,
  assistChordComplete,
  assistCovers,
  assistPress,
  assistTargets,
  assistWindow
} from '../src/renderer/src/core/assist'

const C3 = 48
const C4 = 60
const CS4 = 61
const D4 = 62
const DS4 = 63
const E4 = 64
const F4 = 65
const G4 = 67
const C5 = 72

describe('assistWindow', () => {
  it('covers one white key on each side plus the black keys between them', () => {
    // The user's own example: target C#4, they press D4 -> C4, C#4, D4, D#4, E4.
    const { lo, hi } = assistWindow(D4)
    expect([lo, hi]).toEqual([C4, E4])
    for (const midi of [C4, CS4, D4, DS4, E4]) expect(assistCovers(D4, midi)).toBe(true)
    expect(assistCovers(D4, F4)).toBe(false)
    expect(assistCovers(D4, CS4 - 2)).toBe(false)
  })

  it('never reaches the white key past the neighbour', () => {
    // Pressing F4 may reach E4..G4 — including the black keys in between, but not D4.
    expect(assistCovers(F4, D4)).toBe(false)
    expect(assistCovers(F4, E4)).toBe(true)
    expect(assistCovers(F4, G4)).toBe(true)
  })
})

describe('assistTargets', () => {
  it('sounds the score pitch, never the pitch that was pressed', () => {
    // Target C4. C4 itself, or the neighbours D4 / B3, all sound C4.
    expect(assistTargets(C4, [C4])).toEqual([C4])
    expect(assistTargets(D4, [C4])).toEqual([C4])
    expect(assistTargets(CS4, [C4])).toEqual([C4])
  })

  it('covers the user’s example: target C#4 reached by pressing D4', () => {
    expect(assistTargets(D4, [CS4])).toEqual([CS4])
    // C#4's window is C4..D4, so the black key itself, C4 and D4 all reach it.
    for (const key of [C4, CS4, D4]) expect(assistTargets(key, [CS4])).toEqual([CS4])
    // E4's window is D4..F4 — it must not reach down to C#4.
    expect(assistTargets(E4, [CS4])).toEqual([])
  })

  it('ignores a key that is too far from the target', () => {
    expect(assistTargets(C5, [C4])).toEqual([])
    expect(assistPress(C5, [C4])).toEqual({ sounded: [], covered: [] })
  })

  it('picks the nearest target when several are in reach', () => {
    // Pressing E4 reaches D4..F4. F4 is 1 semitone away, D4 is 2 — F4 wins.
    expect(assistTargets(E4, [D4, F4])).toEqual([F4])
    // A genuine tie: pressing E4 with D#4 and F4? D#4 is 1 away, F4 is 1 away → the lower.
    expect(assistTargets(E4, [F4, DS4])).toEqual([DS4])
    // Pressing G4 reaches F4..A4, and G4 itself is the target.
    expect(assistTargets(G4, [F4, G4])).toEqual([G4])
  })

  it('breaks ties towards the lower pitch', () => {
    // D4 pressed, C#4 and D#4 both 1 semitone away.
    expect(assistTargets(D4, [DS4, CS4])).toEqual([CS4])
  })
})

describe('assistPress', () => {
  it('advances on a single-note target', () => {
    expect(assistPress(D4, [C4])).toEqual({ sounded: [C4], covered: [C4] })
  })

  it('sounds the nearest reachable note and records what it covered', () => {
    // Chord C4+E4+G4, pressing C4: only C4 is within its window, so it sounds C4 and covers it.
    const result = assistPress(C4, [C4, E4, G4])
    expect(result.sounded).toEqual([C4])
    expect(result.covered).toEqual([C4])
    expect(assistChordComplete([C4, E4, G4], result.covered)).toBe(false)
  })

  it('completes a chord once every note has been covered by some key', () => {
    // Three keys, each covering its own slice — this is exactly the intended workflow.
    let covered: number[] = []
    for (const key of [C4, E4, G4]) {
      covered = assistPress(key, [C4, E4, G4], covered).covered
    }
    expect(assistChordComplete([C4, E4, G4], covered)).toBe(true)
  })

  it('handles a two-hand chord that spans octaves', () => {
    // C3 + C5: no single key can reach both, and none needs to.
    const targets = [C3, C5]
    const first = assistPress(C3, targets)
    expect(first.sounded).toEqual([C3])
    expect(assistChordComplete(targets, first.covered)).toBe(false)

    const second = assistPress(C5, targets, first.covered)
    expect(second.sounded).toEqual([C5])
    expect(assistChordComplete(targets, second.covered)).toBe(true)
  })

  it('does nothing without targets', () => {
    expect(assistPress(D4, [])).toEqual({ sounded: [], covered: [] })
  })
})

describe('AssistSession', () => {
  it('triggers exactly once per press and requires a release in between', () => {
    const session = new AssistSession()
    expect(session.press(D4, [C4]).start).toEqual([C4])
    // Still held: pressing again must not retrigger.
    expect(session.press(D4, [C4]).start).toEqual([])
    session.release(D4)
    expect(session.press(D4, [C4]).start).toEqual([C4])
  })

  it('triggers three stacked notes three times', () => {
    const session = new AssistSession()
    const starts: number[] = []
    for (let i = 0; i < 3; i++) {
      starts.push(...session.press(D4, [C4]).start)
      session.release(D4)
    }
    expect(starts).toEqual([C4, C4, C4])
  })

  it('holds the note while the key is down and stops it on release', () => {
    const session = new AssistSession()
    session.press(C4, [C4])
    expect(session.sounding).toEqual([C4])
    expect(session.release(C4)).toEqual([C4])
    expect(session.sounding).toEqual([])
  })

  it('keeps a shared pitch alive until the last key is released', () => {
    const session = new AssistSession()
    // Both C4 and D4 can reach the C4 target, so both inputs sound the same pitch.
    session.press(C4, [C4])
    session.press(D4, [C4])
    expect(session.sounding).toEqual([C4])
    // Two inputs are sounding the same pitch; the first release must not cut it.
    expect(session.release(C4)).toEqual([])
    expect(session.sounding).toEqual([C4])
    expect(session.release(D4)).toEqual([C4])
    expect(session.sounding).toEqual([])
  })

  it('releases everything on reset, leaving no stuck notes or mappings', () => {
    const session = new AssistSession()
    session.press(C4, [C4])
    session.press(E4, [E4])
    expect(session.reset().sort()).toEqual([C4, E4])
    expect(session.sounding).toEqual([])
    expect(session.heldInputs).toEqual([])
    expect(session.isDown(C4)).toBe(false)
  })

  it('tracks held inputs separately from sounding pitches', () => {
    const session = new AssistSession()
    session.press(D4, [C4])
    expect(session.heldInputs).toEqual([D4])
    expect(session.sounding).toEqual([C4])
  })
})
