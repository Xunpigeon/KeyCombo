import { describe, expect, it } from 'vitest'
import { Engine, type EngineConfig } from '../src/renderer/src/core/engine'
import type { NoteEvent, SongData } from '../src/shared/types'

function makeSong(entries: Array<[number, number]>, options?: { track?: number; hand?: 'L' | 'R' }): SongData {
  const notes: NoteEvent[] = entries.map(([midi, time], index) => ({
    index,
    midi,
    time,
    duration: 0.5,
    track: options?.track ?? 0,
    hand: options?.hand ?? 'R',
    velocity: 0.8
  }))
  notes.sort((a, b) => a.time - b.time)
  notes.forEach((note, index) => {
    note.index = index
  })
  const duration = Math.max(...notes.map((n) => n.time + n.duration)) + 0.5
  return {
    name: 'test',
    notes,
    duration,
    trackCount: 1,
    minMidi: Math.min(...notes.map((n) => n.midi)),
    maxMidi: Math.max(...notes.map((n) => n.midi)),
    bpm: 120,
    ppq: 480,
    beatTimes: [0, 0.5, 1, 1.5, 2, 2.5, 3, 3.5, 4],
    barTimes: [0, 2, 4]
  }
}

function makeEngine(song: SongData, config: Partial<EngineConfig> = {}): Engine {
  const engine = new Engine()
  engine.setSong(song)
  engine.setConfig({
    waitMode: true,
    earlyWindowSec: 0.5,
    chordMode: 'all',
    holdAdvances: false,
    speed: 1,
    countInSec: 0,
    loopEnabled: false,
    loopStart: 0,
    loopEnd: 0,
    handFilter: 'both',
    outOfRange: 'ghost',
    firstMidi: 36,
    keyCount: 61,
    trackVisible: [true],
    trackHandOverride: [null],
    ...config
  })
  return engine
}

const C4 = 60
const D4 = 62
const E4 = 64

describe('Engine normal playback', () => {
  it('advances with dt * speed when wait mode is off', () => {
    const engine = makeEngine(makeSong([[C4, 1]]), { waitMode: false })
    engine.play()
    engine.advance(0.4)
    expect(engine.time).toBeCloseTo(0.4, 5)
    engine.setConfig({ speed: 0.5 })
    engine.advance(0.4)
    expect(engine.time).toBeCloseTo(0.6, 5)
  })

  it('stops at the end of the song', () => {
    const song = makeSong([[C4, 1]])
    const engine = makeEngine(song, { waitMode: false })
    engine.play()
    engine.advance(30)
    expect(engine.time).toBeCloseTo(song.duration, 5)
    expect(engine.playing).toBe(false)
  })
})

describe('Engine wait mode', () => {
  it('freezes the clock on the judgment line until the right key is played', () => {
    const engine = makeEngine(makeSong([[C4, 1], [D4, 3]]))
    engine.play()
    engine.advance(2)
    expect(engine.time).toBeCloseTo(1, 5)
    expect(engine.atGate).toBe(true)
    expect(engine.gateNotes.map((i) => engine.effMidi[i])).toEqual([C4])

    engine.advance(1)
    expect(engine.time).toBeCloseTo(1, 5)

    engine.press(C4)
    engine.advance(0.5)
    expect(engine.time).toBeCloseTo(1.5, 5)
    expect(engine.atGate).toBe(false)

    engine.advance(5)
    expect(engine.time).toBeCloseTo(3, 5)
  })

  it('ignores wrong notes and keeps waiting', () => {
    const engine = makeEngine(makeSong([[C4, 1]]))
    engine.play()
    engine.advance(1.2)
    engine.press(E4)
    engine.advance(0.5)
    expect(engine.time).toBeCloseTo(1, 5)
    expect(engine.lastWrongNote?.midi).toBe(E4)
  })

  it('requires every note of a chord when chordMode is all', () => {
    const engine = makeEngine(makeSong([[C4, 1], [E4, 1], [D4, 3]]))
    engine.play()
    engine.advance(2)
    engine.press(C4)
    engine.advance(0.5)
    expect(engine.time).toBeCloseTo(1, 5)
    engine.press(E4)
    engine.advance(0.5)
    expect(engine.time).toBeCloseTo(1.5, 5)
  })

  it('accepts a single note of a chord when chordMode is any', () => {
    const engine = makeEngine(makeSong([[C4, 1], [E4, 1], [D4, 3]]), { chordMode: 'any' })
    engine.play()
    engine.advance(2)
    engine.press(C4)
    engine.advance(0.5)
    expect(engine.time).toBeCloseTo(1.5, 5)
  })

  it('does not let a held key carry the player into the next onset', () => {
    // Pressing C4 for the first note must not also clear the repeated C4 that follows:
    // that was exactly the "stacked notes stream past while I keep holding" bug.
    const engine = makeEngine(makeSong([[C4, 1], [C4, 2]]))
    engine.play()
    engine.advance(1)
    engine.press(C4)
    engine.advance(1)
    engine.advance(1)
    expect(engine.time).toBeCloseTo(2, 5)

    // A fresh press for the second onset is what finally releases it.
    engine.release(C4)
    engine.press(C4)
    engine.advance(1)
    expect(engine.time).toBeCloseTo(3, 5)
  })

  it('needs one press per repeated note even inside the early window', () => {
    // 1.0 / 1.2 / 1.4 all sit inside the 0.5 s early window of a press at 1.0, so the old
    // code cleared all three from a single key-down.
    const engine = makeEngine(makeSong([[C4, 1], [C4, 1.2], [C4, 1.4]]))
    engine.play()
    engine.advance(1)
    engine.press(C4)
    engine.release(C4)
    engine.advance(1)
    expect(engine.time).toBeCloseTo(1.2, 5)

    engine.press(C4)
    engine.release(C4)
    engine.advance(1)
    expect(engine.time).toBeCloseTo(1.4, 5)
  })

  it('clears a duplicated pitch inside one chord with a single press', () => {
    // Two tracks landing on the same key at the same instant (or a duplicated note in the
    // MIDI). One press has to clear both, or wait mode could never get past it.
    const engine = makeEngine(makeSong([[C4, 1], [C4, 1.001]]))
    engine.play()
    engine.advance(1)
    engine.press(C4)
    engine.advance(0.5)
    expect(engine.time).toBeCloseTo(1.5, 5)
  })

  it('lets a held key count again when the old behaviour is switched on', () => {
    const engine = makeEngine(makeSong([[C4, 1], [C4, 2]]), { holdAdvances: true })
    engine.play()
    engine.advance(1)
    engine.press(C4)
    engine.advance(1)
    // Still holding C4 when the second one arrives, so it counts.
    expect(engine.time).toBeCloseTo(2, 5)
  })

  it('honours the early-press window', () => {
    const engine = makeEngine(makeSong([[C4, 1], [D4, 3]]), { earlyWindowSec: 0.3 })
    engine.play()
    engine.advance(0.2)
    engine.press(C4)
    engine.advance(0.5)
    expect(engine.time).toBeCloseTo(0.7, 5)
    // 0.2 + 0.3 < 1.0, so that early press must not count: the note still blocks
    engine.advance(1)
    expect(engine.time).toBeCloseTo(1, 5)

    const other = makeEngine(makeSong([[C4, 1], [D4, 3]]), { earlyWindowSec: 0.9 })
    other.play()
    other.advance(0.2)
    other.press(C4)
    other.advance(0.5)
    expect(other.time).toBeCloseTo(0.7, 5)
    other.advance(1.5)
    expect(other.time).toBeCloseTo(2.2, 5)
  })

  it('skipGate releases a chord the player cannot play', () => {
    const engine = makeEngine(makeSong([[C4, 1], [E4, 1]]))
    engine.play()
    engine.advance(2)
    engine.skipGate()
    engine.advance(0.5)
    expect(engine.time).toBeCloseTo(1.5, 5)
  })

  it('lets out-of-range notes through instead of deadlocking', () => {
    // MIDI 24 is below the C2..C7 range of the test keyboard, so it must not block
    const engine = makeEngine(makeSong([[24, 1], [C4, 2]]), { outOfRange: 'ghost' })
    engine.play()
    engine.advance(2.5)
    expect(engine.time).toBeCloseTo(2, 5)
    expect(engine.gateNotes.map((i) => engine.effMidi[i])).toEqual([C4])
    engine.press(C4)
    engine.advance(2)
    expect(engine.time).toBeCloseTo(3, 5)
  })

  it('folds out-of-range notes into the keyboard and then waits for them', () => {
    // 24 folds up one octave at a time until it lands inside C2..C7 -> 36
    const engine = makeEngine(makeSong([[24, 1]]), { outOfRange: 'fold' })
    engine.play()
    engine.advance(2)
    expect(engine.time).toBeCloseTo(1, 5)
    expect(engine.gateNotes.map((i) => engine.effMidi[i])).toEqual([36])
    engine.press(36)
    engine.advance(0.5)
    expect(engine.time).toBeCloseTo(1.5, 5)
  })

  it('does not block on notes filtered out by hand', () => {
    const song = makeSong([[48, 1], [60, 1]])
    song.notes[0].hand = 'L'
    song.notes[1].hand = 'R'
    const engine = makeEngine(song, { handFilter: 'R' })
    engine.play()
    engine.advance(2)
    expect(engine.time).toBeCloseTo(1, 5)
    expect(engine.gateNotes.map((i) => engine.effMidi[i])).toEqual([60])
  })

  it('does not block on hidden tracks', () => {
    const engine = makeEngine(makeSong([[C4, 1]]), { trackVisible: [false] })
    engine.play()
    engine.advance(2)
    expect(engine.time).toBeCloseTo(2, 5)
  })
})

describe('Engine seek and loop', () => {
  it('marks earlier notes as played when seeking forward', () => {
    const engine = makeEngine(makeSong([[C4, 1], [D4, 3], [E4, 5]]))
    engine.seek(2)
    engine.play()
    engine.advance(2)
    expect(engine.time).toBeCloseTo(3, 5)
    engine.press(D4)
    engine.advance(3)
    expect(engine.time).toBeCloseTo(5, 5)
  })

  it('re-arms notes when seeking backwards', () => {
    const engine = makeEngine(makeSong([[C4, 1], [D4, 3]]))
    engine.seek(4)
    engine.seek(0.5)
    engine.play()
    engine.advance(2)
    expect(engine.time).toBeCloseTo(1, 5)
  })

  it('wraps around an A-B loop in normal playback', () => {
    const engine = makeEngine(makeSong([[C4, 0.5], [D4, 1], [E4, 1.5], [C4, 4]]), {
      waitMode: false,
      loopEnabled: true,
      loopStart: 0.5,
      loopEnd: 1.5
    })
    engine.play()
    engine.advance(3)
    expect(engine.time).toBeGreaterThanOrEqual(0.5)
    expect(engine.time).toBeLessThan(1.6)
  })

  it('counts in before starting to move', () => {
    const engine = makeEngine(makeSong([[C4, 1]]), { waitMode: false, countInSec: 2 })
    engine.play()
    engine.advance(1)
    expect(engine.time).toBeCloseTo(0, 5)
    expect(engine.countInRemaining).toBeCloseTo(1, 5)
    engine.advance(1.5)
    expect(engine.time).toBeCloseTo(0.5, 5)
  })
})

describe('Engine.freeAssistGroup (辅助演奏 · 自由模式)', () => {
  function freeEngine(config: Partial<EngineConfig> = {}): Engine {
    // A chord at 1.0 (C4 + E4) and a single note at 2.0 (D4).
    return makeEngine(
      makeSong([
        [C4, 1],
        [E4, 1],
        [D4, 2]
      ]),
      { waitMode: false, earlyWindowSec: 0.5, ...config }
    )
  }

  it('returns the chord that is due now, with effective pitches resolved by index', () => {
    const engine = freeEngine()
    const group = engine.freeAssistGroup(1.0)
    expect(group?.time).toBe(1)
    expect(group?.notes.map((index) => engine.effMidi[index])).toEqual([C4, E4])
  })

  it('accepts a press up to the early window before the chord', () => {
    const engine = freeEngine()
    expect(engine.freeAssistGroup(0.5)?.time).toBe(1)
    expect(engine.freeAssistGroup(0.49)).toBeNull()
  })

  it('accepts a press shortly after the chord (free mode never freezes the clock)', () => {
    const engine = freeEngine()
    expect(engine.freeAssistGroup(1.29)?.time).toBe(1)
    expect(engine.freeAssistGroup(1.31)).toBeNull()
  })

  it('moves on to the next chord once the previous one is out of its late window', () => {
    const engine = freeEngine()
    // After the chord at 1.0 is too old, 1.6 is within the early window of the note at 2.0.
    expect(engine.freeAssistGroup(1.6)?.time).toBe(2)
  })

  it('returns null after the last chord has gone by', () => {
    const engine = freeEngine()
    expect(engine.freeAssistGroup(2.31)).toBeNull()
  })

  it('never changes the clock or the gate, unlike wait mode', () => {
    const engine = freeEngine()
    engine.time = 0.7
    const before = engine.time
    const group = engine.freeAssistGroup()
    expect(group?.time).toBe(1)
    expect(engine.time).toBe(before)
    expect(engine.gateNotes).toEqual([])
  })
})
