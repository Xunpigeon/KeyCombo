import { contextBridge, ipcRenderer, webUtils } from 'electron'
import type {
  AppCommand,
  AppApi,
  AppInfo,
  GameCommand,
  LibraryAddInput,
  LibraryEntry,
  LibrarySelection,
  OmrEngineStatus,
  OmrRecognizeResult,
  OverlayConfig,
  OverlayEvent,
  OverlayFrame,
  SoundfontEntry,
  OverlayOpenResult,
  OverlaySetup,
  ScoreFilePayload,
  SheetImageInput,
  SheetUrlImport,
  SheetImagePayload,
  SmokeOptions
} from '../shared/api'
import type { PersistedState } from '../shared/settings'
import type { DisplayInfo, MidiFilePayload, Settings, WindowGeometry } from '../shared/types'

function subscribe<T>(channel: string, handler: (payload: T) => void): () => void {
  const listener = (_event: unknown, payload: T): void => handler(payload)
  ipcRenderer.on(channel, listener)
  return () => {
    ipcRenderer.removeListener(channel, listener)
  }
}

const api: AppApi = {
  openMidiFile: () => ipcRenderer.invoke('app:open-midi') as Promise<MidiFilePayload | null>,
  readMidiFile: (absolutePath: string) =>
    ipcRenderer.invoke('app:read-midi', absolutePath) as Promise<MidiFilePayload | null>,
  loadPersisted: () => ipcRenderer.invoke('state:load') as Promise<PersistedState>,
  saveSettings: (settings: Settings) => ipcRenderer.invoke('settings:save', settings) as Promise<void>,
  saveWindow: (geometry: WindowGeometry) => ipcRenderer.invoke('window:save', geometry) as Promise<void>,
  getDisplayInfo: () => ipcRenderer.invoke('display:info') as Promise<DisplayInfo>,
  setFullScreen: (value: boolean) => ipcRenderer.invoke('window:set-fullscreen', value) as Promise<boolean>,
  isFullScreen: () => ipcRenderer.invoke('window:is-fullscreen') as Promise<boolean>,
  setAlwaysOnTop: (value: boolean) => ipcRenderer.invoke('window:always-on-top', value) as Promise<boolean>,
  keepAwake: (value: boolean) => ipcRenderer.invoke('power:keep-awake', value) as Promise<void>,
  appInfo: () => ipcRenderer.invoke('app:info') as Promise<AppInfo>,
  smokeOptions: () => ipcRenderer.invoke('app:smoke-options') as Promise<SmokeOptions | null>,
  startupFile: () => ipcRenderer.invoke('app:startup-file') as Promise<string | null>,
  ready: () => ipcRenderer.invoke('app:ready') as Promise<void>,
  onCommand: (handler: (command: AppCommand, payload?: unknown) => void) => {
    const listener = (_event: unknown, command: AppCommand, payload?: unknown) => handler(command, payload)
    ipcRenderer.on('command', listener)
    return () => {
      ipcRenderer.removeListener('command', listener)
    }
  },
  overlayOpen: (config: OverlayConfig) => ipcRenderer.invoke('overlay:open', config) as Promise<OverlayOpenResult>,
  overlayUpdate: (config: Partial<OverlayConfig>) => ipcRenderer.invoke('overlay:update', config) as Promise<void>,
  overlayClose: () => ipcRenderer.invoke('overlay:close') as Promise<void>,
  overlayPush: (setup: OverlaySetup, frame: OverlayFrame) => {
    ipcRenderer.send('overlay:push', setup, frame)
  },
  onOverlayEvent: (handler: (event: OverlayEvent) => void) => subscribe<OverlayEvent>('overlay:event', handler),
  onGameCommand: (handler: (command: GameCommand) => void) => subscribe<GameCommand>('game:command', handler),
  onOverlaySetup: (handler: (setup: OverlaySetup) => void) => subscribe<OverlaySetup>('overlay:setup', handler),
  onOverlayFrame: (handler: (frame: OverlayFrame) => void) => subscribe<OverlayFrame>('overlay:frame', handler),
  omrStatus: () => ipcRenderer.invoke('omr:status') as Promise<OmrEngineStatus[]>,
  omrPickImage: () => ipcRenderer.invoke('omr:pick-image') as Promise<SheetImagePayload[] | null>,
  omrStageImages: (inputs: SheetImageInput[]) =>
    ipcRenderer.invoke('omr:stage-images', inputs) as Promise<SheetImagePayload[]>,
  pathForFile: (file: File) => {
    // Electron >= 32 removed File.path; webUtils knows the real path of a dropped file.
    try {
      return webUtils?.getPathForFile?.(file) ?? ''
    } catch {
      return ''
    }
  },
  omrRecognize: (imagePath: string) =>
    ipcRenderer.invoke('omr:recognize', imagePath) as Promise<OmrRecognizeResult>,
  omrPickScoreFile: () => ipcRenderer.invoke('omr:pick-score') as Promise<ScoreFilePayload | null>,
  readScoreFile: (absolutePath: string) =>
    ipcRenderer.invoke('omr:read-score', absolutePath) as Promise<ScoreFilePayload | null>,
  sheetImportFromUrl: (pageUrl: string) =>
    ipcRenderer.invoke('sheet:import-url', pageUrl) as Promise<SheetUrlImport>,
  libraryList: () => ipcRenderer.invoke('library:list') as Promise<LibraryEntry[]>,
  libraryAdd: (input: LibraryAddInput) =>
    ipcRenderer.invoke('library:add', input) as Promise<LibraryEntry | null>,
  libraryOpen: (id: string) => ipcRenderer.invoke('library:open', id) as Promise<MidiFilePayload | null>,
  libraryWrite: (id: string, data: Uint8Array, meta?: { noteCount?: number; durationSec?: number }) =>
    ipcRenderer.invoke('library:write', id, data, meta) as Promise<LibraryEntry | null>,
  libraryRemove: (id: string) => ipcRenderer.invoke('library:remove', id) as Promise<void>,
  libraryRecordScore: (id: string, score: number, rank: string) =>
    ipcRenderer.invoke('library:record-score', id, score, rank) as Promise<LibraryEntry | null>,
  libraryRename: (id: string, name: string) =>
    ipcRenderer.invoke('library:rename', id, name) as Promise<LibraryEntry | null>,
  libraryChoose: () => ipcRenderer.invoke('library:choose') as Promise<LibrarySelection | null>,
  libraryScan: () => ipcRenderer.invoke('library:scan') as Promise<LibraryEntry[]>,
  libraryPath: () => ipcRenderer.invoke('library:path') as Promise<string>,
  libraryReveal: () => ipcRenderer.invoke('library:reveal') as Promise<string>,
  omrPickEngine: () => ipcRenderer.invoke('omr:pick-engine') as Promise<string | null>,
  clipboardText: () => ipcRenderer.invoke('clipboard:read-text') as Promise<string>,

  soundfontList: () => ipcRenderer.invoke('soundfont:list') as Promise<SoundfontEntry[]>,
  soundfontPick: () => ipcRenderer.invoke('soundfont:pick') as Promise<string | null>,
  soundfontImport: (sourcePath: string) =>
    ipcRenderer.invoke('soundfont:import', sourcePath) as Promise<SoundfontEntry | null>,
  soundfontRemove: (id: string) => ipcRenderer.invoke('soundfont:remove', id) as Promise<void>,
  soundfontRead: (id: string) => ipcRenderer.invoke('soundfont:read', id) as Promise<Uint8Array | null>,
  soundfontReveal: () => ipcRenderer.invoke('soundfont:reveal') as Promise<string>
}

contextBridge.exposeInMainWorld('api', api)
