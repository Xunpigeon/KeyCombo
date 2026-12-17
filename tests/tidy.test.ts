import { describe, expect, it } from 'vitest'
import { Midi } from '@tonejs/midi'
import { TIDY_TOLERANCE_SEC, planAlignment, tidyMidiBytes } from '../src/renderer/src/core/tidy'

describe('planAlignment', () => {
  it('snaps a late note onto the earliest onset of its group', () => {
    const plan = planAlignment([1.0, 1.012, 2.0], TIDY_TOLERANCE_SEC)
    expect(plan.targets).toEqual([1.0, 1.0, 2.0])
    expect(plan.moved).toBe(1)
    expect(plan.groups).toBe(1)
  })

  it('moves every member of a group, including several late ones', () => {
    const plan = planAlignment([0.5, 0.51, 0.53, 0.9], TIDY_TOLERANCE_SEC)
    expect(plan.targets).toEqual([0.5, 0.5, 0.5, 0.9])
    expect(plan.moved).toBe(2)
    expect(plan.groups).toBe(1)
  })

  it('leaves notes that are already aligned untouched', () => {
    const plan = planAlignment([5, 5, 5], TIDY_TOLERANCE_SEC)
    expect(plan.targets).toEqual([5, 5, 5])
    expect(plan.moved).toBe(0)
    expect(plan.groups).toBe(1)
  })

  /**
   * Grouping is anchored on each group's first note, not on the previous note. Otherwise a
   * fast run of notes 30 ms apart would chain into one giant "chord" and destroy the run.
   */
  it('does not chain across a run of evenly spaced notes', () => {
    const times = [0, 0.03, 0.06, 0.09, 0.12]
    const plan = planAlignment(times, 0.04)
    // 0..0.03 group (anchored 0), 0.06..0.09 group (anchored 0.06), 0.12 alone.
    expect(plan.targets).toEqual([0, 0, 0.06, 0.06, 0.12])
    expect(plan.groups).toBe(2)
  })

  it('treats the tolerance boundary as inclusive', () => {
    const plan = planAlignment([0, 0.04], 0.04)
    expect(plan.targets).toEqual([0, 0])
    expect(plan.moved).toBe(1)
  })

  it('keeps order-independent input deterministic', () => {
    const shuffled = [2.01, 2.0, 1.0]
    const plan = planAlignment(shuffled, TIDY_TOLERANCE_SEC)
    expect(plan.targets).toEqual([2.0, 2.0, 1.0])
  })

  it('does nothing with a non-positive tolerance', () => {
    const plan = planAlignment([1, 1.01], 0)
    expect(plan.targets).toEqual([1, 1.01])
    expect(plan.moved).toBe(0)
    expect(plan.groups).toBe(0)
  })

  it('ignores non-finite times instead of corrupting the result', () => {
    const plan = planAlignment([1, Number.NaN, 1.01], TIDY_TOLERANCE_SEC)
    expect(plan.targets[0]).toBe(1)
    expect(Number.isNaN(plan.targets[1])).toBe(true)
    expect(plan.targets[2]).toBe(1)
  })

  it('handles an empty input', () => {
    expect(planAlignment([], TIDY_TOLERANCE_SEC)).toEqual({ targets: [], moved: 0, groups: 0 })
  })
})

function buildOffsetMidi(): { bytes: Uint8Array; bpm: number } {
  const midi = new Midi()
  midi.header.setTempo(90)
  const left = midi.addTrack()
  left.name = 'Left'
  left.addNote({ midi: 48, time: 1.0, duration: 0.5, velocity: 0.7 })
  left.addNote({ midi: 55, time: 1.001, duration: 0.5, velocity: 0.7 })
  const right = midi.addTrack()
  right.name = 'Right'
  // The human hand landed 12 ms late — exactly the case 整理 is for.
  right.addNote({ midi: 72, time: 1.012, duration: 0.5, velocity: 0.8 })
  right.addNote({ midi: 76, time: 2.0, duration: 0.5, velocity: 0.8 })
  return { bytes: midi.toArray(), bpm: 90 }
}

describe('tidyMidiBytes', () => {
  it('aligns the near-simultaneous notes across tracks', () => {
    const { bytes } = buildOffsetMidi()
    const result = tidyMidiBytes(bytes)

    expect(result.moved).toBeGreaterThan(0)
    const onTime = new Midi(result.data)
      .tracks.flatMap((track) => track.notes)
      .filter((note) => note.time < 1.5)
      .map((note) => note.time)

    // Three notes of the opening chord now share one onset.
    expect(onTime).toHaveLength(3)
    expect(new Set(onTime).size).toBe(1)
  })

  it('leaves the notes that were already on their own beat alone', () => {
    const { bytes } = buildOffsetMidi()
    const result = tidyMidiBytes(bytes)
    const late = new Midi(result.data)
      .tracks.flatMap((track) => track.notes)
      .find((note) => note.midi === 76)
    expect(late?.time).toBeCloseTo(2.0, 3)
  })

  it('keeps tempo, track names and durations intact', () => {
    const { bytes, bpm } = buildOffsetMidi()
    const result = tidyMidiBytes(bytes)
    const after = new Midi(result.data)

    expect(after.header.tempos[0].bpm).toBeCloseTo(bpm, 1)
    expect(after.tracks.map((track) => track.name)).toEqual(['Left', 'Right'])
    const duration = after.tracks.flatMap((track) => track.notes).find((note) => note.midi === 72)?.duration
    expect(duration).toBeCloseTo(0.5, 3)
  })

  /**
   * Track names are decoded as latin-1 by the MIDI reader, so a name that came from a real
   * file is always representable in one byte per character and survives a rewrite untouched.
   * This guards the bytes, which is what actually matters: a Chinese-named file keeps its
   * original name bytes (and therefore its original on-disk encoding) after 整理.
   */
  it('preserves the raw name bytes of a file whose name is not ASCII', () => {
    const nameBytes = Buffer.from('左手', 'utf8')
    const asRead = nameBytes.toString('latin1')
    const midi = new Midi()
    midi.header.setTempo(90)
    const track = midi.addTrack()
    track.name = asRead
    track.addNote({ midi: 48, time: 1.0, duration: 0.5, velocity: 0.7 })
    track.addNote({ midi: 55, time: 1.012, duration: 0.5, velocity: 0.7 })

    const result = tidyMidiBytes(midi.toArray())
    const out = Buffer.from(result.data)

    expect(out.includes(nameBytes)).toBe(true)
    expect(new Midi(result.data).tracks[0].name).toBe(asRead)
  })

  it('returns the original bytes untouched when nothing needs aligning', () => {
    const midi = new Midi()
    midi.header.setTempo(120)
    const track = midi.addTrack()
    track.addNote({ midi: 60, time: 1, duration: 0.5, velocity: 0.8 })
    track.addNote({ midi: 64, time: 1.5, duration: 0.5, velocity: 0.8 })
    const bytes = midi.toArray()

    const result = tidyMidiBytes(bytes)
    expect(result.moved).toBe(0)
    expect(result.groups).toBe(0)
    expect(result.data).toBe(bytes)
  })
})
