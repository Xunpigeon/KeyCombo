import { describe, expect, it } from 'vitest'
import { adaptSong, optimizeFit, DEFAULT_ADAPT_OPTIONS } from '../src/shared/game/adapt'
import { DELTA_PROFILE, FFXIV_PROFILE, GENSHIN_PROFILE, SKY_PROFILE } from '../src/shared/game/profiles'
import type { NoteEvent, SongData } from '../src/shared/types'

function makeSong(entries: Array<[number, number, number?]>): SongData {
  const notes: NoteEvent[] = entries.map(([midi, time, duration], index) => ({
    index,
    midi,
    time,
    duration: duration ?? 0.5,
    track: 0,
    hand: 'R',
    velocity: 0.8
  }))
  notes.sort((a, b) => a.time - b.time || a.midi - b.midi)
  notes.forEach((note, index) => {
    note.index = index
  })
  const duration = Math.max(...notes.map((note) => note.time + note.duration), 0) + 0.5
  return {
    name: 'test',
    notes,
    duration,
    trackCount: 1,
    minMidi: Math.min(...notes.map((note) => note.midi)),
    maxMidi: Math.max(...notes.map((note) => note.midi)),
    bpm: 120,
    ppq: 480,
    beatTimes: [],
    barTimes: []
  }
}

const C_MAJOR = makeSong([
  [60, 0.5],
  [62, 1],
  [64, 1.5],
  [65, 2],
  [67, 2.5],
  [69, 3],
  [71, 3.5]
])

describe('adaptation onto a diatonic instrument', () => {
  it('plays a C major melody on the lyre with no losses', () => {
    const result = adaptSong(C_MAJOR, GENSHIN_PROFILE, DEFAULT_ADAPT_OPTIONS)
    expect(result.stats.playableNotes).toBe(7)
    expect(result.stats.droppedNotes).toBe(0)
    expect(result.stats.approximatedNotes).toBe(0)
    expect(result.stats.coverage).toBe(1)
    expect(result.stats.score).toBe(100)
    expect(result.notes.every((note) => note.flags.length === 0)).toBe(true)
    expect(result.notes[0].trigger?.label).toBe('A')
  })

  it('snaps a sharp to the nearest key and says so', () => {
    const song = makeSong([
      [61, 0.5],
      [66, 1]
    ])
    const result = adaptSong(song, GENSHIN_PROFILE, DEFAULT_ADAPT_OPTIONS)
    expect(result.stats.approximatedNotes).toBe(2)
    expect(result.stats.chromaticGapNotes).toBe(2)
    // equal distance either way -> the lower neighbour wins
    expect(result.notes[0].midi).toBe(60)
    expect(result.notes[1].midi).toBe(65)
    expect(result.notes[0].flags).toContain('approximated')
    expect(result.stats.warnings.some((warning) => warning.includes('半音'))).toBe(true)
  })

  it('drops unsupported notes when the strategy says skip, never silently', () => {
    const song = makeSong([[61, 0.5]])
    const result = adaptSong(song, GENSHIN_PROFILE, { ...DEFAULT_ADAPT_OPTIONS, unsupported: 'skip' })
    expect(result.notes[0].playable).toBe(false)
    expect(result.notes[0].flags).toContain('dropped')
    expect(result.stats.droppedNotes).toBe(1)
    expect(result.stats.warnings.some((warning) => warning.includes('跳过'))).toBe(true)
  })

  it('folds out-of-range notes by octaves', () => {
    const song = makeSong([
      [36, 0.5],
      [96, 1]
    ])
    const result = adaptSong(song, GENSHIN_PROFILE, DEFAULT_ADAPT_OPTIONS)
    expect(result.notes[0].midi).toBe(48)
    expect(result.notes[1].midi).toBe(72) // C7 folds down two octaves onto C5
    expect(result.notes[0].flags).toContain('folded')
    expect(result.stats.outOfRangeNotes).toBe(2)
    expect(result.stats.foldedNotes).toBe(2)
  })

  it('reports a dropped note when folding is off and snapping is off', () => {
    const song = makeSong([[36, 0.5]])
    const result = adaptSong(song, GENSHIN_PROFILE, {
      ...DEFAULT_ADAPT_OPTIONS,
      octaveFold: false,
      unsupported: 'skip'
    })
    expect(result.notes[0].playable).toBe(false)
    expect(result.stats.droppedNotes).toBe(1)
  })

  it('applies a whole-song transposition', () => {
    const result = adaptSong(C_MAJOR, GENSHIN_PROFILE, { ...DEFAULT_ADAPT_OPTIONS, transpose: 5 })
    expect(result.notes[0].midi).toBe(65)
    expect(result.stats.transposedNotes).toBe(7)
    expect(result.stats.playableNotes).toBe(7)
    expect(result.stats.warnings.some((warning) => warning.includes('升 5'))).toBe(true)
  })
})

describe('adaptation onto a monophonic instrument', () => {
  it('arpeggiates chords for the FF14 bard', () => {
    const song = makeSong([
      [60, 1, 0.4],
      [64, 1, 0.4],
      [67, 1, 0.4]
    ])
    const result = adaptSong(song, FFXIV_PROFILE, DEFAULT_ADAPT_OPTIONS)
    expect(result.stats.polyphonyConflicts).toBe(2)
    const times = result.notes.map((note) => note.time).sort((a, b) => a - b)
    expect(times[0]).toBeCloseTo(1, 5)
    expect(times[1]).toBeGreaterThan(1)
    expect(times[2]).toBeGreaterThan(times[1])
    expect(result.stats.warnings.some((warning) => warning.includes('琶音'))).toBe(true)
  })

  it('leaves single notes untouched and keeps every semitone', () => {
    const song = makeSong([
      [60, 0.5],
      [61, 1],
      [62, 1.5]
    ])
    const result = adaptSong(song, FFXIV_PROFILE, DEFAULT_ADAPT_OPTIONS)
    expect(result.stats.approximatedNotes).toBe(0)
    expect(result.stats.polyphonyConflicts).toBe(0)
    expect(result.stats.score).toBe(100)
    expect(result.notes[1].trigger?.label).toBe('S')
  })

  it('uses the octave modifiers for out-of-range notes instead of dropping them', () => {
    const song = makeSong([[84, 0.5]])
    const result = adaptSong(song, FFXIV_PROFILE, DEFAULT_ADAPT_OPTIONS)
    // B5 is the top of the bard's range, C6 has to fold down to C5
    expect(result.notes[0].midi).toBe(72)
    expect(result.notes[0].trigger?.label).toBe('Shift+Z')
  })
})

describe('adaptation onto the sky instrument', () => {
  it('covers C4-C6 and folds anything below', () => {
    const song = makeSong([
      [48, 0.5],
      [72, 1]
    ])
    const result = adaptSong(song, SKY_PROFILE, DEFAULT_ADAPT_OPTIONS)
    expect(result.notes[0].midi).toBe(60)
    expect(result.notes[0].flags).toContain('folded')
    expect(result.notes[1].trigger?.label).toBe('K')
  })
})

describe('delta force harmonica maths', () => {
  it('expresses semitones and octaves as modifier combos', () => {
    const song = makeSong([
      [61, 0.5],
      [72, 1],
      [84, 1.5]
    ])
    const result = adaptSong(song, DELTA_PROFILE, DEFAULT_ADAPT_OPTIONS)
    const labels = result.notes.map((note) => note.trigger?.label)
    expect(labels[0]).toContain('中键')
    expect(labels[1]).toBe(',')
    expect(labels[2]).toContain('右键')
    expect(result.stats.playableNotes).toBe(3)
  })
})

describe('score transparency', () => {
  it('exposes the weighted parts that add up to the score', () => {
    const result = adaptSong(makeSong([[61, 0.5], [62, 1]]), GENSHIN_PROFILE, DEFAULT_ADAPT_OPTIONS)
    const { scoreParts, score } = result.stats
    expect(scoreParts.reduce((sum, part) => sum + part.weight, 0)).toBeCloseTo(1, 6)
    const expected = Math.round(scoreParts.reduce((sum, part) => sum + part.value * part.weight, 0) * 100)
    expect(score).toBe(expected)
    expect(score).toBeLessThan(100)
  })
})

describe('automatic fit search', () => {
  it('finds the transposition that makes a D major melody fit a C instrument', () => {
    const dMajor = makeSong([
      [62, 0.5],
      [64, 1],
      [66, 1.5],
      [67, 2],
      [69, 2.5],
      [71, 3],
      [61, 3.5]
    ])
    const { best, candidates } = optimizeFit(dMajor, GENSHIN_PROFILE, DEFAULT_ADAPT_OPTIONS)
    expect(best.transpose).toBe(-2)
    expect(candidates[0].score).toBe(100)
    expect(candidates[0].approximatedNotes).toBe(0)
    // the untransposed run must be visibly worse, which is what the UI compares
    const original = candidates.find((candidate) => candidate.transpose === 0)!
    expect(original.score).toBeLessThan(100)
    expect(original.approximatedNotes).toBeGreaterThan(0)
  })

  it('does not chase transpositions for an instrument that already fits', () => {
    const { best } = optimizeFit(C_MAJOR, GENSHIN_PROFILE, DEFAULT_ADAPT_OPTIONS)
    expect(Math.abs(best.transpose)).toBeLessThanOrEqual(1)
  })
})