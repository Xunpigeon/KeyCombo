import { describe, expect, it } from 'vitest'
import { analyseRecognition, describeQuality } from '../src/shared/musicxml/quality'
import { createDemoSong } from '../src/renderer/src/core/song'
import type { NoteEvent, SongData } from '../src/shared/types'

function song(notes: Array<[number, number]>): SongData {
  const events: NoteEvent[] = notes.map(([time, midi], index) => ({
    index,
    midi,
    time,
    duration: 0.4,
    track: 0,
    hand: midi < 60 ? 'L' : 'R',
    velocity: 0.75
  }))
  const pitches = notes.map(([, midi]) => midi)
  return {
    name: 'test',
    notes: events,
    duration: notes.length ? notes[notes.length - 1][0] + 1 : 0,
    trackCount: 1,
    minMidi: Math.min(...pitches),
    maxMidi: Math.max(...pitches),
    bpm: 120,
    ppq: 480,
    beatTimes: [],
    barTimes: []
  }
}

describe('recognition quality check', () => {
  it('accepts a smooth melody', () => {
    const report = analyseRecognition(song([[0, 60], [0.5, 62], [1, 64], [1.5, 65], [2, 64], [2.5, 62]]))
    expect(report.jumpOutliers).toHaveLength(0)
    expect(describeQuality(report)).toBeNull()
  })

  it('catches a note that dropped an octave', () => {
    const report = analyseRecognition(song([[0, 72], [0.5, 74], [1, 50], [1.5, 76], [2, 74], [2.5, 76]]))
    expect(report.jumpOutliers).toHaveLength(1)
    expect(report.jumpOutliers[0].midi).toBe(50)
    expect(describeQuality(report)).toContain('八度')
  })

  it('does not flag a legitimate wide leap in a melody', () => {
    // C4 -> C5 is a big leap but the next note comes back, so only the middle note can look odd
    const report = analyseRecognition(song([[0, 60], [0.5, 72], [1, 74], [1.5, 76]]))
    expect(report.jumpOutliers.length).toBeLessThanOrEqual(1)
  })

  it('reports the pitch range of what was recognized', () => {
    const report = analyseRecognition(song([[0, 40], [0.5, 62], [1, 64]]))
    expect(report.minMidi).toBe(40)
    expect(report.maxMidi).toBe(64)
    expect(report.noteCount).toBe(3)
  })

  it('handles a real song without blowing up', () => {
    const demo = createDemoSong()
    const report = analyseRecognition(demo.song)
    expect(report.noteCount).toBeGreaterThan(0)
    expect(Array.isArray(report.jumpOutliers)).toBe(true)
  })

  it('flags a whole cluster of notes far below the rest', () => {
    const notes: Array<[number, number]> = []
    for (let index = 0; index < 20; index++) notes.push([index * 0.25, 72 + (index % 3)])
    for (let index = 0; index < 5; index++) notes.push([index * 0.25, 36])
    const report = analyseRecognition(song(notes))
    expect(report.rangeOutliers.length).toBeGreaterThanOrEqual(4)
  })
})