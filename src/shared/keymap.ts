import { isBlackKey } from './keyboard'

export interface KeyBinding {
  /** Physical key code from KeyboardEvent.code, e.g. "KeyA" / "Digit1" / "ArrowUp". */
  code: string
  /** Absolute MIDI note the key plays. */
  midi: number
}

const WHITE_KEYS: Array<[string, number]> = [
  ['KeyA', 0],
  ['KeyS', 2],
  ['KeyD', 4],
  ['KeyF', 5],
  ['KeyG', 7],
  ['KeyH', 9],
  ['KeyJ', 11],
  ['KeyK', 12],
  ['KeyL', 14],
  ['Semicolon', 16]
]

const BLACK_KEYS: Array<[string, number]> = [
  ['KeyW', 1],
  ['KeyE', 3],
  ['KeyT', 6],
  ['KeyY', 8],
  ['KeyU', 10],
  ['KeyO', 13],
  ['KeyP', 15]
]

/** QWERTY piano layout: white keys on the home row, black keys on the row above. */
export function defaultKeyMap(baseMidi = 60): KeyBinding[] {
  return [...WHITE_KEYS, ...BLACK_KEYS]
    .map(([code, offset]) => ({ code, midi: baseMidi + offset }))
    .sort((a, b) => a.midi - b.midi)
}

export const DEFAULT_KEY_MAP: KeyBinding[] = defaultKeyMap(60)

const LABELS: Record<string, string> = {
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
  Tab: 'Tab',
  CapsLock: 'Caps',
  ShiftLeft: 'Shift',
  ShiftRight: 'Shift',
  ControlLeft: 'Ctrl',
  ControlRight: 'Ctrl',
  AltLeft: '左Alt',
  AltRight: '右Alt',
  MetaLeft: '左Win',
  MetaRight: '右Win',
  ArrowUp: '↑',
  ArrowDown: '↓',
  ArrowLeft: '←',
  ArrowRight: '→',
  Insert: 'Ins',
  Delete: 'Del',
  Home: 'Home',
  End: 'End',
  PageUp: 'PgUp',
  PageDown: 'PgDn',
  Backspace: '退格',
  Escape: 'Esc',
  IntlBackslash: '\\ (ISO)'
}

/** MIDI note -> the computer key that plays it, for the falling-note hints. */
export function buildKeyHints(map: KeyBinding[]): Map<number, string> {
  const hints = new Map<number, string>()
  for (const binding of map) hints.set(binding.midi, keyLabel(binding.code))
  return hints
}

export function keyLabel(code: string): string {
  if (LABELS[code]) return LABELS[code]
  if (code.startsWith('Key')) return code.slice(3)
  if (code.startsWith('Digit')) return code.slice(5)
  if (code.startsWith('Numpad')) return `小键盘${code.slice(6)}`
  if (code.startsWith('F') && /^F\d{1,2}$/.test(code)) return code
  return code
}

/**
 * Treats both sides of a modifier as the same key, so "Ctrl" or "Shift" as an octave
 * shortcut works whichever hand you use.
 */
export function normalizeModifier(code: string): string {
  if (code.startsWith('Shift')) return 'Shift'
  if (code.startsWith('Control')) return 'Control'
  if (code.startsWith('Alt')) return 'Alt'
  if (code.startsWith('Meta')) return 'Meta'
  return code
}

export function findBinding(map: KeyBinding[], code: string): KeyBinding | undefined {
  return map.find((binding) => binding.code === code)
}

export function midiForKey(map: KeyBinding[], code: string): number | null {
  return findBinding(map, code)?.midi ?? null
}

export function codeForMidi(map: KeyBinding[], midi: number): string | null {
  return map.find((binding) => binding.midi === midi)?.code ?? null
}

/**
 * Binds `code` to `midi`. A computer key plays exactly one note and a note is played by
 * exactly one key, so both conflicting entries are replaced.
 */
export function bindKey(map: KeyBinding[], code: string, midi: number): KeyBinding[] {
  const next = map.filter((binding) => binding.code !== code && binding.midi !== midi)
  next.push({ code, midi })
  next.sort((a, b) => a.midi - b.midi)
  return next
}

export function unbindMidi(map: KeyBinding[], midi: number): KeyBinding[] {
  return map.filter((binding) => binding.midi !== midi)
}

export function unbindCode(map: KeyBinding[], code: string): KeyBinding[] {
  return map.filter((binding) => binding.code !== code)
}

/** Shifts every binding by whole octaves; returns null when that would leave the MIDI range. */
export function shiftOctaves(map: KeyBinding[], delta: number): KeyBinding[] | null {
  const shifted = map.map((binding) => ({ ...binding, midi: binding.midi + delta * 12 }))
  if (shifted.some((binding) => binding.midi < 0 || binding.midi > 127)) return null
  return shifted
}

export function nextUnboundMidi(
  map: KeyBinding[],
  from: number,
  firstMidi: number,
  lastMidi: number,
  options: { skipBlack?: boolean } = {}
): number | null {
  const bound = new Set(map.map((binding) => binding.midi))
  const wanted = (midi: number): boolean => !bound.has(midi) && !(options.skipBlack && isBlackKey(midi))
  let candidate = Math.max(firstMidi, from)
  while (candidate <= lastMidi) {
    if (wanted(candidate)) return candidate
    candidate++
  }
  candidate = Math.max(firstMidi, Math.min(from, lastMidi))
  while (candidate >= firstMidi) {
    if (wanted(candidate)) return candidate
    candidate--
  }
  return null
}

/** Sorted, de-duplicated bindings — used before persisting anything that came from disk. */
export function normalizeKeyMap(input: unknown): KeyBinding[] {
  if (!Array.isArray(input)) return DEFAULT_KEY_MAP
  const byMidi = new Map<number, KeyBinding>()
  const codes = new Set<string>()
  for (const raw of input) {
    if (!raw || typeof raw !== 'object') continue
    const entry = raw as { code?: unknown; midi?: unknown }
    if (typeof entry.code !== 'string' || !entry.code) continue
    if (typeof entry.midi !== 'number' || !Number.isFinite(entry.midi)) continue
    const midi = Math.max(0, Math.min(127, Math.round(entry.midi)))
    if (codes.has(entry.code) || byMidi.has(midi)) continue
    codes.add(entry.code)
    byMidi.set(midi, { code: entry.code, midi })
  }
  return [...byMidi.values()].sort((a, b) => a.midi - b.midi)
}
