import type { NoteEvent, SongData, TrackInfo } from '../types'
import { musicXmlToSong, type MusicXmlParseResult } from './parse'

export interface ScorePage {
  name: string
  musicXml: string
}

/**
 * Joins the recognition results of several pages into one song.
 * Track layout follows the first page (a piano score is right/left hand on every
 * page); later pages only extend it when they carry more staves.
 */
export function mergeMusicXmlPages(pages: ScorePage[], name: string, gapSeconds = 1): MusicXmlParseResult {
  if (!pages.length) throw new Error('没有可合并的页面')
  if (pages.length === 1) {
    const single = musicXmlToSong(pages[0].musicXml, name)
    return single
  }

  const parsed = pages.map((page) => musicXmlToSong(page.musicXml, page.name))
  const tracks: TrackInfo[] = []
  const notes: NoteEvent[] = []
  const beatTimes: number[] = []
  const barTimes: number[] = []
  const warnings: string[] = []
  let offset = 0

  parsed.forEach((result, pageIndex) => {
    for (const info of result.tracks) {
      if (!tracks[info.index]) tracks[info.index] = { ...info, noteCount: 0 }
    }
    for (const note of result.song.notes) {
      notes.push({ ...note, time: note.time + offset })
    }
    for (const time of result.song.beatTimes) beatTimes.push(time + offset)
    for (const time of result.song.barTimes) barTimes.push(time + offset)
    if (result.warnings.length) warnings.push(`第 ${pageIndex + 1} 页：${result.warnings.join('；')}`)
    offset += result.song.duration + gapSeconds
  })

  notes.sort((a, b) => a.time - b.time || a.midi - b.midi || a.track - b.track)
  notes.forEach((note, index) => {
    note.index = index
  })

  const kept = tracks.filter(Boolean).map((track, index) => ({
    ...track,
    index,
    noteCount: notes.filter((note) => note.track === track.index).length
  }))

  const lastEnd = notes.reduce((max, note) => Math.max(max, note.time + note.duration), 0)
  const song: SongData = {
    name,
    notes,
    duration: lastEnd + 0.6,
    trackCount: kept.length,
    minMidi: Math.min(...notes.map((note) => note.midi)),
    maxMidi: Math.max(...notes.map((note) => note.midi)),
    bpm: parsed[0].song.bpm,
    ppq: parsed[0].song.ppq,
    beatTimes,
    barTimes
  }

  warnings.unshift(`${pages.length} 页已按顺序拼成一首（页间留 ${gapSeconds} 秒）`)
  return { song, tracks: kept, warnings }
}