import type { MidiFilePayload, Settings, SongData, TrackInfo, TrackSetting } from '../../../shared/types'

export type SettingsSection =
  | 'keyboard'
  | 'physical'
  | 'view'
  | 'practice'
  | 'input'
  | 'audio'
  | 'lights'
  | 'assist'
  | 'rhythm'

export interface AppActions {
  openFile(): void
  loadDemo(): void
  loadPayload(payload: MidiFilePayload, options?: { libraryId?: string }): Promise<void>
  loadMusicXml(name: string, musicXml: string, cachePath?: string): void
  loadParsedSong(name: string, parsed: { song: SongData; tracks: TrackInfo[] }, libraryId?: string): void
  openLibrarySong(id: string): void
  refreshLibrary(): void
  removeLibrarySong(id: string): void
  /** Aligns near-simultaneous note onsets in a library MIDI and writes it back in place. */
  tidyLibrarySong(id: string): void
  revealLibrary(): void
  chooseLibraryFolder(): void
  scanLibrary(): void
  togglePlay(): void
  restart(): void
  seek(time: number): void
  seekBy(delta: number): void
  skipGate(): void
  setLoopPoint(which: 'A' | 'B'): void
  clearLoop(): void
  setLoopRange(start: number, end: number): void
  jumpToBar(direction: -1 | 1): void
  nudgeKeyWidth(deltaPx: number): void
  setKeyWidth(px: number): void
  nudgeKeybedHeight(delta: number): void
  nudgeOffset(deltaPx: number): void
  setKeyboardPreset(id: string): void
  applyMonitorCalibration(): void
  fitKeyboardToWindow(): void
  toggleFullscreen(): void
  toggleImmersive(): void
  toggleSettings(): void
  toggleRuler(): void
  refreshMidi(): void
  selectMidiDevice(id: string | null): void
  refreshLightOutputs(): void
  selectLightOutput(id: string | null): void
  /** Rescan the MIDI outputs used for Local Control (muting the piano's own tone). */
  refreshLocalOutputs(): void
  selectLocalOutput(id: string | null): void
  testLights(): void
  toggleAssist(): void
  setTracks(next: TrackSetting[]): void
  previewSound(): void
  toggleMapping(): void
  selectMappingKey(midi: number): void
  moveMappingKey(delta: number): void
  setMappingAutoNext(value: boolean): void
  exitMapping(): void
  bindKeyTo(code: string, midi: number): void
  unbindMidi(midi: number): void
  resetKeyMap(): void
  clearKeyMap(): void
  shiftKeyMapOctave(delta: number): void
  captureShortcut(which: 'octaveDown' | 'octaveUp'): void
  setShortcut(which: 'octaveDown' | 'octaveUp', code: string): void
  showHelp(value: boolean): void
  openGameMode(): void
  exitGameMode(): void
  openSheetImport(): void
  openLibrary(): void
  notify(text: string): void
  patch<K extends SettingsSection>(section: K, values: Partial<Settings[K]>): void
  patchTop(values: Partial<Settings>): void
}
