/**
 * Game instrument adapter: profile model.
 *
 * A profile describes one in-game instrument as *data*: which pitches it can reach,
 * how each pitch is triggered on the keyboard, and which modifier keys shift the
 * whole keyboard. Nothing here is hard-coded to a game: new instruments are new
 * profiles, and only genuinely new input mechanics need new code.
 */

export type KeyCode = string

/** How the player produces one pitch inside the game. */
export type InputTrigger =
  | { kind: 'key'; code: KeyCode }
  | { kind: 'mouse'; code: 'MouseLeft' | 'MouseMiddle' | 'MouseRight' }

export const MOUSE_LABELS: Record<string, string> = {
  MouseLeft: '左键',
  MouseMiddle: '中键',
  MouseRight: '右键'
}

/** No browser key code exists for mouse buttons; this is a display/plan identity. */
export function triggerKey(trigger: InputTrigger): string {
  return trigger.kind === 'mouse' ? trigger.code : trigger.code
}

/** A modifier that shifts the whole keyboard by a fixed number of semitones. */
export interface ShiftSpec {
  id: string
  label: string
  trigger: InputTrigger
  /** Semitones added while this modifier is held. */
  offset: number
}

export interface NoteBind {
  /** Pitch produced by the base key with no modifier held. */
  midi: number
  trigger: InputTrigger
}

export interface GameRow {
  id: string
  label: string
  binds: NoteBind[]
}

export type ProfileConfidence = 'official' | 'community' | 'unverified'

export interface GameProfile {
  id: string
  /** Game name, e.g. 原神. */
  name: string
  /** Instrument name, e.g. 风物之诗琴. */
  instrument: string
  platform: 'PC'
  /** Bumped whenever the shipped defaults change; user edits survive upgrades. */
  profileVersion: number
  confidence: ProfileConfidence
  source?: string
  /** Pitch span reachable *including* modifiers. */
  range: { min: number; max: number }
  chromatic: boolean
  /** null = the game can sound any number of notes at once. */
  maxPolyphony: number | null
  /** Whether a note can be held (plucked instruments cannot). */
  sustain: boolean
  rows: GameRow[]
  shifts: ShiftSpec[]
  /** Shown in the game-mode UI under the instrument name. */
  notes?: string[]
}

/** One pitch the instrument can actually produce, with everything needed to show it. */
export interface PlayablePitch {
  midi: number
  /** Pitch of the base key before modifiers — the column this note belongs to. */
  baseMidi: number
  trigger: InputTrigger
  shifts: ShiftSpec[]
  shiftLabels: string[]
  /** e.g. "Z" or "中键+Z" */
  label: string
}

const MAX_SHIFT_COMBINATIONS = 16

export function shiftCombinations(shifts: ShiftSpec[]): ShiftSpec[][] {
  if (!shifts.length) return [[]]
  if (Math.log2(MAX_SHIFT_COMBINATIONS) < shifts.length) return [[]]
  let combos: ShiftSpec[][] = [[]]
  for (const shift of shifts) {
    combos = [...combos, ...combos.map((combo) => [...combo, shift])]
  }
  // fresh, modifier-free combination first so it wins ties
  return combos.sort((a, b) => a.length - b.length)
}

/**
 * Expands a profile into every reachable pitch. Combinations with fewer modifiers
 * win ties, so a pitch reachable both with and without a modifier shows the simpler
 * trigger.
 */
export function resolvePlayable(profile: GameProfile): Map<number, PlayablePitch> {
  const playable = new Map<number, PlayablePitch>()
  const combos = shiftCombinations(profile.shifts)
  // Combinations in the outer loop: every modifier-free trigger is registered before
  // any combination, so a pitch reachable both ways always shows the plain key.
  for (const combo of combos) {
    const offset = combo.reduce((sum, shift) => sum + shift.offset, 0)
    for (const row of profile.rows) {
      for (const bind of row.binds) {
        const midi = bind.midi + offset
        if (midi < profile.range.min || midi > profile.range.max) continue
        if (midi < 0 || midi > 127) continue
        if (playable.has(midi)) continue
        playable.set(midi, {
          midi,
          baseMidi: bind.midi,
          trigger: bind.trigger,
          shifts: combo,
          shiftLabels: combo.map((shift) => shift.label),
          // modifiers first: "Ctrl+Z", "中键+Z"
          label: [...combo.map((shift) => shift.trigger), bind.trigger]
            .map((trigger) => triggerLabel(trigger))
            .join('+')
        })
      }
    }
  }
  return playable
}

export function triggerLabel(trigger: InputTrigger): string {
  if (trigger.kind === 'mouse') return MOUSE_LABELS[trigger.code] ?? trigger.code
  return keyCodeLabel(trigger.code)
}

const SHIFTED: Record<string, string> = {
  Semicolon: ';',
  Quote: "'",
  Comma: ',',
  Period: '.',
  Slash: '/',
  Backslash: '\\',
  BracketLeft: '[',
  BracketRight: ']',
  Minus: '-',
  Equal: '=',
  Backquote: '`',
  Space: '空格',
  Enter: '回车',
  NumpadEnter: '小键盘回车',
  ShiftLeft: 'Shift',
  ShiftRight: 'Shift',
  ControlLeft: 'Ctrl',
  ControlRight: 'Ctrl',
  AltLeft: 'Alt',
  AltRight: 'Alt',
  ArrowUp: '↑',
  ArrowDown: '↓',
  ArrowLeft: '←',
  ArrowRight: '→',
  Tab: 'Tab'
}

/** Short, game-facing name for a key code ("KeyZ" -> "Z"). */
export function keyCodeLabel(code: string): string {
  if (SHIFTED[code]) return SHIFTED[code]
  if (code.startsWith('Key')) return code.slice(3)
  if (code.startsWith('Digit')) return code.slice(5)
  if (code.startsWith('Numpad')) return `小键盘${code.slice(6)}`
  return code
}

/** Whether a pitch is reachable on the instrument (after the user's overrides). */
export function playableSet(profile: GameProfile): Set<number> {
  return new Set(resolvePlayable(profile).keys())
}

export function countBinds(profile: GameProfile): number {
  return profile.rows.reduce((sum, row) => sum + row.binds.length, 0)
}

/** Applies the user's key remaps (base binds and modifier triggers). */
export function applyOverrides(
  profile: GameProfile,
  keyOverrides: Record<string, string>,
  shiftOverrides: Record<string, string>
): GameProfile {
  const rows = profile.rows.map((row) => ({
    ...row,
    binds: row.binds.map((bind) => {
      const code = keyOverrides[String(bind.midi)]
      return code ? { ...bind, trigger: { kind: 'key' as const, code } } : bind
    })
  }))
  const shifts = profile.shifts.map((shift, index) => {
    const code = shiftOverrides[String(index)]
    return code ? { ...shift, trigger: { kind: 'key' as const, code } } : shift
  })
  return { ...profile, rows, shifts }
}