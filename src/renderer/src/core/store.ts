import { useSyncExternalStore } from 'react'
import type { DisplayInfo, Settings, SongData, TrackInfo, TrackSetting } from '../../../shared/types'
import type { LibraryEntry, SheetImagePayload } from '../../../shared/api'
import { DEFAULT_SETTINGS } from '../../../shared/settings'
import type { RhythmCounts, RhythmJudgement, RhythmRank, RhythmResult } from './rhythm'

export const TRACK_PALETTE = [
  '#3aa0ff',
  '#ff9f45',
  '#4fd1a5',
  '#c78bff',
  '#ffd166',
  '#ff6b8a',
  '#5bd1ff',
  '#9ee37d'
]

export interface UiState {
  /** Which top-level view is showing. */
  screen: 'player' | 'game'
  showSettings: boolean
  showToolbar: boolean
  immersive: boolean
  showHelp: boolean
  notice: string | null
  ruler: boolean
  busy: string | null
  /** Key-mapping mode: click a piano key, then press a computer key to bind it. */
  mapping: boolean
  /** Piano key currently waiting to be bound. */
  learningMidi: number | null
  /** After a successful bind, move on to the next piano key. */
  mappingAutoNext: boolean
  /** A shortcuts-editor row is waiting for a key press. */
  captureShortcut: 'octaveDown' | 'octaveUp' | null
  /** Sheet pages dropped on the window, waiting for the import dialog to pick them up. */
  sheetInbox: SheetImagePayload[]
}

export interface InputState {
  supported: boolean
  devices: Array<{ id: string; name: string; manufacturer: string }>
  selectedId: string | null
  status: string
  lastEvent: string | null
  log: string[]
  /** MIDI outputs that can drive the piano key LEDs. */
  lightOutputs: Array<{ id: string; name: string; manufacturer: string }>
  lightStatus: string
  /** Every light message actually sent to the piano, newest last. */
  lightLog: string[]
  /** MIDI outputs available for Local Control (CC122), i.e. muting the piano's own tone. */
  localOutputs: Array<{ id: string; name: string; manufacturer: string }>
  /** Which output the CC122 mute went to, or why it could not be sent. */
  localStatus: string
  /** Every Local Control message sent, newest last. */
  localLog: string[]
}

export interface RhythmPopup {
  id: number
  kind: RhythmJudgement
  label: string
  /** Horizontal offset from the screen center, in px (chords/different labels fan out). */
  dx: number
  tilt: number
  /** performance.now() when it appeared; used to merge chord judgements. */
  at: number
}

export interface RhythmUiState {
  active: boolean
  combo: number
  maxCombo: number
  score: number
  accuracy: number
  counts: RhythmCounts
  total: number
  rank: RhythmRank
  popups: RhythmPopup[]
  breakPulse: number
  result: (RhythmResult & { newRecord?: boolean }) | null
}

export function emptyRhythm(): RhythmUiState {
  return {
    active: false,
    combo: 0,
    maxCombo: 0,
    score: 0,
    accuracy: 0,
    counts: { excellent: 0, great: 0, good: 0, miss: 0 },
    total: 0,
    rank: 'F',
    popups: [],
    breakPulse: 0,
    result: null
  }
}

export interface SoundfontState {
  /** Human-readable state of the sound-font layer: idle, loading, loaded, or why it failed. */
  status: string
  loading: boolean
}

export interface PlaybackState {
  playing: boolean
  time: number
  duration: number
  countIn: number
  atGate: boolean
  waitingNotes: number[]
}

export interface AppState {
  ready: boolean
  song: SongData | null
  trackInfos: TrackInfo[]
  tracks: TrackSetting[]
  settings: Settings
  ui: UiState
  input: InputState
  playback: PlaybackState
  soundfont: SoundfontState
  rhythm: RhythmUiState
  appInfo: {
    version: string
    platform: string
    electron: string
    shortcuts?: Array<{ accelerator: string; ok: boolean }>
  } | null
  display: DisplayInfo | null
  /** Everything the user imported or recognized, newest first. */
  library: LibraryEntry[]
  /** Folder the library lives in. */
  libraryPath: string
}

export const initialState: AppState = {
  ready: false,
  song: null,
  trackInfos: [],
  tracks: [],
  settings: DEFAULT_SETTINGS,
  ui: {
    screen: 'player',
    showSettings: false,
    showToolbar: true,
    immersive: false,
    showHelp: false,
    notice: null,
    ruler: false,
    busy: null,
    mapping: false,
    learningMidi: null,
    mappingAutoNext: true,
    captureShortcut: null,
    sheetInbox: []
  },
  input: {
    supported: true,
    devices: [],
    selectedId: null,
    status: '正在检测 MIDI 设备…',
    lastEvent: null,
    log: [],
    lightOutputs: [],
    lightStatus: '正在检测可用于琴键灯光的 MIDI 输出…',
    lightLog: [],
    localOutputs: [],
    localStatus: '正在检测可用于关闭琴内发声的 MIDI 输出…',
    localLog: []
  },
  playback: { playing: false, time: 0, duration: 0, countIn: 0, atGate: false, waitingNotes: [] },
  soundfont: { status: '未加载音源，使用内置合成器', loading: false },
  rhythm: emptyRhythm(),
  appInfo: null,
  display: null,
  library: [],
  libraryPath: ''
}

type Listener = () => void

class Store {
  private state: AppState = initialState
  private listeners = new Set<Listener>()

  get = (): AppState => this.state

  set = (patch: Partial<AppState> | ((state: AppState) => Partial<AppState>)): void => {
    const next = typeof patch === 'function' ? patch(this.state) : patch
    this.state = { ...this.state, ...next }
    this.listeners.forEach((listener) => listener())
  }

  subscribe = (listener: Listener): (() => void) => {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }
}

export const store = new Store()

export function useStore<S>(selector: (state: AppState) => S): S {
  return useSyncExternalStore(store.subscribe, () => selector(store.get()))
}

export function updateSettings(patch: (settings: Settings) => Settings): void {
  store.set((state) => ({ settings: patch(state.settings) }))
}

export function makeTrackSettings(trackInfos: TrackInfo[]): TrackSetting[] {
  return trackInfos.map((info, i) => ({
    index: info.index,
    visible: info.noteCount > 0,
    color: TRACK_PALETTE[i % TRACK_PALETTE.length],
    handOverride: null
  }))
}
