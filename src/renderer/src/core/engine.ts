import type { Hand, NoteEvent, SongData } from '../../../shared/types'

export type HandFilter = 'both' | 'L' | 'R'
export type OutOfRangeMode = 'hide' | 'ghost' | 'fold'

export interface EngineConfig {
  waitMode: boolean
  earlyWindowSec: number
  chordMode: 'all' | 'any'
  /** When true, a key that is still down counts for notes that arrive under it. */
  holdAdvances: boolean
  speed: number
  countInSec: number
  loopEnabled: boolean
  loopStart: number
  loopEnd: number
  handFilter: HandFilter
  outOfRange: OutOfRangeMode
  firstMidi: number
  keyCount: number
  trackVisible: boolean[]
  trackHandOverride: Array<'L' | 'R' | null>
}

export const DEFAULT_ENGINE_CONFIG: EngineConfig = {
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
  trackVisible: [],
  trackHandOverride: []
}

export interface NoteGroup {
  time: number
  notes: number[]
}

const GROUP_EPSILON = 0.004

/**
 * Free assist (辅助演奏 + 非等待模式) needs a late window because the clock never freezes:
 * a press shortly after the chord's time still counts, just like the existing early window.
 */
export const FREE_ASSIST_LATE_WINDOW_SEC = 0.3

export const HAND_L: 0 = 0
export const HAND_R: 1 = 1
export const HAND_UNKNOWN: 2 = 2

/**
 * Playback clock + practice logic.
 *
 * Two modes share one clock:
 *  - normal playback: the clock simply advances by dt * speed, with optional A/B looping
 *  - wait mode: the clock is clamped so it never passes the onset of a group of notes
 *    the player has not played yet, which is what makes notes freeze on the judgment
 *    line until the matching key is pressed.
 *
 * Only "playable" notes (visible track, matching hand filter, inside the keyboard range
 * or foldable into it) can block playback — otherwise a single out-of-range note would
 * deadlock the session.
 */
export class Engine {
  song: SongData | null = null
  notes: NoteEvent[] = []
  groups: NoteGroup[] = []
  config: EngineConfig = { ...DEFAULT_ENGINE_CONFIG }

  /** Effective (possibly octave-folded) MIDI pitch used for drawing and matching. */
  effMidi: Int16Array = new Int16Array(0)
  /** 0 = left, 1 = right, 2 = unknown. */
  handOf: Uint8Array = new Uint8Array(0)
  playable: Uint8Array = new Uint8Array(0)

  time = 0
  playing = false
  countInRemaining = 0
  gateIndex = 0
  lastWrongNote: { midi: number; at: number } | null = null

  private satisfied: Uint8Array = new Uint8Array(0)
  private byPitch = new Map<number, number[]>()
  private held = new Map<number, number>()
  private maxDuration = 0

  get duration(): number {
    return this.song?.duration ?? 0
  }

  get heldPitches(): Iterable<number> {
    return this.held.keys()
  }

  isHeld(midi: number): boolean {
    return this.held.has(midi)
  }

  isSatisfied(index: number): boolean {
    return this.satisfied[index] === 1
  }

  visibleFrom(windowSec: number): number {
    const first = this.time - Math.max(this.maxDuration, windowSec)
    return Math.max(0, lowerBound(this.notes, first))
  }

  setSong(song: SongData | null): void {
    this.song = song
    this.notes = song?.notes ?? []
    this.maxDuration = this.notes.reduce((max, n) => Math.max(max, n.duration), 0)
    this.satisfied = new Uint8Array(this.notes.length)
    this.time = 0
    this.playing = false
    this.countInRemaining = 0
    this.held.clear()
    this.buildDerived()
  }

  setConfig(patch: Partial<EngineConfig>): void {
    const previous = this.config
    const next = { ...previous, ...patch }
    this.config = next
    const waitTurnedOn = next.waitMode && !previous.waitMode
    const rangeChanged =
      next.firstMidi !== previous.firstMidi ||
      next.keyCount !== previous.keyCount ||
      next.outOfRange !== previous.outOfRange ||
      next.handFilter !== previous.handFilter ||
      !sameArray(next.trackVisible, previous.trackVisible) ||
      !sameArray(next.trackHandOverride, previous.trackHandOverride)

    if (rangeChanged) {
      const keepTime = this.time
      this.buildDerived()
      this.resync(keepTime)
    } else if (waitTurnedOn) {
      this.resync(this.time)
    }
    if (next.loopEnabled && next.loopEnd > next.loopStart && this.time >= next.loopEnd) {
      this.seek(next.loopStart)
    }
  }

  private buildDerived(): void {
    const cfg = this.config
    const count = this.notes.length
    this.effMidi = new Int16Array(count)
    this.handOf = new Uint8Array(count)
    this.playable = new Uint8Array(count)
    this.byPitch = new Map()
    const groups: NoteGroup[] = []

    const last = cfg.firstMidi + cfg.keyCount - 1

    for (let i = 0; i < count; i++) {
      const note = this.notes[i]
      const override = cfg.trackHandOverride[note.track] ?? null
      const hand = override ?? note.hand
      this.handOf[i] = hand === 'L' ? HAND_L : hand === 'R' ? HAND_R : HAND_UNKNOWN

      let effective = note.midi
      if (effective < cfg.firstMidi || effective > last) {
        if (cfg.outOfRange === 'fold') {
          while (effective < cfg.firstMidi) effective += 12
          while (effective > last) effective -= 12
          if (effective < cfg.firstMidi || effective > last) effective = note.midi
        }
      }
      this.effMidi[i] = effective

      const inRange = effective >= cfg.firstMidi && effective <= last
      const trackOn = cfg.trackVisible[note.track] !== false
      const handOn =
        cfg.handFilter === 'both' || (cfg.handFilter === 'L' ? hand === 'L' : hand === 'R')
      this.playable[i] = inRange && trackOn && handOn ? 1 : 0

      if (this.playable[i]) {
        const list = this.byPitch.get(effective)
        if (list) list.push(i)
        else this.byPitch.set(effective, [i])

        const current = groups[groups.length - 1]
        if (current && Math.abs(current.time - note.time) <= GROUP_EPSILON) {
          current.notes.push(i)
        } else {
          groups.push({ time: note.time, notes: [i] })
        }
      }
    }

    this.groups = groups
  }

  groupSatisfied(groupIndex: number): boolean {
    const group = this.groups[groupIndex]
    if (!group || group.notes.length === 0) return true
    if (this.config.chordMode === 'any') {
      return group.notes.some((i) => this.satisfied[i] === 1)
    }
    return group.notes.every((i) => this.satisfied[i] === 1)
  }

  /** Marks every group before `t` as already played and clears the ones after it. */
  resync(t: number): void {
    const wasPlaying = this.playing
    this.time = Math.max(0, Math.min(t, this.duration))
    this.countInRemaining = 0
    for (let g = 0; g < this.groups.length; g++) {
      const group = this.groups[g]
      const played = group.time < this.time - 1e-6
      for (const noteIndex of group.notes) this.satisfied[noteIndex] = played ? 1 : 0
    }
    this.gateIndex = 0
    this.recomputeGate()
    this.playing = wasPlaying
  }

  seek(t: number): void {
    this.resync(t)
  }

  play(): void {
    if (!this.song) return
    if (this.time >= this.duration - 1e-3) this.resync(0)
    this.countInRemaining = this.config.countInSec
    this.playing = true
  }

  pause(): void {
    this.playing = false
    this.countInRemaining = 0
  }

  toggle(): void {
    if (this.playing) this.pause()
    else this.play()
  }

  restart(): void {
    const wasPlaying = this.playing
    this.resync(this.config.loopEnabled && this.config.loopEnd > this.config.loopStart ? this.config.loopStart : 0)
    this.playing = wasPlaying
    if (wasPlaying) this.countInRemaining = this.config.countInSec
  }

  private recomputeGate(): void {
    const cfg = this.config
    let index = this.gateIndex
    if (cfg.waitMode && cfg.holdAdvances) {
      const current = this.groups[index]
      if (current) {
        for (const noteIndex of current.notes) {
          if (this.satisfied[noteIndex] !== 1 && this.held.has(this.effMidi[noteIndex])) {
            this.satisfied[noteIndex] = 1
          }
        }
      }
    }
    while (index < this.groups.length && this.groupSatisfied(index)) index++
    this.gateIndex = index
  }

  /** Indices of the notes the player must press right now (the frozen chord). */
  get gateNotes(): number[] {
    const group = this.groups[this.gateIndex]
    if (!group || !this.config.waitMode) return []
    return group.notes.filter((i) => this.satisfied[i] !== 1)
  }

  get gateTime(): number | null {
    const group = this.groups[this.gateIndex]
    return group ? group.time : null
  }

  /** True while the clock is being held back by an unplayed chord. */
  get atGate(): boolean {
    if (!this.config.waitMode) return false
    const group = this.groups[this.gateIndex]
    if (!group) return false
    return this.time >= group.time - 1e-6
  }

  /**
   * 辅助演奏的自由模式（等待模式关闭）：按当前时钟找出「此刻该弹」的那一组。
   *
   * 等待模式下 gateNotes 是唯一目标，因为时钟停在那一组上；自由模式下时钟一直在走，
   * 所以目标只能按时间窗口来取——最早一组还没过期（组时间 + 迟到窗口）的；如果连
   * 提前窗口都还没到，就返回 null（按早了，不算）。不做任何推进，也不冻结时钟。
   */
  freeAssistGroup(
    time = this.time,
    early = this.config.earlyWindowSec,
    late = FREE_ASSIST_LATE_WINDOW_SEC
  ): NoteGroup | null {
    for (const group of this.groups) {
      if (group.time + late < time) continue
      if (group.time - time > early) return null
      return group
    }
    return null
  }

  skipGate(): void {
    const group = this.groups[this.gateIndex]
    if (!group) return
    for (const noteIndex of group.notes) this.satisfied[noteIndex] = 1
    this.recomputeGate()
  }

  press(midi: number): void {
    this.held.set(midi, this.time)
    const candidates = this.byPitch.get(midi)
    if (!candidates) {
      this.lastWrongNote = { midi, at: performance.now() }
      return
    }
    const limit = this.time + this.config.earlyWindowSec + 1e-6

    // One key-down clears exactly one onset. Take the earliest unsatisfied note of this
    // pitch that the early window already covers, then everything that starts *with* it —
    // a chord that repeats the same pitch (two hands on one key, or a duplicated note in
    // the MIDI) must still go through on a single press, or wait mode would deadlock.
    // Notes in later onsets are deliberately left alone: holding the key must not carry
    // the player through a run of stacked notes, each one needs its own key-down.
    let onset = -1
    for (const index of candidates) {
      if (this.satisfied[index] === 1) continue
      if (this.notes[index].time > limit) break
      onset = this.notes[index].time
      break
    }
    if (onset < 0) {
      this.lastWrongNote = { midi, at: performance.now() }
      return
    }

    for (const index of candidates) {
      if (this.satisfied[index] === 1) continue
      if (Math.abs(this.notes[index].time - onset) > GROUP_EPSILON) break
      this.satisfied[index] = 1
    }
    this.recomputeGate()
  }

  release(midi: number): void {
    this.held.delete(midi)
  }

  releaseAll(): void {
    this.held.clear()
  }

  advance(dt: number): void {
    if (!this.playing || !this.song) return

    if (this.countInRemaining > 0) {
      const used = Math.min(dt, this.countInRemaining)
      this.countInRemaining -= used
      dt -= used
      if (dt <= 1e-6) return
    }

    const cfg = this.config
    const loopActive = cfg.loopEnabled && cfg.loopEnd > cfg.loopStart
    let budget = dt * cfg.speed
    let guard = 0

    while (budget > 1e-6 && guard++ < 64) {
      if (cfg.waitMode) this.recomputeGate()

      let limit = Number.POSITIVE_INFINITY
      if (loopActive) limit = Math.min(limit, cfg.loopEnd)
      if (cfg.waitMode) {
        const group = this.groups[this.gateIndex]
        if (group) limit = Math.min(limit, group.time)
      }

      if (limit === Number.POSITIVE_INFINITY) {
        this.time += budget
        budget = 0
        break
      }

      if (this.time + budget < limit - 1e-9) {
        this.time += budget
        budget = 0
        break
      }

      const step = limit - this.time
      if (step > 1e-9) {
        this.time = limit
        budget -= step
      }
      if (loopActive && Math.abs(limit - cfg.loopEnd) < 1e-9) {
        this.time = cfg.loopStart
        this.resync(cfg.loopStart)
        continue
      }
      // Frozen on the judgment line waiting for the right key.
      this.time = Math.max(this.time, limit)
      break
    }

    if (this.time >= this.duration) {
      if (loopActive) {
        this.time = cfg.loopStart
        this.resync(cfg.loopStart)
      } else {
        this.time = this.duration
        this.playing = false
      }
    }
  }
}

function sameArray<T>(a: readonly T[], b: readonly T[]): boolean {
  if (a === b) return true
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false
  return true
}

function lowerBound(notes: NoteEvent[], time: number): number {  let low = 0
  let high = notes.length
  while (low < high) {
    const mid = (low + high) >> 1
    if (notes[mid].time < time) low = mid + 1
    else high = mid
  }
  return low
}

export function noteHandLabel(hand: number): Hand {
  return hand === HAND_L ? 'L' : hand === HAND_R ? 'R' : '?'
}
