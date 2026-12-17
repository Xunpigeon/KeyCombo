import { Midi } from '@tonejs/midi'
import type { Hand, NoteEvent, SongData, TrackInfo } from '../../../shared/types'

export interface ParsedSong {
  song: SongData
  tracks: TrackInfo[]
}

const HAND_SPLIT_MIDI = 60

/**
 * Converts a Standard MIDI File into a flat, time-sorted note list.
 * Times are seconds (tone.js applies the file's tempo map for us), so every
 * downstream consumer works in wall-clock seconds and never touches ticks.
 */
export function parseMidi(input: ArrayBuffer | Uint8Array, name: string): ParsedSong {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input)
  const midi = new Midi(bytes)

  const tracks: TrackInfo[] = []
  const perTrackNotes: Array<Array<{ midi: number; time: number; duration: number; velocity: number }>> = []

  midi.tracks.forEach((track) => {
    const notes = track.notes.map((n) => ({
      midi: n.midi,
      time: n.time,
      duration: Math.max(n.duration, 0.02),
      velocity: n.velocity
    }))
    perTrackNotes.push(notes)
    const meanPitch = notes.length ? notes.reduce((sum, n) => sum + n.midi, 0) / notes.length : 60
    tracks.push({
      index: tracks.length,
      name: track.name?.trim() || `音轨 ${tracks.length + 1}`,
      instrument: track.instrument?.name || `Program ${track.instrument?.number ?? 0}`,
      noteCount: notes.length,
      meanPitch
    })
  })

  const playingTracks = tracks.filter((t) => t.noteCount > 0).map((t) => t.index)
  const trackHand = new Map<number, Hand>()
  if (playingTracks.length >= 2) {
    for (const index of playingTracks) {
      trackHand.set(index, tracks[index].meanPitch < HAND_SPLIT_MIDI ? 'L' : 'R')
    }
  }

  const notes: NoteEvent[] = []
  perTrackNotes.forEach((trackNotes, trackIndex) => {
    const fixedHand = trackHand.get(trackIndex)
    for (const n of trackNotes) {
      notes.push({
        index: 0,
        midi: n.midi,
        time: n.time,
        duration: n.duration,
        track: trackIndex,
        hand: fixedHand ?? (n.midi < HAND_SPLIT_MIDI ? 'L' : 'R'),
        velocity: n.velocity
      })
    }
  })

  notes.sort((a, b) => a.time - b.time || a.midi - b.midi || a.track - b.track)
  notes.forEach((n, i) => {
    n.index = i
  })

  const ppq = midi.header.ppq || 480
  const header = midi.header
  let lastSeconds = 0
  let minMidi = 127
  let maxMidi = 0
  for (const note of notes) {
    lastSeconds = Math.max(lastSeconds, note.time + note.duration)
    if (note.midi < minMidi) minMidi = note.midi
    if (note.midi > maxMidi) maxMidi = note.midi
  }
  const duration = Math.max(lastSeconds, midi.duration || 0) + 0.6
  const totalTicks = Math.max(1, Math.round(header.secondsToTicks(duration)))

  const beatTimes: number[] = []
  for (let tick = 0; tick <= totalTicks && beatTimes.length < 40000; tick += ppq) {
    beatTimes.push(header.ticksToSeconds(tick))
  }

  const barTimes: number[] = []
  const signatures = header.timeSignatures.length
    ? header.timeSignatures
    : [{ ticks: 0, timeSignature: [4, 4] as [number, number], measures: 0 }]
  signatures.forEach((sig, i) => {
    const start = sig.ticks
    const end = i + 1 < signatures.length ? signatures[i + 1].ticks : totalTicks
    const [numerator, denominator] = sig.timeSignature
    const barTicks = numerator * ppq * (4 / denominator)
    if (!(barTicks > 0)) return
    for (let tick = start; tick < end - 1e-6 && barTimes.length < 40000; tick += barTicks) {
      barTimes.push(header.ticksToSeconds(tick))
    }
  })

  const bpm = header.tempos.length ? header.tempos[0].bpm : 120

  const song: SongData = {
    name,
    notes,
    duration,
    trackCount: tracks.length,
    minMidi: notes.length ? minMidi : 60,
    maxMidi: notes.length ? maxMidi : 60,
    bpm,
    ppq,
    beatTimes,
    barTimes
  }

  return { song, tracks }
}

interface DemoNote {
  midi: number
  beat: number
  beats: number
}

const C4 = 60
const D4 = 62
const E4 = 64
const F4 = 65
const G4 = 67
const A4 = 69

// 小星星 (public domain) — 12 bars of 4/4, plus a matching left hand.
const MELODY: Array<[number, number]> = [
  [C4, 1], [C4, 1], [G4, 1], [G4, 1], [A4, 1], [A4, 1], [G4, 2],
  [F4, 1], [F4, 1], [E4, 1], [E4, 1], [D4, 1], [D4, 1], [C4, 2],
  [G4, 1], [G4, 1], [F4, 1], [F4, 1], [E4, 1], [E4, 1], [D4, 2],
  [G4, 1], [G4, 1], [F4, 1], [F4, 1], [E4, 1], [E4, 1], [D4, 2],
  [C4, 1], [C4, 1], [G4, 1], [G4, 1], [A4, 1], [A4, 1], [G4, 2],
  [F4, 1], [F4, 1], [E4, 1], [E4, 1], [D4, 1], [D4, 1], [C4, 2]
]

const BASS_ROOTS = [48, 48, 53, 48, 43, 48, 43, 48, 48, 48, 53, 48]

function buildDemoMidiBytes(): Uint8Array {
  const midi = new Midi()
  midi.header.setTempo(100)
  midi.header.timeSignatures = []
  midi.header.timeSignatures.push({ ticks: 0, timeSignature: [4, 4], measures: 0 })

  const secondsPerBeat = 60 / 100
  const leadIn = 2

  const right = midi.addTrack()
  right.name = '右手'
  right.instrument.number = 0
  let beat = 0
  for (const [pitch, beats] of MELODY) {
    right.addNote({
      midi: pitch,
      time: leadIn + beat * secondsPerBeat,
      duration: beats * secondsPerBeat * 0.92,
      velocity: 0.8
    })
    beat += beats
  }

  const left = midi.addTrack()
  left.name = '左手'
  left.instrument.number = 0
  BASS_ROOTS.forEach((root, bar) => {
    const barStart = leadIn + bar * 4 * secondsPerBeat
    left.addNote({ midi: root, time: barStart, duration: secondsPerBeat * 1.9, velocity: 0.65 })
    left.addNote({ midi: root + 7, time: barStart + 2 * secondsPerBeat, duration: secondsPerBeat * 1.9, velocity: 0.6 })
  })

  return midi.toArray()
}

export function createDemoSong(): ParsedSong {
  return parseMidi(buildDemoMidiBytes(), '示例曲目 · 小星星（含左手伴奏）')
}

export function buildMidiFile(name: string, notes: NoteEvent[]): Uint8Array {
  const midi = new Midi()
  midi.header.setTempo(120)
  const byTrack = new Map<number, NoteEvent[]>()
  for (const note of notes) {
    const list = byTrack.get(note.track) ?? []
    list.push(note)
    byTrack.set(note.track, list)
  }
  for (const [, trackNotes] of [...byTrack.entries()].sort((a, b) => a[0] - b[0])) {
    const track = midi.addTrack()
    for (const note of trackNotes) {
      track.addNote({ midi: note.midi, time: note.time, duration: note.duration, velocity: note.velocity || 0.8 })
    }
  }
  return midi.toArray()
}
