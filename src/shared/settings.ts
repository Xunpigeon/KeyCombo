import type {
  AssistSettings,
  GameProfileSettings,
  GameSettings,
  LibrarySettings,
  LightSettings,
  OmrConfig,
  OverlaySettings,
  RhythmSettings,
  SessionSettings,
  Settings,
  WindowGeometry
} from './types'
import { DEFAULT_KEY_MAP, normalizeKeyMap } from './keymap'

export const DEFAULT_OVERLAY: OverlaySettings = {
  width: 760,
  height: 320,
  opacity: 0.85,
  alwaysOnTop: true,
  clickThrough: false,
  visible: false,
  showKeyPad: true
}

export const DEFAULT_GAME_PROFILE_SETTINGS: GameProfileSettings = {
  transpose: 0,
  octaveFold: true,
  unsupported: 'nearest',
  keyOverrides: {},
  shiftOverrides: {},
  overlay: DEFAULT_OVERLAY
}

/** Game settings for one profile, filling in defaults for anything never touched. */
export function gameProfileSettings(
  settings: Settings,
  profileId: string
): GameProfileSettings {
  return settings.game.profiles[profileId] ?? DEFAULT_GAME_PROFILE_SETTINGS
}

export const DEFAULT_SETTINGS: Settings = {
  keyboard: {
    presetId: '61',
    firstMidi: 36,
    keyCount: 61,
    blackRatio: 0.58,
    fitToWindow: true,
    whiteWidthPx: 40,
    originOffsetPx: 0,
    keybedHeightPx: 150,
    keyLabels: 'c'
  },
  physical: {
    monitorDiagonalIn: 43.8,
    pxPerMm: 0,
    whiteKeyMm: 23.5
  },
  view: {
    lookaheadSec: 4,
    minNoteHeightPx: 10,
    judgmentOffsetPx: 0,
    showBeatLines: true,
    showNoteNames: true,
    keyHints: 'auto',
    colorBy: 'hand',
    dimPastNotes: true,
    outOfRange: 'ghost'
  },
  practice: {
    waitMode: false,
    earlyWindowSec: 0.5,
    chordMode: 'all',
    // Off: a held key must not satisfy later notes; each onset needs its own key-down.
    holdAdvances: false,
    speed: 1,
    countInSec: 0,
    loopEnabled: false,
    loopStart: 0,
    loopEnd: 0,
    handFilter: 'both'
  },
  input: {
    computerKeyboard: false,
    keyMap: DEFAULT_KEY_MAP,
    shortcuts: { octaveDown: 'ControlLeft', octaveUp: 'ShiftLeft' }
  },
  audio: {
    enabled: false,
    soundfontId: '',
    volume: 0.45,
    timbre: 'piano',
    playSong: true,
    playInput: true
  },
  lights: {
    enabled: false,
    outputId: '',
    chordToleranceMs: 40,
    maxLights: 10
  },
  assist: {
    enabled: false,
    muteLocal: true,
    outputId: ''
  },
  rhythm: {
    enabled: false
  },
  game: {
    schemaVersion: 1,
    activeProfileId: null,
    profiles: {},
    overlayShortcuts: { toggle: 'Control+Alt+O', pause: 'Control+Alt+P' }
  },
  omr: {
    engine: 'auto',
    audiverisPath: '',
    pythonPath: ''
  },
  library: {
    dir: ''
  },
  session: {
    lastSongId: null,
    lastFile: null
  },
  showMidiLog: false
}

export const DEFAULT_WINDOW: WindowGeometry = {
  width: 1600,
  height: 900,
  maximized: false,
  fullScreen: false,
  alwaysOnTop: false
}

export interface PersistedState {
  settings: Settings
  window: WindowGeometry
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function deepMerge<T>(base: T, patch: unknown): T {
  if (!isPlainObject(patch)) return base
  const out: Record<string, unknown> = { ...(base as Record<string, unknown>) }
  for (const [key, value] of Object.entries(patch)) {
    const current = out[key]
    out[key] = isPlainObject(current) && isPlainObject(value) ? deepMerge(current, value) : value
  }
  return out as T
}

const clampNumber = (value: unknown, min: number, max: number, fallback: number): number => {
  const n = typeof value === 'number' && Number.isFinite(value) ? value : fallback
  return Math.min(max, Math.max(min, n))
}

const normalizeCode = (value: unknown, fallback: string): string =>
  typeof value === 'string' && value ? value : fallback

/** Clamps and repairs settings coming from disk or from the UI. */
export function normalizeSettings(input: Settings): Settings {
  const s = deepMerge(DEFAULT_SETTINGS, input)
  s.keyboard = {
    ...s.keyboard,
    presetId: typeof s.keyboard.presetId === 'string' ? s.keyboard.presetId : 'custom',
    firstMidi: Math.round(clampNumber(s.keyboard.firstMidi, 0, 127, 36)),
    keyCount: Math.round(clampNumber(s.keyboard.keyCount, 1, 128, 61)),
    blackRatio: clampNumber(s.keyboard.blackRatio, 0.3, 0.95, 0.58),
    // Existing configs never had this field; filling the window is the sane default.
    fitToWindow: s.keyboard.fitToWindow !== false,
    whiteWidthPx: clampNumber(s.keyboard.whiteWidthPx, 4, 400, 40),
    originOffsetPx: clampNumber(s.keyboard.originOffsetPx, -20000, 20000, 0),
    keybedHeightPx: clampNumber(s.keyboard.keybedHeightPx, 24, 1200, 150),
    keyLabels: ['none', 'c', 'all'].includes(s.keyboard.keyLabels) ? s.keyboard.keyLabels : 'c'
  }
  if (s.keyboard.firstMidi + s.keyboard.keyCount > 128) {
    s.keyboard.keyCount = 128 - s.keyboard.firstMidi
  }
  s.physical = {
    monitorDiagonalIn: clampNumber(s.physical.monitorDiagonalIn, 5, 120, 27),
    pxPerMm: clampNumber(s.physical.pxPerMm, 0, 40, 0),
    whiteKeyMm: clampNumber(s.physical.whiteKeyMm, 8, 40, 23.5)
  }
  s.view = {
    ...s.view,
    lookaheadSec: clampNumber(s.view.lookaheadSec, 0.5, 20, 4),
    minNoteHeightPx: clampNumber(s.view.minNoteHeightPx, 1, 200, 10),
    judgmentOffsetPx: clampNumber(s.view.judgmentOffsetPx, -600, 600, 0),
    showBeatLines: !!s.view.showBeatLines,
    showNoteNames: s.view.showNoteNames !== false,
    keyHints: ['auto', 'on', 'off'].includes(s.view.keyHints) ? s.view.keyHints : 'auto',
    colorBy: ['hand', 'track', 'pitch'].includes(s.view.colorBy) ? s.view.colorBy : 'hand',
    dimPastNotes: !!s.view.dimPastNotes,
    outOfRange: ['hide', 'ghost', 'fold'].includes(s.view.outOfRange) ? s.view.outOfRange : 'ghost'
  }
  // Every field is listed explicitly rather than spread from `s.practice`, so a renamed or
  // retired key (like the old `holdCounts`) is actually dropped instead of being carried
  // around and written back to disk forever.
  s.practice = {
    waitMode: !!s.practice.waitMode,
    earlyWindowSec: clampNumber(s.practice.earlyWindowSec, 0, 3, 0.5),
    chordMode: s.practice.chordMode === 'any' ? 'any' : 'all',
    // `holdCounts` was the old name and defaulted to true; it is deliberately not carried
    // over, so an existing state file lands on the new off-by-default behaviour.
    holdAdvances: s.practice.holdAdvances === true,
    speed: clampNumber(s.practice.speed, 0.1, 2, 1),
    countInSec: clampNumber(s.practice.countInSec, 0, 16, 0),
    loopEnabled: !!s.practice.loopEnabled,
    loopStart: clampNumber(s.practice.loopStart, 0, 100000, 0),
    loopEnd: clampNumber(s.practice.loopEnd, 0, 100000, 0),
    handFilter: ['both', 'L', 'R'].includes(s.practice.handFilter) ? s.practice.handFilter : 'both'
  }
  s.input = {
    computerKeyboard: !!s.input.computerKeyboard,
    keyMap: normalizeKeyMap(s.input.keyMap),
    shortcuts: {
      octaveDown: normalizeCode(s.input.shortcuts?.octaveDown, 'ControlLeft'),
      octaveUp: normalizeCode(s.input.shortcuts?.octaveUp, 'ShiftLeft')
    }
  }
  s.audio = {
    enabled: !!s.audio.enabled,
    soundfontId: typeof s.audio.soundfontId === 'string' ? s.audio.soundfontId : '',
    volume: clampNumber(s.audio.volume, 0, 1, 0.45),
    timbre: (['piano', 'epiano', 'musicbox', 'organ', 'sine'] as const).includes(s.audio.timbre)
      ? s.audio.timbre
      : 'piano',
    playSong: s.audio.playSong !== false,
    playInput: s.audio.playInput !== false
  }
  s.lights = normalizeLights(s.lights)
  s.assist = normalizeAssist(s.assist)
  s.rhythm = normalizeRhythm(s.rhythm)
  s.showMidiLog = !!s.showMidiLog
  s.game = normalizeGameSettings(s.game)
  s.omr = {
    engine: ['auto', 'audiveris', 'oemer'].includes(s.omr?.engine) ? s.omr.engine : 'auto',
    audiverisPath: typeof s.omr?.audiverisPath === 'string' ? s.omr.audiverisPath : '',
    pythonPath: typeof s.omr?.pythonPath === 'string' ? s.omr.pythonPath : ''
  }
  s.session = normalizeSession(s.session)
  s.library = { dir: typeof s.library?.dir === 'string' ? s.library.dir : '' }
  return s
}

function normalizeLights(input: unknown): LightSettings {
  const fallback = DEFAULT_SETTINGS.lights
  const raw = isPlainObject(input) ? input : {}
  return {
    enabled: raw.enabled === true,
    outputId: typeof raw.outputId === 'string' ? raw.outputId : fallback.outputId,
    chordToleranceMs: Math.round(clampNumber(raw.chordToleranceMs, 0, 200, fallback.chordToleranceMs)),
    maxLights: Math.round(clampNumber(raw.maxLights, 1, 88, fallback.maxLights))
  }
}

function normalizeAssist(input: unknown): AssistSettings {
  const fallback = DEFAULT_SETTINGS.assist
  const raw = isPlainObject(input) ? input : {}
  return {
    enabled: raw.enabled === true,
    muteLocal: raw.muteLocal !== false,
    outputId: typeof raw.outputId === 'string' ? raw.outputId : fallback.outputId
  }
}

function normalizeRhythm(input: unknown): RhythmSettings {
  const raw = isPlainObject(input) ? input : {}
  return { enabled: raw.enabled === true }
}

function normalizeSession(input: unknown): SessionSettings {
  const raw = isPlainObject(input) ? input : {}
  const lastSongId = typeof raw.lastSongId === 'string' && raw.lastSongId ? raw.lastSongId : null

  const file = raw.lastFile
  if (!isPlainObject(file)) return { lastSongId, lastFile: null }
  const path = typeof file.path === 'string' ? file.path : ''
  const name = typeof file.name === 'string' ? file.name : ''
  const kind = file.kind === 'score' ? 'score' : file.kind === 'midi' ? 'midi' : null
  if (!path || !name || !kind) return { lastSongId, lastFile: null }
  return { lastSongId, lastFile: { path, name, kind } }
}

function normalizeCodeMap(value: unknown): Record<string, string> {
  if (!isPlainObject(value)) return {}
  const out: Record<string, string> = {}
  for (const [key, code] of Object.entries(value)) {
    if (!key) continue
    if (typeof code === 'string' && code) out[key] = code
  }
  return out
}

function normalizeGameProfile(value: Record<string, unknown>): GameProfileSettings {
  const overlayRaw = isPlainObject(value.overlay) ? value.overlay : {}
  const x = overlayRaw.x
  const y = overlayRaw.y
  return {
    transpose: Math.round(clampNumber(value.transpose, -24, 24, 0)),
    octaveFold: value.octaveFold !== false,
    unsupported: value.unsupported === 'skip' ? 'skip' : 'nearest',
    keyOverrides: normalizeCodeMap(value.keyOverrides),
    shiftOverrides: normalizeCodeMap(value.shiftOverrides),
    overlay: {
      x: typeof x === 'number' && Number.isFinite(x) ? Math.round(x) : undefined,
      y: typeof y === 'number' && Number.isFinite(y) ? Math.round(y) : undefined,
      width: Math.round(clampNumber(overlayRaw.width, 160, 4000, DEFAULT_OVERLAY.width)),
      height: Math.round(clampNumber(overlayRaw.height, 120, 3000, DEFAULT_OVERLAY.height)),
      opacity: clampNumber(overlayRaw.opacity, 0.2, 1, DEFAULT_OVERLAY.opacity),
      alwaysOnTop: overlayRaw.alwaysOnTop !== false,
      clickThrough: overlayRaw.clickThrough === true,
      visible: overlayRaw.visible === true,
      showKeyPad: overlayRaw.showKeyPad !== false
    }
  }
}

function normalizeGameSettings(input: GameSettings): GameSettings {
  const profiles: Record<string, GameProfileSettings> = {}
  const raw = isPlainObject(input?.profiles) ? input.profiles : {}
  for (const [id, value] of Object.entries(raw)) {
    if (isPlainObject(value)) profiles[id] = normalizeGameProfile(value)
  }
  return {
    schemaVersion: 1,
    activeProfileId: typeof input?.activeProfileId === 'string' ? input.activeProfileId : null,
    profiles,
    overlayShortcuts: {
      toggle: normalizeCode(input?.overlayShortcuts?.toggle, 'Control+Alt+O'),
      pause: normalizeCode(input?.overlayShortcuts?.pause, 'Control+Alt+P')
    }
  }
}

export function normalizeWindow(input: unknown): WindowGeometry {
  const w = deepMerge(DEFAULT_WINDOW, input)
  return {
    x: typeof w.x === 'number' ? w.x : undefined,
    y: typeof w.y === 'number' ? w.y : undefined,
    width: Math.round(clampNumber(w.width, 640, 20000, 1600)),
    height: Math.round(clampNumber(w.height, 400, 20000, 900)),
    maximized: !!w.maximized,
    fullScreen: !!w.fullScreen,
    alwaysOnTop: !!w.alwaysOnTop
  }
}
