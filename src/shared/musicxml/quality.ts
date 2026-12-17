import type { NoteEvent, SongData } from '../types'

export interface QualityReport {
  /** Notes that sit more than an octave away from both of their neighbours. */
  jumpOutliers: NoteEvent[]
  /** Notes further than two octaves from their own track's median pitch. */
  rangeOutliers: NoteEvent[]
  medianMidi: number
  minMidi: number
  maxMidi: number
  noteCount: number
}

const JUMP_SEMITONES = 13
const NEIGHBOUR_WINDOW_SEC = 2
const RANGE_SEMITONES = 24

/**
 * Optical recognition fails in recognisable ways: a misread clef or ledger line turns a
 * note into its octave, so it ends up far away from everything around it. Flagging those
 * tells the player exactly which bars to check instead of "some notes may be wrong".
 */
export function analyseRecognition(song: SongData): QualityReport {
  const byTrack = new Map<number, NoteEvent[]>()
  for (const note of song.notes) {
    const list = byTrack.get(note.track)
    if (list) list.push(note)
    else byTrack.set(note.track, [note])
  }

  const jumpOutliers: NoteEvent[] = []
  const rangeOutliers: NoteEvent[] = []

  for (const notes of byTrack.values()) {
    const sorted = [...notes].sort((a, b) => a.time - b.time)
    const pitches = sorted.map((note) => note.midi).sort((a, b) => a - b)
    const median = pitches[Math.floor(pitches.length / 2)]

    sorted.forEach((note, index) => {
      const previous = sorted[index - 1]
      const next = sorted[index + 1]
      const farFrom = (other: NoteEvent | undefined): boolean =>
        !!other &&
        Math.abs(other.time - note.time) <= NEIGHBOUR_WINDOW_SEC &&
        Math.abs(other.midi - note.midi) >= JUMP_SEMITONES
      const previousFar = previous === undefined || farFrom(previous)
      const nextFar = next === undefined || farFrom(next)
      if (previous && next && previousFar && nextFar) jumpOutliers.push(note)

      if (Math.abs(note.midi - median) >= RANGE_SEMITONES) rangeOutliers.push(note)
    })
  }

  return {
    jumpOutliers: jumpOutliers.sort((a, b) => a.time - b.time),
    rangeOutliers: rangeOutliers.sort((a, b) => a.time - b.time),
    medianMidi: song.notes.length
      ? [...song.notes.map((note) => note.midi)].sort((a, b) => a - b)[Math.floor(song.notes.length / 2)]
      : 0,
    minMidi: song.minMidi,
    maxMidi: song.maxMidi,
    noteCount: song.notes.length
  }
}

/** One short line the UI can show, or null when nothing looks suspicious. */
export function describeQuality(report: QualityReport): string | null {
  const parts: string[] = []
  if (report.jumpOutliers.length) {
    const first = report.jumpOutliers[0]
    parts.push(
      `${report.jumpOutliers.length} 个音比前后音低/高了八度以上（第 1 处在第 ${Math.floor(first.time / 2) + 1} 秒附近），多半是八度误读`
    )
  }
  if (report.rangeOutliers.length > report.noteCount * 0.05) {
    parts.push(`${report.rangeOutliers.length} 个音离整体音区特别远，也值得核对`)
  }
  return parts.length ? parts.join('；') : null
}