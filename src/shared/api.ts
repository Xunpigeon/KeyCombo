import type { DisplayInfo, MidiFilePayload, Settings, WindowGeometry } from './types'
import type { PersistedState } from './settings'
import type { GameProfile } from './game/profile'

export interface AppInfo {
  version: string
  platform: NodeJS.Platform | string
  electron: string
  chrome: string
  /** Whether the global overlay shortcuts could be registered (a taken shortcut fails). */
  shortcuts?: Array<{ accelerator: string; ok: boolean }>
}

export interface SmokeOptions {
  demo: boolean
  time: number
  width: number
  height: number
  waitSeconds: number
}

/* ---------------- game mode overlay ---------------- */

export interface OverlayBounds {
  x?: number
  y?: number
  width: number
  height: number
}

export interface OverlayConfig {
  visible: boolean
  opacity: number
  alwaysOnTop: boolean
  clickThrough: boolean
  showKeyPad: boolean
  bounds: OverlayBounds
}

export interface OverlaySetup {
  profile: GameProfile
  padHeight: number
  lookahead: number
  showKeyPad: boolean
  clickThrough: boolean
}

export interface OverlayFrameNote {
  time: number
  duration: number
  baseMidi: number
  label: string
  shiftLabels: string[]
}

export interface OverlayFrame {
  time: number
  duration: number
  playing: boolean
  notes: OverlayFrameNote[]
}

export type OverlayEvent = { kind: 'closed' } | { kind: 'bounds'; bounds: OverlayBounds }

export interface OverlayOpenResult {
  ok: boolean
  supported: boolean
  reason?: string
}

/** Commands the main process pushes for the global shortcuts. */
export type GameCommand = 'overlay-toggle' | 'pause-toggle'

/* ---------------- sheet image -> MIDI (OMR) ---------------- */

export interface OmrEngineStatus {
  id: 'audiveris' | 'oemer'
  name: string
  available: boolean
  detail: string
}

export interface SheetImagePayload {
  name: string
  path: string
}

/** A page the user provided: either a file on disk or bytes (pasted / dragged blob). */
export interface SheetImageInput {
  name: string
  path?: string
  data?: Uint8Array
}

export interface OmrRecognizeResult {
  musicXml: string
  /** A multi-page PDF produces one score per sheet, in page order. */
  musicXmls?: string[]
  engine: string
  elapsedMs: number
  log: string[]
  /** How much the page had to be scaled before recognition (1 = untouched). */
  scale?: number
}

export interface ScoreFilePayload {
  name: string
  musicXml: string
}

/* ---------------- sound fonts ---------------- */

/**
 * A user-supplied `.sf2` sound font. FallKeys ships none of its own: fonts are large and
 * carry their own licences, so the user downloads one and imports it here.
 */
export interface SoundfontEntry {
  id: string
  name: string
  fileName: string
  sizeBytes: number
  /** The file vanished from the font folder; still listed rather than silently dropped. */
  missing?: boolean
}

/* ---------------- song library ---------------- */

export interface LibraryEntry {
  id: string
  name: string
  kind: 'midi' | 'score'
  fileName: string
  sourcePath?: string
  createdAt: number
  noteCount?: number
  durationSec?: number
  tracks?: number
  /** Best rhythm-mode score for this song (0 – 100,000), if it was ever completed. */
  bestScore?: number
  /** Rank of that best score: AP / FC / V / S / A / B / C / F. */
  bestRank?: string
  /** The file is not in the library folder any more. */
  missing?: boolean
}

export interface LibraryAddInput {
  name: string
  kind: 'midi' | 'score'
  data: Uint8Array
  sourcePath?: string
  noteCount?: number
  durationSec?: number
  tracks?: number
}

export interface LibrarySelection {
  dir: string
  entries: LibraryEntry[]
}

/** Result of pulling a sheet straight off a score website. */
export interface SheetUrlImport {
  title: string
  pages: SheetImagePayload[]
  /** Where the generated PDF was saved (in the library folder), if it could be written. */
  pdfPath: string | null
  /** Why the PDF could not be written, when that happened. */
  pdfError?: string | null
}

/** Command names the main process can push into the renderer (menu accelerators). */
export type AppCommand =
  | 'open-file'
  | 'play-pause'
  | 'restart'
  | 'toggle-fullscreen'
  | 'toggle-settings'
  | 'toggle-immersive'
  | 'toggle-help'
  | 'seek-forward'
  | 'seek-back'
  | 'smoke-setup'

export interface AppApi {
  openMidiFile(): Promise<MidiFilePayload | null>
  readMidiFile(absolutePath: string): Promise<MidiFilePayload | null>
  loadPersisted(): Promise<PersistedState>
  saveSettings(settings: Settings): Promise<void>
  saveWindow(geometry: WindowGeometry): Promise<void>
  getDisplayInfo(): Promise<DisplayInfo>
  setFullScreen(value: boolean): Promise<boolean>
  isFullScreen(): Promise<boolean>
  setAlwaysOnTop(value: boolean): Promise<boolean>
  keepAwake(value: boolean): Promise<void>
  appInfo(): Promise<AppInfo>
  smokeOptions(): Promise<SmokeOptions | null>
  startupFile(): Promise<string | null>
  ready(): Promise<void>
  onCommand(handler: (command: AppCommand, payload?: unknown) => void): () => void

  /** Opens (or re-shows) the game-mode overlay window. Windows only for now. */
  overlayOpen(config: OverlayConfig): Promise<OverlayOpenResult>
  overlayUpdate(config: Partial<OverlayConfig>): Promise<void>
  overlayClose(): Promise<void>
  /** Fire-and-forget: pushes the current scene to the overlay window. */
  overlayPush(setup: OverlaySetup, frame: OverlayFrame): void
  onOverlayEvent(handler: (event: OverlayEvent) => void): () => void
  onGameCommand(handler: (command: GameCommand) => void): () => void
  /** Used by the overlay page itself to receive the scene. */
  onOverlaySetup(handler: (setup: OverlaySetup) => void): () => void
  onOverlayFrame(handler: (frame: OverlayFrame) => void): () => void

  /** Sheet-music OCR: which engines are installed on this machine. */
  omrStatus(): Promise<OmrEngineStatus[]>
  /** Pick one or more page images (a piece is usually 2–4 pages). */
  omrPickImage(): Promise<SheetImagePayload[] | null>
  /**
   * Turns dropped or pasted pages into real files on disk (the recognizer needs a path)
   * and returns them in the given order.
   */
  omrStageImages(inputs: SheetImageInput[]): Promise<SheetImagePayload[]>
  /** Absolute path of a dropped File, or '' when it has none (e.g. pasted from clipboard). */
  pathForFile(file: File): string
  /**
   * Pulls a score off a sheet-music page (each page image), saves a PDF next to the
   * library and returns the pages ready for recognition.
   */
  sheetImportFromUrl(pageUrl: string): Promise<SheetUrlImport>
  /** Plain text on the system clipboard, read in the main process (no typing required). */
  clipboardText(): Promise<string>

  /** Sound fonts the user has imported, newest state read straight off disk. */
  soundfontList(): Promise<SoundfontEntry[]>
  /** Opens a file picker for a `.sf2`; returns the chosen path, or null when cancelled. */
  soundfontPick(): Promise<string | null>
  soundfontImport(sourcePath: string): Promise<SoundfontEntry | null>
  soundfontRemove(id: string): Promise<void>
  /** Full bytes of one font, read on demand — these files run to hundreds of MB. */
  soundfontRead(id: string): Promise<Uint8Array | null>
  soundfontReveal(): Promise<string>
  /** Runs the recognizer; may take a minute. Returns MusicXML text. */
  omrRecognize(imagePath: string): Promise<OmrRecognizeResult>
  /** Opens an existing MusicXML / MXL file (pre-converted scores). */
  omrPickScoreFile(): Promise<ScoreFilePayload | null>
  /** Reads an existing MusicXML / MXL by path (used to restore the last session). */
  readScoreFile(absolutePath: string): Promise<ScoreFilePayload | null>
  /** Lets the user point at the Audiveris launcher or jar. */
  omrPickEngine(): Promise<string | null>

  /* Song library: everything imported or recognized, stored as plain .mid files. */
  libraryList(): Promise<LibraryEntry[]>
  libraryAdd(input: LibraryAddInput): Promise<LibraryEntry | null>
  libraryOpen(id: string): Promise<MidiFilePayload | null>
  /**
   * Overwrites a library file in place (used by 整理 to fix near-simultaneous onsets).
   * Pass the new note count / duration so the list does not keep stale numbers.
   */
  libraryWrite(
    id: string,
    data: Uint8Array,
    meta?: { noteCount?: number; durationSec?: number }
  ): Promise<LibraryEntry | null>
  libraryRemove(id: string): Promise<void>
  /** Records a rhythm-mode result; only a higher score replaces the stored best. */
  libraryRecordScore(id: string, score: number, rank: string): Promise<LibraryEntry | null>
  libraryRename(id: string, name: string): Promise<LibraryEntry | null>
  /** Asks for a folder and makes it the library (importing any .mid already in it). */
  libraryChoose(): Promise<LibrarySelection | null>
  /** Picks up .mid files that were added to the folder outside the app. */
  libraryScan(): Promise<LibraryEntry[]>
  /** Current folder path. */
  libraryPath(): Promise<string>
  /** Opens the library folder in the file manager; returns an error message or ''. */
  libraryReveal(): Promise<string>
}

declare global {
  interface Window {
    api: AppApi
  }
}
