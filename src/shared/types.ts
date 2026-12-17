import type { KeyBinding } from './keymap'

export type Hand = 'L' | 'R' | '?'

export interface NoteEvent {
  index: number
  midi: number
  time: number
  duration: number
  track: number
  hand: Hand
  velocity: number
}

export interface SongData {
  name: string
  notes: NoteEvent[]
  duration: number
  trackCount: number
  minMidi: number
  maxMidi: number
  bpm: number
  ppq: number
  beatTimes: number[]
  barTimes: number[]
}

export interface TrackInfo {
  index: number
  name: string
  instrument: string
  noteCount: number
  meanPitch: number
}

export interface TrackSetting {
  index: number
  visible: boolean
  color: string
  handOverride: 'L' | 'R' | null
}

export interface KeyboardSettings {
  presetId: string
  firstMidi: number
  keyCount: number
  blackRatio: number
  /**
   * When true the keys always fill the window width, so the first launch and any
   * resize look right without touching a slider. Any manual width change turns it off.
   */
  fitToWindow: boolean
  whiteWidthPx: number
  originOffsetPx: number
  keybedHeightPx: number
  keyLabels: 'none' | 'c' | 'all'
}

export interface PhysicalSettings {
  monitorDiagonalIn: number
  pxPerMm: number
  whiteKeyMm: number
}

export interface ViewSettings {
  lookaheadSec: number
  minNoteHeightPx: number
  judgmentOffsetPx: number
  showBeatLines: boolean
  showNoteNames: boolean
  /**
   * Draw the bound computer key on each falling note.
   * 'auto' shows them only while the computer keyboard is being used as the piano.
   */
  keyHints: 'auto' | 'on' | 'off'
  colorBy: 'hand' | 'track' | 'pitch'
  dimPastNotes: boolean
  outOfRange: 'hide' | 'ghost' | 'fold'
}

export interface PracticeSettings {
  waitMode: boolean
  earlyWindowSec: number
  chordMode: 'all' | 'any'
  /**
   * Whether a key that is already down counts when its note reaches the judgment line.
   * Off by default: holding a key must not carry the player through a run of stacked
   * notes, so every onset needs its own key-down. Turning this on restores the old
   * "sustain counts" behaviour, which is useful for trills but hides missed re-strikes.
   */
  holdAdvances: boolean
  speed: number
  countInSec: number
  loopEnabled: boolean
  loopStart: number
  loopEnd: number
  handFilter: 'both' | 'L' | 'R'
}

export interface AudioSettings {
  enabled: boolean
  /**
   * 音源目录里选中的 `.sf2`（空字符串 = 用内置合成器）。
   * 音源文件由用户自己下载导入，应用不内置任何音源。
   */
  soundfontId: string
  volume: number
  timbre: 'piano' | 'epiano' | 'musicbox' | 'organ' | 'sine'
  /** Sound the notes of the loaded song as the playhead reaches them. */
  playSong: boolean
  /** Sound every key the user presses (MIDI piano, computer keyboard, on-screen keys). */
  playInput: boolean
}

export interface InputSettings {
  computerKeyboard: boolean
  keyMap: KeyBinding[]
  /** Physical key codes for the octave-shift shortcuts, configurable in settings. */
  shortcuts: { octaveDown: string; octaveUp: string }
}

export interface RhythmSettings {
  /**
   * 音游模式：只在**非等待模式**下生效。开启后每次按键会得到 Good / Great / Excellent
   * 判定，连击、Phigros 式 100,000 分制分数与评级才会被记录。
   * 等待模式下不记分（等待模式的目的是练习，不是打分）。
   */
  enabled: boolean
}

export interface AssistSettings {  /**
   * 智能辅助演奏模式：用户只负责按键和节奏，音高由软件按谱面决定。
   * 关闭时所有相关分支都不生效，代码路径与开启该功能之前完全一致。
   */
  enabled: boolean
  /**
   * 用 MIDI 的 Local Control（CC122）把电子琴自己的发声关掉，避免和电脑的声音叠在一起。
   * 关闭辅助模式时会自动恢复。琴若忽略该指令，就退化为手动把琴的音量拧小。
   */
  muteLocal: boolean
  /**
   * CC122 发到哪个 MIDI 输出；空字符串 = 第一个可用输出。
   *
   * 单独一个设置而不是复用灯光的 `lights.outputId`：一台电脑上常常有多个 MIDI 输出
   * （IAC 驱动、灯光控制器……），而「第一个输出」通常不是琴——发错设备就等于没静音。
   */
  outputId: string
}

export interface LightSettings {
  /** Light the piano's key LEDs while a song is loaded. */
  enabled: boolean
  /** MIDI output port id; empty string = the first available output. */
  outputId: string
  /**
   * Notes starting within this many milliseconds of each other light up together.
   *
   * Human-recorded MIDI spreads a chord across the hands by a few milliseconds, which
   * would otherwise make the two hands light up one after the other. This only affects
   * the lights — the score, the waterfall and the wait-mode gate stay exactly as written.
   */
  chordToleranceMs: number
  /** Upper bound on how many keys one chord may light. */
  maxLights: number
}

export interface OverlaySettings {
  x?: number
  y?: number
  width: number
  height: number
  /** 0.2 – 1 */
  opacity: number
  alwaysOnTop: boolean
  clickThrough: boolean
  visible: boolean
  showKeyPad: boolean
}

export interface GameProfileSettings {
  transpose: number
  octaveFold: boolean
  unsupported: 'nearest' | 'skip'
  /** base bind pitch -> key code */
  keyOverrides: Record<string, string>
  /** shift index -> key code */
  shiftOverrides: Record<string, string>
  overlay: OverlaySettings
}

export interface GameSettings {
  schemaVersion: number
  /** Last game the user opened, so the game mode can come back to it. */
  activeProfileId: string | null
  profiles: Record<string, GameProfileSettings>
  /** Electron accelerator strings, e.g. "Control+Alt+O". */
  overlayShortcuts: { toggle: string; pause: string }
}

export interface OmrConfig {
  /** Which recognizer to use; both are external tools the user installs. */
  engine: 'auto' | 'audiveris' | 'oemer'
  /** Audiveris launcher (exe/bat) or audiveris.jar. Empty = look on PATH / usual places. */
  audiverisPath: string
  /** Python executable that has oemer installed. Empty = "python". */
  pythonPath: string
}

export interface LibrarySettings {
  /** Folder that holds the song library (empty = the default app-data folder). */
  dir: string
}

export interface SessionSettings {
  /** Library entry that was open last; reopened on the next launch. */
  lastSongId: string | null
  /** Fallback for a file that could not be added to the library. */
  lastFile: { path: string; name: string; kind: 'midi' | 'score' } | null
}

export interface Settings {
  keyboard: KeyboardSettings
  physical: PhysicalSettings
  view: ViewSettings
  practice: PracticeSettings
  input: InputSettings
  audio: AudioSettings
  lights: LightSettings
  assist: AssistSettings
  rhythm: RhythmSettings
  game: GameSettings
  omr: OmrConfig
  library: LibrarySettings
  session: SessionSettings
  showMidiLog: boolean
}

export interface WindowGeometry {
  x?: number
  y?: number
  width: number
  height: number
  maximized: boolean
  fullScreen: boolean
  alwaysOnTop: boolean
}

export interface DisplayInfo {
  width: number
  height: number
  scaleFactor: number
  workWidth: number
  workHeight: number
  isPrimary: boolean
  all: Array<{ width: number; height: number; scaleFactor: number; primary: boolean }>
}

export interface MidiFilePayload {
  name: string
  path: string
  data: Uint8Array
}
