import { describe, expect, it } from 'vitest'
import { Engine, type EngineConfig } from '../src/renderer/src/core/engine'
import {
  RHYTHM_ACCURACY,
  RHYTHM_TIMING,
  RhythmSession,
  rankFor,
  roundRhythmScore
} from '../src/renderer/src/core/rhythm'
import type { NoteEvent, SongData } from '../src/shared/types'

const C4 = 60
const CS4 = 61
const D4 = 62
const E4 = 64

function makeSong(entries: Array<[number, number]>): SongData {
  const notes: NoteEvent[] = entries
    .map(([midi, time], index) => ({
      index,
      midi,
      time,
      duration: 0.5,
      track: 0,
      hand: 'R' as const,
      velocity: 0.8
    }))
    .sort((a, b) => a.time - b.time || a.midi - b.midi)
  notes.forEach((note, index) => {
    note.index = index
  })
  const duration = Math.max(...notes.map((n) => n.time + n.duration)) + 0.5
  return {
    name: 'rhythm test',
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

function makeEngine(entries: Array<[number, number]>, config: Partial<EngineConfig> = {}): Engine {
  const engine = new Engine()
  engine.setSong(makeSong(entries))
  engine.setConfig({
    waitMode: false,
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

function scoreFor(notes: Array<[number, number]>, offset: number, assist = false): RhythmSession {
  const engine = makeEngine(notes)
  const session = new RhythmSession()
  session.reset(engine)
  for (const [midi, time] of notes) {
    session.press(time + offset, midi, assist)
  }
  return session
}

describe('rhythm scoring', () => {
  it('uses the Phigros split scaled to 100,000: 90,000 notes + 10,000 combo', () => {
    const session = scoreFor([[C4, 1], [D4, 2], [E4, 3], [C4, 4]], 0)
    expect(session.score).toBe(100_000)
    expect(session.rank).toBe('AP')
    expect(session.allPerfect).toBe(true)
    expect(session.fullCombo).toBe(true)
  })

  it('gives an all-Good full combo exactly 68,500 (Phigros Good weight 65%)', () => {
    const session = scoreFor([[C4, 1], [D4, 2], [E4, 3], [C4, 4]], 0.14)
    expect(session.counts.good).toBe(4)
    expect(session.accuracy).toBeCloseTo(RHYTHM_ACCURACY.good, 6)
    // Good accuracy 0.65 -> 90,000 * 0.65 + 10,000 = 68,500.
    expect(session.score).toBe(68_500)
    expect(session.rank).toBe('FC')
  })

  it('gives all-Great a full combo score of 82,000 with Great = 80%', () => {
    const session = scoreFor([[C4, 1], [D4, 2]], 0.1)
    expect(session.counts.great).toBe(2)
    expect(session.score).toBe(82_000)
    expect(session.rank).toBe('FC')
  })

  it('uses Excellent / Great / Good accuracy weights 100% / 80% / 65%', () => {
    expect(RHYTHM_ACCURACY).toEqual({ excellent: 1, great: 0.8, good: 0.65 })
  })
})

describe('rhythm timing windows', () => {
  function judgementAt(time: number): string {
    const engine = makeEngine([[C4, 1]])
    const session = new RhythmSession()
    session.reset(engine)
    const outcome = session.press(time, C4, false)
    return outcome.judged[0]?.judgement ?? 'none'
  }

  it('maps ±80ms to Excellent, ±120ms to Great and ±160ms to Good', () => {
    expect(RHYTHM_TIMING).toEqual({ excellent: 0.08, great: 0.12, good: 0.16 })
    expect(judgementAt(1.0)).toBe('excellent')
    expect(judgementAt(1.08)).toBe('excellent')
    expect(judgementAt(1.081)).toBe('great')
    expect(judgementAt(1.12)).toBe('great')
    expect(judgementAt(1.121)).toBe('good')
    expect(judgementAt(1.16)).toBe('good')
    expect(judgementAt(0.919)).toBe('great')
    expect(judgementAt(0.92)).toBe('excellent')
    expect(judgementAt(0.881)).toBe('great')
    expect(judgementAt(0.879)).toBe('good')
  })

  it('treats a press before the Good window as too early and breaks the combo', () => {
    const engine = makeEngine([[C4, 1]])
    const session = new RhythmSession()
    session.reset(engine)
    const early = session.press(0.83, C4, false)
    expect(early).toEqual({ judged: [], broken: true })
    // The note is not consumed by an early press; the player can still hit it in time.
    const onTime = session.press(1, C4, false)
    expect(onTime.judged[0]?.judgement).toBe('excellent')
    expect(session.counts.excellent).toBe(1)
  })

  it('marks a note missed after its Good window and breaks the combo', () => {
    const engine = makeEngine([[C4, 1], [D4, 2]])
    const session = new RhythmSession()
    session.reset(engine)
    const update = session.update(1.17)
    expect(update).toEqual({ missed: 1, broken: true })
    expect(session.combo).toBe(0)
    expect(session.counts.miss).toBe(1)
    expect(session.counts.excellent).toBe(0)
    expect(session.score).toBe(0)
  })

  it('treats a press after the Good window as a miss, not a late hit', () => {
    const engine = makeEngine([[C4, 1]])
    const session = new RhythmSession()
    session.reset(engine)
    const outcome = session.press(1.2, C4, false)
    expect(outcome.judged).toEqual([])
    expect(outcome.broken).toBe(true)
    expect(session.counts.miss).toBe(1)
    expect(session.counts.good).toBe(0)
  })
})

describe('rhythm combo rules', () => {
  it('increments the combo for each judged note and tracks the maximum', () => {
    const session = scoreFor([[C4, 1], [D4, 2], [E4, 3]], 0)
    expect(session.combo).toBe(3)
    expect(session.maxCombo).toBe(3)
  })

  it('breaks the combo on a too-early press between notes', () => {
    const engine = makeEngine([[C4, 1], [D4, 2]])
    const session = new RhythmSession()
    session.reset(engine)
    session.press(1, C4, false)
    expect(session.combo).toBe(1)
    const early = session.press(1.5, C4, false)
    expect(early.broken).toBe(true)
    expect(session.combo).toBe(0)
    session.press(2, D4, false)
    expect(session.combo).toBe(1)
    expect(session.maxCombo).toBe(1)
    expect(session.fullCombo).toBe(false)
  })

  it('breaks the combo when extra keys are pressed right after a chord completes', () => {
    // The next note is close enough to be inside the early window, but pressing both
    // keys together is still an extra-key mistake ("本来应该按下一个键的时候按了多个键").
    const engine = makeEngine([[C4, 1], [D4, 1.1]])
    const session = new RhythmSession()
    session.reset(engine)
    session.press(1, C4, false)
    const extra = session.press(1.005, D4, false)
    expect(extra.broken).toBe(true)
    expect(extra.judged).toEqual([])
    expect(session.combo).toBe(0)
    expect(session.counts.excellent).toBe(1)
  })

  it('treats a wrong pitch as a combo break without consuming the note', () => {
    const engine = makeEngine([[C4, 1]])
    const session = new RhythmSession()
    session.reset(engine)
    const wrong = session.press(1, D4, false)
    expect(wrong.broken).toBe(true)
    expect(wrong.judged).toEqual([])
    const right = session.press(1, C4, false)
    expect(right.judged[0]?.judgement).toBe('excellent')
  })
})

describe('rhythm chords and assist', () => {
  it('judges every note of a chord and counts each in the combo', () => {
    const engine = makeEngine([[C4, 1], [E4, 1]])
    const session = new RhythmSession()
    session.reset(engine)
    const first = session.press(1, C4, false)
    const second = session.press(1, E4, false)
    expect(first.judged).toHaveLength(1)
    expect(second.judged).toHaveLength(1)
    expect(session.counts.excellent).toBe(2)
    expect(session.combo).toBe(2)
    expect(session.score).toBe(100_000)
    expect(session.rank).toBe('AP')
  })

  it('lets one press clear duplicate same-pitch notes at the same onset', () => {
    const engine = makeEngine([[C4, 1], [C4, 1]])
    const session = new RhythmSession()
    session.reset(engine)
    const outcome = session.press(1, C4, false)
    expect(outcome.judged).toHaveLength(2)
    expect(session.counts.excellent).toBe(2)
    expect(session.combo).toBe(2)
    expect(session.score).toBe(100_000)
  })

  it('maps a nearby key to the score pitch in assist mode', () => {
    const engine = makeEngine([[CS4, 1]])
    const session = new RhythmSession()
    session.reset(engine)
    // D4 is within C#4's assist window and should be judged as C#4.
    const outcome = session.press(1, D4, true)
    expect(outcome.judged).toEqual([{ noteIndex: 0, pitch: CS4, judgement: 'excellent' }])
  })

  it('rejects a key that the assist window does not reach', () => {
    const engine = makeEngine([[CS4, 1]])
    const session = new RhythmSession()
    session.reset(engine)
    const outcome = session.press(1, C4 + 12, true)
    expect(outcome.judged).toEqual([])
    expect(outcome.broken).toBe(true)
  })
})

describe('rhythm ranks and rounding', () => {
  it('uses the relaxed rank thresholds on the 100,000 scale', () => {
    expect(rankFor(100_000, true, true)).toBe('AP')
    expect(rankFor(68_500, true, false)).toBe('FC')
    expect(rankFor(96_000, false, false)).toBe('V')
    expect(rankFor(90_000, false, false)).toBe('S')
    expect(rankFor(89_999, false, false)).toBe('A')
    expect(rankFor(80_000, false, false)).toBe('A')
    expect(rankFor(79_999, false, false)).toBe('B')
    expect(rankFor(70_000, false, false)).toBe('B')
    expect(rankFor(69_999, false, false)).toBe('C')
    expect(rankFor(60_000, false, false)).toBe('C')
    expect(rankFor(59_999, false, false)).toBe('F')
  })

  it('rounds to the nearest tenth first, then to a whole number', () => {
    expect(roundRhythmScore(12_345.64)).toBe(12_346)
    expect(roundRhythmScore(12_345.61)).toBe(12_346)
    expect(roundRhythmScore(100_000.4)).toBe(100_000)
    expect(roundRhythmScore(123_456)).toBe(100_000)
    expect(roundRhythmScore(-5)).toBe(0)
  })

  it('marks skipped notes as missed when starting from a later time', () => {
    const engine = makeEngine([[C4, 1], [D4, 2]])
    const session = new RhythmSession()
    session.reset(engine, 1.5)
    expect(session.counts.miss).toBe(1)
    expect(session.combo).toBe(0)
    session.press(2, D4, false)
    expect(session.counts.excellent).toBe(1)
    expect(session.maxCombo).toBe(1)
    expect(session.fullCombo).toBe(false)
    expect(session.total).toBe(2)
  })
})
