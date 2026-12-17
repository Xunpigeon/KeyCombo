import type { NoteEvent, SongData } from '../types'
import type { GameProfile, PlayablePitch } from './profile'
import { resolvePlayable } from './profile'

/** Why a note sounds different from the page (or not at all). */
export type NoteFlag = 'transposed' | 'folded' | 'approximated' | 'dropped'

export interface AdaptedTrigger {
  label: string
  /** Pitch actually produced in game. */
  midi: number
  /** Column of the base key this pitch is played from. */
  baseMidi: number
  shiftLabels: string[]
}

export interface AdaptedNote {
  index: number
  sourceMidi: number
  sourceTime: number
  midi: number
  time: number
  duration: number
  velocity: number
  track: number
  playable: boolean
  flags: NoteFlag[]
  trigger?: AdaptedTrigger
}

export interface AdaptOptions {
  /** Whole-song transposition in semitones. */
  transpose: number
  /** Fold out-of-range notes by octaves instead of dropping them. */
  octaveFold: boolean
  /** What to do with pitches the instrument cannot produce. */
  unsupported: 'nearest' | 'skip'
  /** Gap used when a monophonic instrument has to arpeggiate a chord. */
  arpeggioMs: number
}

export const DEFAULT_ADAPT_OPTIONS: AdaptOptions = {
  transpose: 0,
  octaveFold: true,
  unsupported: 'nearest',
  arpeggioMs: 90
}

export interface ScorePart {
  label: string
  /** 0..1 */
  value: number
  weight: number
}

export interface AdaptStats {
  totalNotes: number
  playableNotes: number
  droppedNotes: number
  coverage: number
  coverageByDuration: number
  /** Pitches the instrument has no key for (sharps on a diatonic instrument). */
  chromaticGapNotes: number
  approximatedNotes: number
  outOfRangeNotes: number
  foldedNotes: number
  transposedNotes: number
  polyphonyConflicts: number
  transposeUsed: number
  semitoneSpan: { min: number; max: number } | null
  score: number
  scoreParts: ScorePart[]
  warnings: string[]
}

export interface AdaptResult {
  notes: AdaptedNote[]
  stats: AdaptStats
  options: AdaptOptions
}

interface Placement {
  midi: number
  flags: NoteFlag[]
}

function nearestPlayable(playable: Map<number, PlayablePitch>, pitch: number): number | null {
  let best: number | null = null
  let bestDistance = Number.POSITIVE_INFINITY
  for (const candidate of playable.keys()) {
    const distance = Math.abs(candidate - pitch)
    if (distance < bestDistance || (distance === bestDistance && best !== null && candidate < best)) {
      best = candidate
      bestDistance = distance
    }
  }
  return best
}

/**
 * Maps one written pitch onto the instrument. The order is deliberate:
 * keep it as written → fold by octaves when it is outside the range → snap to the
 * nearest key when the instrument has no semitone for it → otherwise it cannot be
 * played and is reported as dropped (never silently).
 */
function placePitch(
  profile: GameProfile,
  playable: Map<number, PlayablePitch>,
  sourceMidi: number,
  options: AdaptOptions
): Placement | null {
  const flags: NoteFlag[] = []
  let pitch = sourceMidi + options.transpose
  if (options.transpose !== 0) flags.push('transposed')

  if (playable.has(pitch)) return { midi: pitch, flags }

  if (options.octaveFold) {
    let folded = pitch
    let moved = false
    while (folded < profile.range.min) {
      folded += 12
      moved = true
    }
    while (folded > profile.range.max) {
      folded -= 12
      moved = true
    }
    if (moved && folded >= profile.range.min && folded <= profile.range.max) {
      pitch = folded
      if (playable.has(pitch)) {
        flags.push('folded')
        return { midi: pitch, flags }
      }
      flags.push('folded')
    }
  }

  if (options.unsupported === 'nearest') {
    const nearest = nearestPlayable(playable, pitch)
    if (nearest !== null) {
      flags.push('approximated')
      return { midi: nearest, flags }
    }
  }

  return null
}

function collectKeys(profile: GameProfile, options: AdaptOptions): Map<number, PlayablePitch> {
  const playable = resolvePlayable(profile)
  // A transposition that leaves the instrument's own range is not useful; the caller
  // searches over transposes, so this map stays in the instrument's native pitches.
  void options
  return playable
}

/**
 * Converts a song into the notes this instrument can actually play, in time order.
 * The result is a normal note list, so the existing playback clock, looping and
 * renderer keep working unchanged.
 */
export function adaptSong(song: SongData, profile: GameProfile, options: AdaptOptions): AdaptResult {
  const playable = collectKeys(profile, options)
  const allowedPitchClasses = new Set([...playable.keys()].map((midi) => ((midi % 12) + 12) % 12))

  const adapted: AdaptedNote[] = []
  let chromaticGapNotes = 0
  let approximatedNotes = 0
  let outOfRangeNotes = 0
  let foldedNotes = 0
  let transposedNotes = 0
  let droppedNotes = 0

  song.notes.forEach((note: NoteEvent, index: number) => {
    const transposed = note.midi + options.transpose
    if (!allowedPitchClasses.has(((transposed % 12) + 12) % 12)) chromaticGapNotes++
    if (transposed < profile.range.min || transposed > profile.range.max) outOfRangeNotes++

    const placement = placePitch(profile, playable, note.midi, options)
    if (!placement) {
      droppedNotes++
      adapted.push({
        index,
        sourceMidi: note.midi,
        sourceTime: note.time,
        midi: transposed,
        time: note.time,
        duration: note.duration,
        velocity: note.velocity,
        track: note.track,
        playable: false,
        flags: ['dropped']
      })
      return
    }

    if (placement.flags.includes('approximated')) approximatedNotes++
    if (placement.flags.includes('folded')) foldedNotes++
    if (placement.flags.includes('transposed')) transposedNotes++

    const pitch = playable.get(placement.midi)
    adapted.push({
      index,
      sourceMidi: note.midi,
      sourceTime: note.time,
      midi: placement.midi,
      time: note.time,
      duration: note.duration,
      velocity: note.velocity,
      track: note.track,
      playable: true,
      flags: placement.flags,
      trigger: pitch
        ? {
            label: pitch.label,
            midi: pitch.midi,
            baseMidi: pitch.baseMidi,
            shiftLabels: pitch.shiftLabels
          }
        : undefined
    })
  })

  const polyphonyConflicts = applyPolyphony(adapted, profile, options)
  // Time order is what every consumer walks (renderer, overlay, preview).
  adapted.sort((a, b) => a.time - b.time || a.midi - b.midi)

  const stats = buildStats({
    song,
    adapted,
    profile,
    options,
    chromaticGapNotes,
    approximatedNotes,
    outOfRangeNotes,
    foldedNotes,
    transposedNotes,
    droppedNotes,
    polyphonyConflicts
  })

  return { notes: adapted, stats, options }
}

/** Serialises chords for monophonic instruments by nudging later notes forward. */
function applyPolyphony(adapted: AdaptedNote[], profile: GameProfile, options: AdaptOptions): number {
  if (profile.maxPolyphony === null) return 0
  const limit = Math.max(1, profile.maxPolyphony)
  const step = Math.max(0.03, options.arpeggioMs / 1000)
  const sorted = [...adapted].filter((note) => note.playable).sort((a, b) => a.time - b.time || a.midi - b.midi)
  const active: number[] = []
  let conflicts = 0

  for (const note of sorted) {
    while (active.length && active[0] <= note.time + 1e-6) active.shift()
    if (active.length >= limit) {
      const nextTime = Math.max(note.time, active[active.length - 1])
      note.time = nextTime
      note.duration = Math.min(note.duration, step * 1.2)
      conflicts++
    }
    active.push(note.time + Math.max(0.02, Math.min(note.duration, step)))
    active.sort((a, b) => a - b)
  }
  return conflicts
}

function buildStats(input: {
  song: SongData
  adapted: AdaptedNote[]
  profile: GameProfile
  options: AdaptOptions
  chromaticGapNotes: number
  approximatedNotes: number
  outOfRangeNotes: number
  foldedNotes: number
  transposedNotes: number
  droppedNotes: number
  polyphonyConflicts: number
}): AdaptStats {
  const { song, adapted, profile, options } = input
  const totalNotes = adapted.length
  const playableNotes = adapted.filter((note) => note.playable).length
  const totalDuration = adapted.reduce((sum, note) => sum + Math.max(0.05, note.duration), 0)
  const playableDuration = adapted
    .filter((note) => note.playable)
    .reduce((sum, note) => sum + Math.max(0.05, note.duration), 0)

  const coverage = totalNotes ? playableNotes / totalNotes : 1
  const coverageByDuration = totalDuration ? playableDuration / totalDuration : 1
  const semitoneScore = totalNotes ? 1 - input.approximatedNotes / totalNotes : 1
  const polyphonyScore = totalNotes ? 1 - input.polyphonyConflicts / totalNotes : 1

  const scoreParts: ScorePart[] = [
    { label: '时长加权可演奏率', value: coverageByDuration, weight: 0.5 },
    { label: '音高准确度', value: semitoneScore, weight: 0.25 },
    { label: '和弦完整度', value: polyphonyScore, weight: 0.25 }
  ]
  const score = Math.round(
    100 * scoreParts.reduce((sum, part) => sum + part.value * part.weight, 0)
  )

  const warnings: string[] = []
  if (input.droppedNotes > 0) {
    warnings.push(
      `${input.droppedNotes} 个音符这个乐器弹不出来，已跳过（可以开「八度折叠」或换「就近自然音」策略再试）`
    )
  }
  if (input.approximatedNotes > 0) {
    warnings.push(`${input.approximatedNotes} 个半音被换成了最近的键位，音高会有偏差`)
  }
  if (input.outOfRangeNotes > 0) {
    warnings.push(`${input.outOfRangeNotes} 个音符超出乐器的音域（${profile.range.min}–${profile.range.max}）`)
  }
  if (input.polyphonyConflicts > 0) {
    warnings.push(
      `${input.polyphonyConflicts} 个同时发声的音符被拆成琶音（这个乐器同一时刻只能发 ${profile.maxPolyphony} 个音）`
    )
  }
  if (options.transpose !== 0) {
    warnings.push(`整首曲子已${options.transpose > 0 ? '升' : '降'} ${Math.abs(options.transpose)} 个半音`)
  }

  const playablePitches = adapted.filter((note) => note.playable).map((note) => note.midi)

  return {
    totalNotes,
    playableNotes,
    droppedNotes: input.droppedNotes,
    coverage,
    coverageByDuration,
    chromaticGapNotes: input.chromaticGapNotes,
    approximatedNotes: input.approximatedNotes,
    outOfRangeNotes: input.outOfRangeNotes,
    foldedNotes: input.foldedNotes,
    transposedNotes: input.transposedNotes,
    polyphonyConflicts: input.polyphonyConflicts,
    transposeUsed: options.transpose,
    semitoneSpan: playablePitches.length
      ? { min: Math.min(...playablePitches), max: Math.max(...playablePitches) }
      : null,
    score,
    scoreParts,
    warnings
  }
}

export interface OptimizeCandidate {
  transpose: number
  octaveFold: boolean
  score: number
  coverage: number
  droppedNotes: number
  approximatedNotes: number
  polyphonyConflicts: number
}

/**
 * Searches whole-song transpositions for the least damaging fit. It scores every
 * candidate with the same published formula the UI shows, and prefers the smallest
 * transposition when scores tie.
 */
export function optimizeFit(
  song: SongData,
  profile: GameProfile,
  base: AdaptOptions,
  range = 12
): { best: AdaptOptions; candidates: OptimizeCandidate[] } {
  const candidates: OptimizeCandidate[] = []
  let best: AdaptOptions = base
  let bestScore = -1
  let bestShift = Number.POSITIVE_INFINITY
  const folds = base.octaveFold ? [true] : [true, false]

  for (let transpose = -range; transpose <= range; transpose++) {
    for (const octaveFold of folds) {
      const options: AdaptOptions = { ...base, transpose, octaveFold }
      const result = adaptSong(song, profile, options)
      candidates.push({
        transpose,
        octaveFold,
        score: result.stats.score,
        coverage: result.stats.coverageByDuration,
        droppedNotes: result.stats.droppedNotes,
        approximatedNotes: result.stats.approximatedNotes,
        polyphonyConflicts: result.stats.polyphonyConflicts
      })
      const better =
        result.stats.score > bestScore ||
        (result.stats.score === bestScore && Math.abs(transpose) < Math.abs(bestShift))
      if (better) {
        bestScore = result.stats.score
        bestShift = transpose
        best = options
      }
    }
  }

  candidates.sort((a, b) => b.score - a.score || Math.abs(a.transpose) - Math.abs(b.transpose))
  return { best, candidates }
}