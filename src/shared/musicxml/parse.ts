import type { Hand, NoteEvent, SongData, TrackInfo } from '../types'
import { child, children, find, numberOf, parseXml, textOf, type XmlElement } from './xml'

export interface MusicXmlParseResult {
  song: SongData
  tracks: TrackInfo[]
  warnings: string[]
}

interface RawNote {
  part: number
  staff: number
  voice: string
  midi: number
  /** Position and length in quarter notes. */
  start: number
  length: number
  velocity: number
  tieStart: boolean
  tieStop: boolean
}

interface TempoEvent {
  q: number
  bpm: number
}

interface MeterEvent {
  q: number
  beats: number
  beatType: number
}

const STEP_SEMITONES: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 }
const DEFAULT_BPM = 120
const DEFAULT_VELOCITY = 0.75

/**
 * Converts a MusicXML score (the format every OMR engine emits) into the app's own
 * song model. Positions are accumulated in quarter notes, which stays correct when
 * `divisions` changes mid-score, and are converted to seconds only at the end.
 */
export function musicXmlToSong(xml: string, name: string): MusicXmlParseResult {
  const warnings: string[] = []
  const root = parseXml(xml)
  const partwise = find(root, 'score-partwise')

  if (!partwise) {
    if (find(root, 'score-timewise')) {
      throw new Error('暂不支持 score-timewise 格式的 MusicXML（请用 Audiveris / MuseScore 另存为 partwise）')
    }
    throw new Error('这不是一个 MusicXML 文件：找不到 <score-partwise>')
  }

  const partNames = new Map<string, string>()
  const partList = child(partwise, 'part-list')
  for (const scorePart of children(partList, 'score-part')) {
    partNames.set(scorePart.attrs.id ?? '', textOf(scorePart, 'part-name', '音轨'))
  }

  const rawNotes: RawNote[] = []
  const tempos: TempoEvent[] = []
  const meters: MeterEvent[] = []
  const stavesPerPart = new Map<number, number>()
  let graceNotes = 0
  let tupletNotes = 0

  const parts = children(partwise, 'part')
  parts.forEach((part, partIndex) => {
    let divisions = 1
    let staves = 1
    let measureStart = 0
    let cursor = 0
    let lastStart = 0
    let lastVoice = ''
    let lastStaff = 1

    for (const measure of children(part, 'measure')) {
      measureStart = cursor
      for (const element of measure.children) {
        switch (element.name) {
          case 'attributes': {
            const nextDivisions = numberOf(element, 'divisions', 0)
            if (nextDivisions > 0) divisions = nextDivisions
            const time = child(element, 'time')
            if (time) {
              const beats = numberOf(time, 'beats', 0)
              const beatType = numberOf(time, 'beat-type', 0)
              if (beats > 0 && beatType > 0) {
                meters.push({ q: cursor, beats, beatType })
              }
            }
            const staffCount = numberOf(element, 'staves', 0)
            if (staffCount > 0) {
              staves = staffCount
              stavesPerPart.set(partIndex, staffCount)
            }
            break
          }
          case 'direction':
          case 'sound': {
            const bpm = readTempo(element)
            if (bpm) tempos.push({ q: cursor, bpm })
            break
          }
          case 'note': {
            const isRest = !!child(element, 'rest')
            const isChord = !!child(element, 'chord')
            const isGrace = !!child(element, 'grace')
            const durationDivisions = numberOf(element, 'duration', 0)
            const length = divisions > 0 ? durationDivisions / divisions : 0
            const voice = textOf(element, 'voice', lastVoice || '1')
            const staff = Math.max(1, numberOf(element, 'staff', lastStaff))
            lastVoice = voice
            lastStaff = staff

            const start = isChord ? lastStart : cursor
            if (child(element, 'time-modification')) tupletNotes++

            if (isGrace) {
              graceNotes++
              break
            }

            if (!isRest) {
              const pitch = child(element, 'pitch')
              const midi = pitch ? pitchToMidi(pitch) : null
              if (midi !== null) {
                const ties = children(element, 'tie')
                rawNotes.push({
                  part: partIndex,
                  staff,
                  voice,
                  midi,
                  start,
                  length,
                  velocity: DEFAULT_VELOCITY,
                  tieStart: ties.some((tie) => tie.attrs.type === 'start'),
                  tieStop: ties.some((tie) => tie.attrs.type === 'stop')
                })
                lastStart = start
              }
            } else {
              lastStart = start
            }

            if (!isChord) cursor += length
            break
          }
          case 'backup': {
            const length = divisions > 0 ? numberOf(element, 'duration', 0) / divisions : 0
            cursor = Math.max(measureStart, cursor - length)
            break
          }
          case 'forward': {
            const length = divisions > 0 ? numberOf(element, 'duration', 0) / divisions : 0
            cursor += length
            break
          }
          default:
            break
        }
      }
    }
  })

  if (!rawNotes.length) {
    throw new Error('MusicXML 里没有找到音符')
  }

  const merged = mergeTies(rawNotes)
  const tempo = buildTempoMap(tempos)
  const totalQuarters = merged.reduce((max, note) => Math.max(max, note.start + note.length), 0)
  const duration = secondsAt(tempo, totalQuarters) + 0.6

  // group notes into tracks: one per (part, staff); a two-staff piano part becomes
  // a right-hand and a left-hand track instead of one mixed track.
  const groups = new Map<string, { part: number; staff: number; notes: RawNote[]; multiStaff: boolean }>()
  for (const note of merged) {
    const multiStaff = (stavesPerPart.get(note.part) ?? 1) > 1
    const key = multiStaff ? `${note.part}:${note.staff}` : `${note.part}`
    const group = groups.get(key)
    if (group) group.notes.push(note)
    else groups.set(key, { part: note.part, staff: note.staff, notes: [note], multiStaff })
  }

  const orderedGroups = [...groups.values()].sort((a, b) => a.part - b.part || a.staff - b.staff)
  const trackInfos: TrackInfo[] = []
  const notes: NoteEvent[] = []

  orderedGroups.forEach((group, trackIndex) => {
    const partName = partNames.get(parts[group.part]?.attrs.id ?? '') || `音轨 ${group.part + 1}`
    const name =
      group.multiStaff && stavesPerPart.get(group.part) === 2
        ? `${partName} · ${group.staff === 1 ? '右手' : '左手'}`
        : partName
    const meanPitch = group.notes.reduce((sum, note) => sum + note.midi, 0) / group.notes.length
    const hand: Hand = group.multiStaff
      ? group.staff === 1
        ? 'R'
        : 'L'
      : meanPitch < 60
        ? 'L'
        : 'R'

    for (const note of group.notes) {
      notes.push({
        index: 0,
        midi: note.midi,
        time: secondsAt(tempo, note.start),
        duration: Math.max(0.02, secondsAt(tempo, note.start + note.length) - secondsAt(tempo, note.start)),
        track: trackIndex,
        hand,
        velocity: note.velocity
      })
    }

    trackInfos.push({
      index: trackIndex,
      name,
      instrument: 'Acoustic Grand Piano',
      noteCount: group.notes.length,
      meanPitch
    })
  })

  notes.sort((a, b) => a.time - b.time || a.midi - b.midi || a.track - b.track)
  notes.forEach((note, index) => {
    note.index = index
  })

  const beatTimes: number[] = []
  for (let q = 0; q <= totalQuarters && beatTimes.length < 40000; q += 1) {
    beatTimes.push(secondsAt(tempo, q))
  }
  const barTimes = buildBarTimes(meters, totalQuarters, tempo)

  if (graceNotes > 0) warnings.push(`${graceNotes} 个倚音（grace note）被忽略`)
  if (tupletNotes > 0) warnings.push(`有 ${tupletNotes} 个连音符（三连音等），时长按 MusicXML 的 duration 计算`)
  if (orderedGroups.length > 1) warnings.push(`识别出 ${orderedGroups.length} 个声部/谱表，已按轨分开`)
  if (tempos.length === 0) warnings.push(`谱面没有速度标记，按 ${DEFAULT_BPM} BPM 处理`)

  const song: SongData = {
    name,
    notes,
    duration,
    trackCount: trackInfos.length,
    minMidi: Math.min(...notes.map((note) => note.midi)),
    maxMidi: Math.max(...notes.map((note) => note.midi)),
    bpm: tempos.length ? tempos[0].bpm : DEFAULT_BPM,
    ppq: 480,
    beatTimes,
    barTimes
  }

  return { song, tracks: trackInfos, warnings }
}

function readTempo(element: XmlElement): number | null {
  const sound = element.name === 'sound' ? element : child(element, 'sound')
  const fromSound = sound?.attrs.tempo ? Number(sound.attrs.tempo) : null
  if (fromSound && Number.isFinite(fromSound) && fromSound > 0) return fromSound

  const metronome = find(element, 'metronome')
  if (metronome) {
    const perMinute = numberOf(metronome, 'per-minute', 0)
    const beatUnit = textOf(metronome, 'beat-unit', 'quarter')
    if (perMinute > 0) {
      const factor = beatUnit === 'half' ? 2 : beatUnit === 'eighth' ? 0.5 : beatUnit === 'whole' ? 4 : 1
      return perMinute * factor
    }
  }
  return null
}

function pitchToMidi(pitch: XmlElement): number | null {
  const step = textOf(pitch, 'step', '').toUpperCase()
  const base = STEP_SEMITONES[step]
  if (base === undefined) return null
  const octave = numberOf(pitch, 'octave', 4)
  const alter = numberOf(pitch, 'alter', 0)
  return (octave + 1) * 12 + base + alter
}

/** Joins tied notes into one longer note so they are not retriggered. */
function mergeTies(notes: RawNote[]): RawNote[] {
  const open = new Map<string, RawNote>()
  const result: RawNote[] = []
  const sorted = [...notes].sort((a, b) => a.start - b.start || a.midi - b.midi)

  for (const note of sorted) {
    const key = `${note.part}:${note.staff}:${note.voice}:${note.midi}`
    if (note.tieStop) {
      const previous = open.get(key)
      if (previous && Math.abs(previous.start + previous.length - note.start) < 1e-6) {
        previous.length += note.length
        if (!note.tieStart) open.delete(key)
        continue
      }
    }
    result.push(note)
    if (note.tieStart) open.set(key, note)
  }
  return result
}

function buildTempoMap(events: TempoEvent[]): TempoEvent[] {
  const sorted = [...events].sort((a, b) => a.q - b.q)
  const map: TempoEvent[] = []
  for (const event of sorted) {
    if (map.length && Math.abs(map[map.length - 1].q - event.q) < 1e-6) continue
    map.push(event)
  }
  if (!map.length || map[0].q > 0) map.unshift({ q: 0, bpm: map.length ? map[0].bpm : DEFAULT_BPM })
  return map
}

function secondsAt(map: TempoEvent[], quarters: number): number {
  let seconds = 0
  for (let i = 0; i < map.length; i++) {
    const start = map[i].q
    const end = i + 1 < map.length ? map[i + 1].q : Number.POSITIVE_INFINITY
    if (quarters <= start) break
    const span = Math.min(quarters, end) - start
    if (span <= 0) continue
    seconds += (span * 60) / map[i].bpm
  }
  return seconds
}

function buildBarTimes(meters: MeterEvent[], totalQuarters: number, tempo: TempoEvent[]): number[] {
  const segments = [...meters].sort((a, b) => a.q - b.q)
  if (!segments.length) segments.push({ q: 0, beats: 4, beatType: 4 })
  const bars: number[] = []
  segments.forEach((segment, index) => {
    const start = segment.q
    const end = index + 1 < segments.length ? segments[index + 1].q : totalQuarters
    const barLength = segment.beats * (4 / segment.beatType)
    if (!(barLength > 0)) return
    for (let q = start; q < end - 1e-6 && bars.length < 40000; q += barLength) {
      bars.push(secondsAt(tempo, q))
    }
  })
  return bars
}