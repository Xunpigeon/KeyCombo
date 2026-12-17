export const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'] as const

/** Black keys are drawn this fraction of the key-bed height (and hit-tested with it). */
export const BLACK_KEY_HEIGHT_RATIO = 0.62

const BLACK_PITCH_CLASSES = new Set([1, 3, 6, 8, 10])

export function pitchClass(midi: number): number {
  return ((midi % 12) + 12) % 12
}

export function isBlackKey(midi: number): boolean {
  return BLACK_PITCH_CLASSES.has(pitchClass(midi))
}

export function noteName(midi: number): string {
  return NOTE_NAMES[pitchClass(midi)] + String(Math.floor(midi / 12) - 1)
}

export function pitchClassName(midi: number): string {
  return NOTE_NAMES[pitchClass(midi)]
}

/** Accepts "C4", "c#4", "Db3", "60". Returns a MIDI number or null. */
export function parseNoteName(text: string): number | null {
  const trimmed = text.trim()
  if (/^\d+$/.test(trimmed)) {
    const n = Number(trimmed)
    return n >= 0 && n <= 127 ? n : null
  }
  const m = /^([A-Ga-g])([#b]?)(-?\d+)$/.exec(trimmed)
  if (!m) return null
  const base: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 }
  let pc = base[m[1].toUpperCase()]
  if (m[2] === '#') pc += 1
  if (m[2] === 'b') pc -= 1
  const octave = Number(m[3])
  const midi = (octave + 1) * 12 + pc
  return midi >= 0 && midi <= 127 ? midi : null
}

export function whiteKeyCount(firstMidi: number, keyCount: number): number {
  let n = 0
  for (let m = firstMidi; m < firstMidi + keyCount; m++) if (!isBlackKey(m)) n++
  return n
}

export interface KeyGeometry {
  midi: number
  black: boolean
  /** 0-based index among the white keys in the visible range; for black keys it is the index of the white key to its left. */
  whiteIndex: number
  x: number
  width: number
}

export interface KeyboardLayout {
  firstMidi: number
  lastMidi: number
  keyCount: number
  whiteCount: number
  whiteWidth: number
  blackWidth: number
  originX: number
  totalWidth: number
  keys: KeyGeometry[]
  byMidi: Map<number, KeyGeometry>
}

export interface KeyboardLayoutOptions {
  firstMidi: number
  keyCount: number
  whiteWidth: number
  /** Black key width as a fraction of a white key. Real keyboards sit near 0.55–0.62. */
  blackRatio?: number
  /** Left edge of the first white key, in canvas pixels. */
  originX?: number
}

/**
 * Lays out one key per MIDI note. White keys are evenly spaced; each black key is
 * centred on the boundary between the two white keys it sits between, which is how
 * virtually every digital keyboard is drawn. Because the on-screen keys have to line
 * up with the physical keys under the monitor, `whiteWidth` is normally derived from
 * the measured width of the real keyboard (see PhysicalSettings).
 */
export function buildKeyboardLayout(opts: KeyboardLayoutOptions): KeyboardLayout {
  const firstMidi = Math.max(0, Math.min(127, Math.round(opts.firstMidi)))
  const keyCount = Math.max(1, Math.min(128 - firstMidi, Math.round(opts.keyCount)))
  const whiteWidth = Math.max(1, opts.whiteWidth)
  const blackWidth = whiteWidth * (opts.blackRatio ?? 0.58)
  const originX = opts.originX ?? 0

  const keys: KeyGeometry[] = []
  const byMidi = new Map<number, KeyGeometry>()
  let whitesSeen = 0
  const lastMidi = firstMidi + keyCount - 1

  for (let midi = firstMidi; midi <= lastMidi; midi++) {
    const black = isBlackKey(midi)
    let geometry: KeyGeometry
    if (black) {
      geometry = {
        midi,
        black,
        whiteIndex: whitesSeen - 1,
        x: originX + whitesSeen * whiteWidth - blackWidth / 2,
        width: blackWidth
      }
    } else {
      geometry = {
        midi,
        black,
        whiteIndex: whitesSeen,
        x: originX + whitesSeen * whiteWidth,
        width: whiteWidth
      }
      whitesSeen++
    }
    keys.push(geometry)
    byMidi.set(midi, geometry)
  }

  return {
    firstMidi,
    lastMidi,
    keyCount,
    whiteCount: whitesSeen,
    whiteWidth,
    blackWidth,
    originX,
    totalWidth: whitesSeen * whiteWidth,
    keys,
    byMidi
  }
}

export function keyX(layout: KeyboardLayout, midi: number): number | null {
  const key = layout.byMidi.get(midi)
  return key ? key.x : null
}

export interface KeyboardPreset {
  id: string
  label: string
  firstMidi: number
  keyCount: number
  /** Width of one white key in millimetres. Full-size keys are 23.5mm; mini keys ~19mm. */
  whiteKeyMm: number
}

export const KEYBOARD_PRESETS: KeyboardPreset[] = [
  { id: '88', label: '88 键 · A0–C8（三角琴 / 立式琴 / 全配重）', firstMidi: 21, keyCount: 88, whiteKeyMm: 23.5 },
  { id: '76', label: '76 键 · E1–G7（舞台电钢常见）', firstMidi: 28, keyCount: 76, whiteKeyMm: 23.5 },
  { id: '73', label: '73 键 · E1–E7（Nord 等舞台琴）', firstMidi: 28, keyCount: 73, whiteKeyMm: 23.5 },
  { id: '61', label: '61 键 · C2–C7（便携电钢最常见）', firstMidi: 36, keyCount: 61, whiteKeyMm: 23.5 },
  { id: '61s', label: '61 键 · C2–C7（窄键 / 半配重）', firstMidi: 36, keyCount: 61, whiteKeyMm: 21.5 },
  { id: '49', label: '49 键 · C2–C6', firstMidi: 36, keyCount: 49, whiteKeyMm: 23.5 },
  { id: '37', label: '37 键 · C3–C6', firstMidi: 48, keyCount: 37, whiteKeyMm: 23.5 },
  { id: '25', label: '25 键 · C3–C5（迷你 MIDI 键盘）', firstMidi: 48, keyCount: 25, whiteKeyMm: 19 },
  { id: 'custom', label: '自定义音域', firstMidi: 36, keyCount: 61, whiteKeyMm: 23.5 }
]

export function findPreset(id: string): KeyboardPreset {
  return KEYBOARD_PRESETS.find((p) => p.id === id) ?? KEYBOARD_PRESETS[3]
}

/** Physical width (mm) of the white-key span for a range. */
export function spanWidthMm(firstMidi: number, keyCount: number, whiteKeyMm: number): number {
  return whiteKeyCount(firstMidi, keyCount) * whiteKeyMm
}
