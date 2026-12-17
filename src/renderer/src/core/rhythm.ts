import { assistTargets } from './assist'
import type { Engine } from './engine'

/**
 * 音游模式（只在非等待模式生效）的纯逻辑：判定、连击、分数与评级。
 *
 * 判定时间窗与分数按 Phigros 缩放而来：
 *  - Phigros 的 Perfect / Good 判定窗为 ±80ms / ±160ms，准确率 100% / 65%，
 *    分数 = 900,000 × 准确率 + 100,000 × 最大连击占比。
 *  - 这里满分按需求定为 **100,000**，所以是 90,000 + 10,000，公式整体除以 10。
 *  - 用户要三档 Positive 判定，因此取 Excellent = Perfect（±80ms，100%），
 *    Good = Phigros Good（±160ms，65%），中间插入 Great（±120ms，80%）。
 *    Miss / 错按不占准确率，并重置连击。
 */

export const RHYTHM_TIMING = {
  excellent: 0.08,
  great: 0.12,
  good: 0.16
} as const

export const RHYTHM_ACCURACY = {
  excellent: 1,
  great: 0.8,
  good: 0.65
} as const

/**
 * Presses within this window after a group was completed count as extra keys.
 * This is what makes "按下一个键的时候按了多个键" break the combo even when the
 * next chart note happens to be close enough to fall inside the early window.
 */
export const RHYTHM_SIMULTANEOUS_WINDOW = 0.04

export const RHYTHM_NOTE_SCORE = 90_000
export const RHYTHM_COMBO_SCORE = 10_000
export const RHYTHM_MAX_SCORE = RHYTHM_NOTE_SCORE + RHYTHM_COMBO_SCORE

export type RhythmJudgement = keyof typeof RHYTHM_ACCURACY
export type RhythmRank = 'AP' | 'FC' | 'V' | 'S' | 'A' | 'B' | 'C' | 'F'

// 分数与 AP/FC 逻辑沿用 Phigros；数字等级的门槛按用户要求放宽了一档：
// S 从 92,000 降到 90,000，A 从 88,000 降到 80,000，B 从 82,000 降到 70,000，
// C 从 70,000 降到 60,000（所以 70,000 分是 B，60,000 分就是 C）。
export const RHYTHM_RANKS: Array<{ rank: RhythmRank; min: number; label: string }> = [
  { rank: 'V', min: 96_000, label: 'V' },
  { rank: 'S', min: 90_000, label: 'S' },
  { rank: 'A', min: 80_000, label: 'A' },
  { rank: 'B', min: 70_000, label: 'B' },
  { rank: 'C', min: 60_000, label: 'C' },
  { rank: 'F', min: 0, label: 'F' }
]

export interface RhythmCounts {
  excellent: number
  great: number
  good: number
  miss: number
}

export interface RhythmResult {
  score: number
  rank: RhythmRank
  accuracy: number
  counts: RhythmCounts
  maxCombo: number
  total: number
  fullCombo: boolean
  allPerfect: boolean
}

export interface RhythmSnapshot {
  combo: number
  maxCombo: number
  score: number
  accuracy: number
  counts: RhythmCounts
  total: number
  rank: RhythmRank
}

export interface RhythmJudgedNote {
  noteIndex: number
  pitch: number
  judgement: RhythmJudgement
}

export interface RhythmPressOutcome {
  judged: RhythmJudgedNote[]
  /** True if this press broke the combo (too early / extra key / wrong pitch). */
  broken: boolean
}

export interface RhythmUpdateOutcome {
  missed: number
  broken: boolean
}

/** Matches Phigros: round once to the nearest tenth, then to a whole number. */
export function roundRhythmScore(raw: number): number {
  const clamped = Math.max(0, Math.min(RHYTHM_NOTE_SCORE + RHYTHM_COMBO_SCORE, raw))
  return Math.round(Math.round(clamped * 10) / 10)
}

export function rankFor(score: number, fullCombo: boolean, allPerfect: boolean): RhythmRank {
  if (allPerfect) return 'AP'
  if (fullCombo) return 'FC'
  for (const item of RHYTHM_RANKS) {
    if (score >= item.min) return item.rank
  }
  return 'F'
}

interface SessionGroup {
  time: number
  notes: Array<{ index: number; pitch: number }>
}

const EPSILON = 1e-9

/**
 * One scoring run for one song.
 *
 * Groups are copied from the engine at reset, so the session is independent of later
 * engine rebuilds (the App resets it whenever the engine config changes).
 */
export class RhythmSession {
  private groups: SessionGroup[] = []
  private judgement = new Map<number, RhythmJudgement | 'miss'>()
  private groupIndex = 0
  private comboCount = 0
  private maxComboCount = 0
  counts: RhythmCounts = { excellent: 0, great: 0, good: 0, miss: 0 }
  private noteTotal = 0
  private completedAt = -Infinity

  get total(): number {
    return this.noteTotal
  }

  get combo(): number {
    return this.comboCount
  }

  get maxCombo(): number {
    return this.maxComboCount
  }

  get accuracy(): number {
    if (this.noteTotal <= 0) return 0
    const earned =
      this.counts.excellent * RHYTHM_ACCURACY.excellent +
      this.counts.great * RHYTHM_ACCURACY.great +
      this.counts.good * RHYTHM_ACCURACY.good
    return earned / this.noteTotal
  }

  get score(): number {
    if (this.noteTotal <= 0) return 0
    const raw =
      RHYTHM_NOTE_SCORE * this.accuracy + RHYTHM_COMBO_SCORE * (this.maxComboCount / this.noteTotal)
    return roundRhythmScore(raw)
  }

  get allPerfect(): boolean {
    return (
      this.noteTotal > 0 &&
      this.counts.excellent === this.noteTotal &&
      this.maxComboCount === this.noteTotal
    )
  }

  get fullCombo(): boolean {
    return (
      this.noteTotal > 0 &&
      this.counts.excellent + this.counts.great + this.counts.good === this.noteTotal &&
      this.maxComboCount === this.noteTotal
    )
  }

  get rank(): RhythmRank {
    return rankFor(this.score, this.fullCombo, this.allPerfect)
  }

  snapshot(): RhythmSnapshot {
    return {
      combo: this.comboCount,
      maxCombo: this.maxComboCount,
      score: this.score,
      accuracy: this.accuracy,
      counts: { ...this.counts },
      total: this.noteTotal,
      rank: this.rank
    }
  }

  result(): RhythmResult {
    return {
      ...this.snapshot(),
      fullCombo: this.fullCombo,
      allPerfect: this.allPerfect
    }
  }

  clear(): void {
    this.groups = []
    this.judgement.clear()
    this.groupIndex = 0
    this.comboCount = 0
    this.maxComboCount = 0
    this.counts = { excellent: 0, great: 0, good: 0, miss: 0 }
    this.noteTotal = 0
    this.completedAt = -Infinity
  }

  /**
   * Starts a new scoring run from `startTime`. Groups whose Good window already ended
   * before that time count as missed, so seeking cannot farm a clean score.
   */
  reset(engine: Engine, startTime = 0): void {
    this.groups = engine.groups.map((group) => ({
      time: group.time,
      notes: group.notes.map((index) => ({ index, pitch: engine.effMidi[index] }))
    }))
    this.judgement.clear()
    this.groupIndex = 0
    this.comboCount = 0
    this.maxComboCount = 0
    this.counts = { excellent: 0, great: 0, good: 0, miss: 0 }
    this.noteTotal = this.groups.reduce((sum, group) => sum + group.notes.length, 0)
    this.completedAt = -Infinity

    if (startTime > 0) {
      for (const group of this.groups) {
        if (group.time + RHYTHM_TIMING.good < startTime - EPSILON) {
          for (const note of group.notes) {
            this.judgement.set(note.index, 'miss')
            this.counts.miss++
          }
        }
      }
    }
    this.advanceCompleteGroups()
  }

  private hasPending(group: SessionGroup): boolean {
    return group.notes.some((note) => !this.judgement.has(note.index))
  }

  private advanceCompleteGroups(): void {
    while (this.groupIndex < this.groups.length && !this.hasPending(this.groups[this.groupIndex])) {
      this.groupIndex++
    }
  }

  private breakCombo(): void {
    this.comboCount = 0
  }

  /**
   * Marks notes whose Good window has passed as missed. Called every frame while the
   * clock runs; returns how many were newly missed and whether the combo broke.
   */
  update(time: number): RhythmUpdateOutcome {
    let missed = 0
    let broken = false
    while (this.groupIndex < this.groups.length) {
      const group = this.groups[this.groupIndex]
      if (!this.hasPending(group)) {
        this.groupIndex++
        continue
      }
      if (time <= group.time + RHYTHM_TIMING.good + EPSILON) break
      for (const note of group.notes) {
        if (this.judgement.has(note.index)) continue
        this.judgement.set(note.index, 'miss')
        this.counts.miss++
        missed++
      }
      if (missed > 0) {
        this.breakCombo()
        broken = true
      }
      this.groupIndex++
    }
    return { missed, broken }
  }

  /**
   * Processes one key-down at `time`.
   *
   * The current group is the earliest one that still has pending notes. A press before
   * its Good window is "too early", a press for a pitch the group does not need is a
   * wrong/extra key, and either breaks the combo. A valid press resolves every pending
   * note in the group with the mapped pitch (duplicate same-pitch notes count as one
   * key, matching how wait-mode treats the same onset).
   */
  press(time: number, midi: number, assist: boolean): RhythmPressOutcome {
    if (this.noteTotal <= 0) return { judged: [], broken: false }

    const expired = this.update(time)
    let broken = expired.broken
    const group = this.groups[this.groupIndex]
    if (!group || !this.hasPending(group)) {
      if (!broken) {
        this.breakCombo()
        broken = true
      }
      return { judged: [], broken }
    }

    if (time < group.time - RHYTHM_TIMING.good - EPSILON) {
      this.breakCombo()
      return { judged: [], broken: true }
    }

    // More key-downs right after a chord was completed are extra keys, not early hits
    // for the next chart note.
    if (time - this.completedAt < RHYTHM_SIMULTANEOUS_WINDOW) {
      this.breakCombo()
      return { judged: [], broken: true }
    }

    const pending = group.notes.filter((note) => !this.judgement.has(note.index))
    let pitch: number | null = null
    if (assist) {
      const [chosen] = assistTargets(
        midi,
        [...new Set(pending.map((note) => note.pitch))]
      )
      pitch = chosen ?? null
    } else if (pending.some((note) => note.pitch === midi)) {
      pitch = midi
    }

    if (pitch === null) {
      this.breakCombo()
      return { judged: [], broken: true }
    }

    const offset = Math.abs(time - group.time)
    const judgement: RhythmJudgement =
      offset <= RHYTHM_TIMING.excellent + EPSILON
        ? 'excellent'
        : offset <= RHYTHM_TIMING.great + EPSILON
          ? 'great'
          : 'good'

    const hit = pending.filter((note) => note.pitch === pitch)
    for (const note of hit) {
      this.judgement.set(note.index, judgement)
      this.counts[judgement]++
      this.comboCount++
      if (this.comboCount > this.maxComboCount) this.maxComboCount = this.comboCount
    }
    if (!this.hasPending(group)) this.completedAt = time
    this.advanceCompleteGroups()
    return {
      judged: hit.map((note) => ({ noteIndex: note.index, pitch: note.pitch, judgement })),
      broken
    }
  }
}
