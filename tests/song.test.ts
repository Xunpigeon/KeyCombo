import { describe, expect, it } from 'vitest'
import { buildMidiFile, createDemoSong, parseMidi } from '../src/renderer/src/core/song'
import type { NoteEvent } from '../src/shared/types'

function note(index: number, midi: number, time: number, duration: number, track: number): NoteEvent {
  return { index, midi, time, duration, track, hand: midi < 60 ? 'L' : 'R', velocity: 0.8 }
}

describe('demo song', () => {
  it('builds a two-handed demo that is long enough to practise with', () => {
    const parsed = createDemoSong()
    expect(parsed.song.notes.length).toBeGreaterThan(60)
    expect(parsed.tracks).toHaveLength(2)
    expect(parsed.song.duration).toBeGreaterThan(20)
    expect(parsed.song.barTimes.length).toBeGreaterThan(8)
    expect(parsed.song.beatTimes.length).toBeGreaterThan(30)
    expect(parsed.song.minMidi).toBeLessThan(50)
    expect(parsed.song.maxMidi).toBeGreaterThan(65)
  })

  it('assigns one hand to each track of the demo', () => {
    const parsed = createDemoSong()
    const hands = new Set(parsed.song.notes.map((n) => n.hand))
    expect(hands.has('L')).toBe(true)
    expect(hands.has('R')).toBe(true)
    const leftTrack = parsed.song.notes.find((n) => n.hand === 'L')!.track
    const rightTrack = parsed.song.notes.find((n) => n.hand === 'R')!.track
    expect(leftTrack).not.toBe(rightTrack)
  })

  it('sorts notes by time and indexes them', () => {
    const parsed = createDemoSong()
    parsed.song.notes.forEach((n, i) => {
      expect(n.index).toBe(i)
      if (i > 0) expect(n.time).toBeGreaterThanOrEqual(parsed.song.notes[i - 1].time)
    })
  })
})

describe('parseMidi', () => {
  it('round-trips notes through a written MIDI file', () => {
    const bytes = buildMidiFile('round-trip', [note(0, 60, 1, 0.5, 0), note(1, 48, 1.5, 1, 1)])
    const parsed = parseMidi(bytes, 'round-trip')
    expect(parsed.song.name).toBe('round-trip')
    expect(parsed.song.notes).toHaveLength(2)

    const c4 = parsed.song.notes.find((n) => n.midi === 60)
    expect(c4).toBeDefined()
    expect(c4!.time).toBeCloseTo(1, 2)
    expect(c4!.duration).toBeCloseTo(0.5, 2)

    const low = parsed.song.notes.find((n) => n.midi === 48)
    expect(low).toBeDefined()
    expect(low!.time).toBeCloseTo(1.5, 2)
  })

  it('splits hands by pitch for a two-track file', () => {
    const bytes = buildMidiFile('hands', [note(0, 72, 0.5, 0.5, 0), note(1, 43, 0.5, 0.5, 1)])
    const parsed = parseMidi(bytes, 'hands')
    expect(parsed.song.notes.find((n) => n.midi === 72)!.hand).toBe('R')
    expect(parsed.song.notes.find((n) => n.midi === 43)!.hand).toBe('L')
    expect(parsed.tracks).toHaveLength(2)
  })

  it('accepts an ArrayBuffer as well as a Uint8Array', () => {
    const bytes = buildMidiFile('buffer', [note(0, 60, 0.5, 0.5, 0)])
    const parsed = parseMidi(bytes.buffer.slice(0) as ArrayBuffer, 'buffer')
    expect(parsed.song.notes).toHaveLength(1)
  })

  it('throws on data that is not a MIDI file', () => {
    expect(() => parseMidi(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]), 'junk')).toThrow()
  })
})
