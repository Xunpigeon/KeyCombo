import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { MidiFilePayload, Settings, SongData, TrackInfo, TrackSetting } from '../../shared/types'
import type { LibraryEntry, SheetImageInput } from '../../shared/api'
import type { KeyboardLayout } from '../../shared/keyboard'
import { findPreset, noteName, whiteKeyCount } from '../../shared/keyboard'
import { pickKeyAt as pickKeyInLayout } from './core/hitTest'
import {
  DEFAULT_KEY_MAP,
  bindKey,
  buildKeyHints,
  codeForMidi,
  keyLabel,
  midiForKey,
  nextUnboundMidi,
  normalizeModifier,
  shiftOctaves
} from '../../shared/keymap'
import { Engine, type EngineConfig } from './core/engine'
import { NoteSynth } from './core/audio'
import { computeLayout, RollRenderer, type LayoutMetrics } from './core/renderer'
import { parseMidi, createDemoSong, type ParsedSong } from './core/song'
import { TIDY_TOLERANCE_SEC, tidyMidiBytes } from './core/tidy'
import { musicXmlToSong } from '../../shared/musicxml/parse'
import { attachKeyboard, createMidiInput, type MidiInput } from './core/input'
import {
  createLightOutput,
  lightMessage,
  planLightChanges,
  selectLights,
  COLOUR_PRIMARY,
  HANDSHAKE_MESSAGE,
  RESET_MESSAGE,
  type LightOutput
} from './core/lights'
import { AssistSession } from './core/assist'
import { RHYTHM_TIMING, RhythmSession } from './core/rhythm'
import { createLocalControl, type LocalControl } from './core/localControl'
import { SoundfontBank } from './core/soundfont'
import { emptyRhythm, makeTrackSettings, store, updateSettings, useStore } from './core/store'
import { Toolbar } from './ui/Toolbar'
import { SettingsPanel } from './ui/SettingsPanel'
import { HelpOverlay } from './ui/HelpOverlay'
import { GameModeScreen } from './ui/game/GameModeScreen'
import { SheetImport } from './ui/SheetImport'
import { LibraryDialog } from './ui/LibraryDialog'
import { RhythmOverlay, RhythmResultDialog } from './ui/RhythmOverlay'
import { Btn, Toggle } from './ui/Controls'
import type { AppActions, SettingsSection } from './ui/actions'

const HELP_SEEN_KEY = 'fallkeys.help.seen'

const MODIFIER_CODES = new Set([
  'ShiftLeft',
  'ShiftRight',
  'ControlLeft',
  'ControlRight',
  'AltLeft',
  'AltRight',
  'MetaLeft',
  'MetaRight',
  'CapsLock',
  'ContextMenu'
])

function pickKeyAt(metrics: LayoutMetrics, x: number, y: number): number | null {
  return pickKeyInLayout(metrics.layout, x, y, metrics.judgmentY, metrics.cssHeight)
}

function toBytes(data: unknown): Uint8Array {
  if (data instanceof Uint8Array) return data
  if (data instanceof ArrayBuffer) return new Uint8Array(data)
  const maybe = data as { data?: number[] } | null
  if (maybe && Array.isArray(maybe.data)) return new Uint8Array(maybe.data)
  return new Uint8Array(0)
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

export default function App(): ReactNode {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const engineRef = useRef<Engine | null>(null)
  if (!engineRef.current) engineRef.current = new Engine()
  const synthRef = useRef<NoteSynth | null>(null)
  if (!synthRef.current) synthRef.current = new NoteSynth()
  const keyHintsRef = useRef<Map<number, string>>(new Map())
  const rendererRef = useRef<RollRenderer | null>(null)
  const metricsRef = useRef<LayoutMetrics | null>(null)
  const hoverRef = useRef<number | null>(null)
  const toolbarHeightRef = useRef(48)
  const revealedRef = useRef(false)
  const midiRef = useRef<MidiInput | null>(null)
  const lightsRef = useRef<LightOutput | null>(null)
  /** 智能辅助演奏：输入键 ↔ 输出音高的对应关系（模块级实例，跨渲染保持）。 */
  const assistRef = useRef(new AssistSession())
  /** 音游模式：判定/连击/分数，只在非等待模式启用。 */
  const rhythmRef = useRef<RhythmSession | null>(null)
  if (!rhythmRef.current) rhythmRef.current = new RhythmSession()
  const popupSeqRef = useRef(0)
  const localControlRef = useRef<LocalControl | null>(null)
  /** Pitch -> colour currently glowing on the piano, so we only send real changes. */
  const litRef = useRef<Map<number, number>>(new Map())
  /** While a manual light test is running the render loop must not fight it. */
  const lightTestUntilRef = useRef(0)
  const lightTestTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const noticeTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const mousePressed = useRef<Set<number>>(new Set())
  const hideTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

  const [dragging, setDragging] = useState(false)
  const [sheetOpen, setSheetOpen] = useState(false)
  const [libraryOpen, setLibraryOpen] = useState(false)
  const [barVisible, setBarVisible] = useState(true)
  const [cursorHidden, setCursorHidden] = useState(false)
  const barVisibleRef = useRef(true)
  const toolbarWrapRef = useRef<HTMLDivElement | null>(null)

  const settings = useStore((state) => state.settings)
  const tracks = useStore((state) => state.tracks)
  const ui = useStore((state) => state.ui)
  const playback = useStore((state) => state.playback)
  const rhythm = useStore((state) => state.rhythm)
  const ready = useStore((state) => state.ready)

  const notify = useCallback((text: string) => {
    store.set((state) => ({ ui: { ...state.ui, notice: text } }))
    if (noticeTimer.current) clearTimeout(noticeTimer.current)
    noticeTimer.current = setTimeout(() => {
      store.set((state) => ({ ui: { ...state.ui, notice: null } }))
    }, 3400)
  }, [])

  const buildEngineConfig = useCallback((): EngineConfig => {
    const state = store.get()
    const s = state.settings
    return {
      // 辅助演奏在等待模式下用 gate 当目标；等待模式关掉时它进入自由模式（按时间窗口取目标），
      // 不再强制接管等待模式开关。
      waitMode: s.practice.waitMode,
      earlyWindowSec: s.practice.earlyWindowSec,
      chordMode: s.practice.chordMode,
      holdAdvances: s.practice.holdAdvances,
      speed: s.practice.speed,
      countInSec: s.practice.countInSec,
      loopEnabled: s.practice.loopEnabled,
      loopStart: s.practice.loopStart,
      loopEnd: s.practice.loopEnd,
      handFilter: s.practice.handFilter,
      outOfRange: s.view.outOfRange,
      firstMidi: s.keyboard.firstMidi,
      keyCount: s.keyboard.keyCount,
      trackVisible: state.tracks.map((track) => track.visible),
      trackHandOverride: state.tracks.map((track) => track.handOverride)
    }
  }, [])

  const rhythmIsActive = useCallback((): boolean => {
    const s = store.get().settings
    return s.rhythm.enabled && !s.practice.waitMode
  }, [])

  /** (Re)starts a scoring run from `startTime`; notes already past their window count as missed. */
  const resetRhythm = useCallback(
    (startTime?: number) => {
      const engine = engineRef.current!
      const session = rhythmRef.current!
      const active = rhythmIsActive()
      if (active) session.reset(engine, startTime ?? engine.time)
      else session.clear()
      const snapshot = session.snapshot()
      store.set((state) => ({
        rhythm: {
          ...emptyRhythm(),
          ...snapshot,
          active: active && snapshot.total > 0
        }
      }))
    },
    [rhythmIsActive]
  )

  const applySong = useCallback(
    (parsed: ParsedSong, options?: { keepTracks?: boolean }) => {
      const engine = engineRef.current!
      const fresh = makeTrackSettings(parsed.tracks)
      // Re-loading the same song after 整理 must not undo the user's per-track choices
      // (hidden tracks, hand overrides, colours), so carry them over when asked to.
      const previous = options?.keepTracks ? store.get().tracks : null
      const nextTracks = previous
        ? fresh.map((track) => {
            const old = previous.find((item) => item.index === track.index)
            return old
              ? { ...track, visible: old.visible, color: old.color, handOverride: old.handOverride }
              : track
          })
        : fresh
      engine.setSong(parsed.song)
      synthRef.current!.allNotesOff()
      synthRef.current!.resetPlayed(parsed.song.notes, 0)
      store.set({ song: parsed.song, trackInfos: parsed.tracks, tracks: nextTracks })
      engine.setConfig({
        ...buildEngineConfig(),
        trackVisible: nextTracks.map((track) => track.visible),
        trackHandOverride: nextTracks.map((track) => track.handOverride)
      })
      engine.seek(0)
      store.set({
        playback: {
          playing: false,
          time: 0,
          duration: parsed.song.duration,
          countIn: 0,
          atGate: false,
          waitingNotes: []
        }
      })
      resetRhythm(0)
    },
    [buildEngineConfig, resetRhythm]
  )

  const refreshLibrary = useCallback(async () => {
    const [entries, dir] = await Promise.all([
      window.api.libraryList().catch(() => [] as LibraryEntry[]),
      window.api.libraryPath().catch(() => '')
    ])
    store.set({ library: entries, libraryPath: dir })
  }, [])

  /** Called once when the song ends with 音游模式 active: show the result and save the best. */
  const finalizeRhythm = useCallback(() => {
    const session = rhythmRef.current!
    if (session.total <= 0) return
    const result = session.result()
    const state = store.get()
    const id = state.settings.session.lastSongId
    const entry = id ? state.library.find((item) => item.id === id) : undefined
    const newRecord =
      result.score > 0 &&
      (!entry || typeof entry.bestScore !== 'number' || result.score > entry.bestScore)
    store.set((s) => ({
      rhythm: {
        ...s.rhythm,
        ...session.snapshot(),
        result: { ...result, newRecord }
      }
    }))
    if (id && result.score > 0) {
      void window.api
        .libraryRecordScore(id, result.score, result.rank)
        .then((saved) => {
          if (saved) void refreshLibrary()
        })
        .catch(() => undefined)
    }
  }, [refreshLibrary])

  const loadPayload = useCallback(
    async (payload: MidiFilePayload, options?: { libraryId?: string }) => {
      try {
        const bytes = toBytes(payload.data)
        if (!bytes.length) {
          notify('这个文件读不出内容')
          return
        }
        const parsed = parseMidi(bytes, payload.name)
        if (!parsed.song.notes.length) {
          notify('这个 MIDI 文件里没有音符')
          return
        }
        applySong(parsed)

        if (options?.libraryId) {
          updateSettings((s) => ({
            ...s,
            session: { lastSongId: options.libraryId!, lastFile: null }
          }))
        } else {
          // Everything the user opens lands in the song library, so it can be reopened
          // from the list later and copied to another machine as plain .mid files.
          const entry = await window.api
            .libraryAdd({
              name: payload.name,
              kind: 'midi',
              data: bytes,
              sourcePath: payload.path || undefined,
              noteCount: parsed.song.notes.length,
              durationSec: parsed.song.duration,
              tracks: parsed.tracks.length
            })
            .catch(() => null)
          if (entry) {
            updateSettings((s) => ({ ...s, session: { lastSongId: entry.id, lastFile: null } }))
            void refreshLibrary()
          } else if (payload.path) {
            updateSettings((s) => ({
              ...s,
              session: { lastSongId: null, lastFile: { path: payload.path, name: payload.name, kind: 'midi' } }
            }))
          }
        }

        notify(`已载入「${payload.name}」：${parsed.song.notes.length} 个音符，${parsed.tracks.length} 条音轨`)
      } catch (error) {
        notify(`MIDI 解析失败：${(error as Error).message}`)
      }
    },
    [applySong, notify, refreshLibrary]
  )

  const actions = useMemo<AppActions>(() => {
    const patch = <K extends SettingsSection>(section: K, values: Partial<Settings[K]>): void => {
      updateSettings((s) => ({ ...s, [section]: { ...s[section], ...values } }) as typeof s)
    }
    return {
      openFile: () => {
        void window.api.openMidiFile().then((payload) => {
          if (payload) void loadPayload(payload)
        })
      },
      loadDemo: () => {
        try {
          applySong(createDemoSong())
          // The demo is not a library song: make sure a previous library id is not carried
          // over, or a rhythm result for the demo would be saved onto that other song.
          updateSettings((s) => ({ ...s, session: { lastSongId: null, lastFile: null } }))
          notify('已载入内置示例曲目')
        } catch (error) {
          notify(`示例曲目加载失败：${(error as Error).message}`)
        }
      },
      loadPayload,
      loadMusicXml: (name: string, musicXml: string, cachePath?: string) => {
        try {
          const parsed = musicXmlToSong(musicXml, name)
          if (!parsed.song.notes.length) {
            notify('这份乐谱里没有音符')
            return
          }
          applySong({ song: parsed.song, tracks: parsed.tracks })
          if (cachePath) {
            updateSettings((s) => ({
              ...s,
              session: { lastSongId: null, lastFile: { path: cachePath, name, kind: 'score' } }
            }))
          }
          const extra = parsed.warnings.length ? `（${parsed.warnings[0]}）` : ''
          notify(`已从乐谱载入「${name}」：${parsed.song.notes.length} 个音符${extra}`)
        } catch (problem) {
          notify(`乐谱解析失败：${(problem as Error).message}`)
        }
      },
      loadParsedSong: (name: string, parsed: { song: SongData; tracks: TrackInfo[] }, libraryId?: string) => {
        applySong({ song: parsed.song, tracks: parsed.tracks })
        updateSettings((s) => ({ ...s, session: { lastSongId: libraryId ?? null, lastFile: null } }))
        void refreshLibrary()
        notify(`已载入「${name}」：${parsed.song.notes.length} 个音符`)
      },
      openLibrarySong: (id: string) => {
        void (async () => {
          try {
            const payload = await window.api.libraryOpen(id)
            if (!payload) {
              notify('这个文件不在曲库文件夹里了（可能被移动或删掉了）。点「打开文件夹」看看，或者用 × 从曲库里移除')
              await refreshLibrary()
              return
            }
            await loadPayload(payload, { libraryId: id })
          } catch (error) {
            notify(`打开失败：${(error as Error).message}`)
          }
        })()
      },
      refreshLibrary: () => {
        void refreshLibrary()
      },
      removeLibrarySong: (id: string) => {
        void (async () => {
          await window.api.libraryRemove(id).catch(() => undefined)
          await refreshLibrary()
          notify('已从曲库移除（文件也一起删掉了）')
        })()
      },
      tidyLibrarySong: (id: string) => {
        void (async () => {
          const payload = await window.api.libraryOpen(id).catch(() => null)
          if (!payload) {
            notify('读不到这个文件（可能被移动或删掉了），先点「重新扫描」看看')
            await refreshLibrary()
            return
          }
          let tidied: ReturnType<typeof tidyMidiBytes>
          try {
            tidied = tidyMidiBytes(toBytes(payload.data))
          } catch (error) {
            notify(`整理失败：${(error as Error).message}`)
            return
          }
          if (tidied.moved === 0) {
            notify(
              `「${payload.name}」不需要整理：容差 ${Math.round(TIDY_TOLERANCE_SEC * 1000)} 毫秒内没有落点不齐的音符`
            )
            return
          }
          let parsed: ParsedSong
          try {
            parsed = parseMidi(tidied.data, payload.name)
          } catch (error) {
            notify(`整理结果解析失败，文件没有改动：${(error as Error).message}`)
            return
          }
          const saved = await window.api
            .libraryWrite(id, tidied.data, {
              noteCount: parsed.song.notes.length,
              durationSec: parsed.song.duration
            })
            .catch(() => null)
          if (!saved) {
            notify('整理结果写不回曲库，请检查曲库文件夹的写入权限')
            return
          }
          await refreshLibrary()
          // If the user is looking at this very song, refresh it in place so the fixed
          // timing is what they hear; keep their track choices instead of resetting them.
          const isCurrent = store.get().settings.session.lastSongId === id
          if (isCurrent) applySong(parsed, { keepTracks: true })
          notify(
            `已整理「${payload.name}」：对齐 ${tidied.moved} 个音符（${tidied.groups} 组）` +
              (isCurrent ? '，当前这首已重新载入' : '')
          )
        })()
      },
      revealLibrary: () => {
        void (async () => {
          const problem = await window.api.libraryReveal().catch((error) => String(error))
          if (problem) notify(`打不开文件夹：${problem}`)
        })()
      },
      chooseLibraryFolder: () => {
        void (async () => {
          const picked = await window.api.libraryChoose().catch(() => null)
          if (!picked) return
          // Keep the renderer's copy in sync: main already stored the folder, and the next
          // settings save from here would otherwise wipe it back to the default.
          updateSettings((s) => ({ ...s, library: { ...s.library, dir: picked.dir } }))
          store.set({ library: picked.entries, libraryPath: picked.dir })
          notify(
            picked.entries.length
              ? `曲库文件夹已设为：${picked.dir}（里面有 ${picked.entries.length} 首）`
              : `曲库文件夹已设为：${picked.dir}`
          )
        })()
      },
      scanLibrary: () => {
        void (async () => {
          const entries = await window.api.libraryScan().catch(() => [] as LibraryEntry[])
          store.set({ library: entries })
          notify(entries.length ? `曲库里现在有 ${entries.length} 首` : '这个文件夹里还没有 .mid 文件')
        })()
      },
      togglePlay: () => {
        const engine = engineRef.current!
        const atEnd = !engine.playing && engine.time >= engine.duration - 1e-3
        engine.toggle()
        if (atEnd) resetRhythm(0)
      },
      restart: () => {
        const engine = engineRef.current!
        engine.restart()
        resetRhythm(engine.time)
      },
      seek: (time: number) => {
        const engine = engineRef.current!
        engine.seek(time)
        resetRhythm(engine.time)
      },
      seekBy: (delta: number) => {
        const engine = engineRef.current!
        engine.seek(engine.time + delta)
        resetRhythm(engine.time)
      },
      skipGate: () => {
        engineRef.current!.skipGate()
      },
      jumpToBar: (direction: -1 | 1) => {
        const engine = engineRef.current!
        const song = engine.song
        if (!song) return
        const times = song.barTimes
        const target =
          direction === 1
            ? (times.find((t) => t > engine.time + 0.02) ?? engine.duration)
            : ([...times].reverse().find((t) => t < engine.time - 0.25) ?? 0)
        engine.seek(target)
        resetRhythm(engine.time)
      },
      setLoopPoint: (which) => {
        const time = engineRef.current!.time
        updateSettings((s) =>
          which === 'A'
            ? {
                ...s,
                practice: {
                  ...s.practice,
                  loopStart: time,
                  loopEnd: Math.max(s.practice.loopEnd, time + 0.3)
                }
              }
            : {
                ...s,
                practice: {
                  ...s.practice,
                  loopEnd: Math.max(time, s.practice.loopStart + 0.3)
                }
              }
        )
      },
      clearLoop: () => {
        patch('practice', { loopEnabled: false, loopStart: 0, loopEnd: 0 })
      },
      setLoopRange: (start: number, end: number) => {
        patch('practice', { loopStart: Math.min(start, end), loopEnd: Math.max(start, end) })
      },
      nudgeKeyWidth: (deltaPx: number) => {
        updateSettings((s) => ({
          ...s,
          keyboard: {
            ...s.keyboard,
            fitToWindow: false,
            whiteWidthPx: clamp(s.keyboard.whiteWidthPx + deltaPx, 4, 400)
          }
        }))
      },
      setKeyWidth: (px: number) => {
        updateSettings((s) => ({
          ...s,
          keyboard: { ...s.keyboard, fitToWindow: false, whiteWidthPx: clamp(px, 4, 400) }
        }))
      },
      nudgeKeybedHeight: (delta: number) => {
        updateSettings((s) => ({
          ...s,
          keyboard: { ...s.keyboard, keybedHeightPx: clamp(s.keyboard.keybedHeightPx + delta, 24, 1200) }
        }))
      },
      nudgeOffset: (deltaPx: number) => {
        updateSettings((s) => ({
          ...s,
          keyboard: { ...s.keyboard, originOffsetPx: clamp(s.keyboard.originOffsetPx + deltaPx, -20000, 20000) }
        }))
      },
      setKeyboardPreset: (id: string) => {
        const preset = findPreset(id)
        updateSettings((s) => ({
          ...s,
          keyboard: { ...s.keyboard, presetId: id, firstMidi: preset.firstMidi, keyCount: preset.keyCount },
          physical: { ...s.physical, whiteKeyMm: preset.whiteKeyMm }
        }))
      },
      applyMonitorCalibration: () => {
        const display = store.get().display
        const current = store.get().settings
        if (!display) {
          notify('拿不到显示器信息')
          return
        }
        const pxPerMm =
          Math.hypot(display.width, display.height) / Math.max(1, current.physical.monitorDiagonalIn * 25.4)
        const whiteWidthPx = clamp(pxPerMm * current.physical.whiteKeyMm, 4, 400)
        const whites = whiteKeyCount(current.keyboard.firstMidi, current.keyboard.keyCount)
        const totalWidth = whites * whiteWidthPx
        const originOffsetPx = Math.round((window.innerWidth - totalWidth) / 2)
        updateSettings((s) => ({
          ...s,
          keyboard: { ...s.keyboard, fitToWindow: false, whiteWidthPx, originOffsetPx },
          physical: { ...s.physical, pxPerMm }
        }))
        notify(
          `白键 ${whiteWidthPx.toFixed(1)}px · 琴键总宽 ${Math.round(totalWidth)}px ≈ ${Math.round(
            totalWidth / pxPerMm
          )}mm，请用直尺核对`
        )
      },
      fitKeyboardToWindow: () => {
        updateSettings((s) => ({
          ...s,
          keyboard: { ...s.keyboard, fitToWindow: true, originOffsetPx: 0 }
        }))
        notify('琴键已设为跟随窗口宽度：窗口怎么变，琴键都会铺满')
      },
      toggleFullscreen: () => {
        void window.api.isFullScreen().then((isFull) => window.api.setFullScreen(!isFull))
      },
      toggleImmersive: () => {
        const next = !store.get().ui.immersive
        store.set((state) => ({
          ui: { ...state.ui, immersive: next, showSettings: next ? false : state.ui.showSettings }
        }))
      },
      toggleSettings: () => {
        store.set((state) => ({ ui: { ...state.ui, showSettings: !state.ui.showSettings } }))
      },
      toggleRuler: () => {
        store.set((state) => ({ ui: { ...state.ui, ruler: !state.ui.ruler } }))
      },
      refreshMidi: () => {
        void midiRef.current?.refresh()
      },
      selectMidiDevice: (id: string | null) => {
        store.set((state) => ({ input: { ...state.input, selectedId: id } }))
        void midiRef.current?.select(id)
      },
      refreshLightOutputs: () => {
        void lightsRef.current?.refresh()
      },
      selectLightOutput: (id: string | null) => {
        void lightsRef.current?.select(id)
      },
      refreshLocalOutputs: () => {
        void localControlRef.current?.refresh()
      },
      selectLocalOutput: (id: string | null) => {
        // 写进设置，选择才会被记住；下面的 effect 会把新设备应用到 localControl 上。
        updateSettings((s) => ({ ...s, assist: { ...s.assist, outputId: id ?? '' } }))
      },
      testLights: () => {
        const output = lightsRef.current
        if (!output) {
          notify('请先打开「琴键灯光」，灯光才会连到琴上')
          return
        }
        if (lightTestTimer.current) clearTimeout(lightTestTimer.current)
        lightTestUntilRef.current = performance.now() + 3400
        // The output queues this behind the handshake, which this piano needs to see first.
        output.send([
          HANDSHAKE_MESSAGE,
          ...[60, 64, 67, 72].map((note) => lightMessage(note, true, COLOUR_PRIMARY))
        ])
        lightTestTimer.current = setTimeout(() => {
          output.send([RESET_MESSAGE])
          litRef.current = new Map()
        }, 2400)
        notify('已发送测试灯光：C-E-G-C 四个键')
      },
      toggleAssist: () => {
        const next = !store.get().settings.assist.enabled
        updateSettings((s) => ({ ...s, assist: { ...s.assist, enabled: next } }))
        notify(
          next
            ? '智能辅助演奏：开 —— 按任意琴键都能发出谱面该弹的音，节奏由你掌握'
            : '智能辅助演奏：关 —— 已恢复普通演奏模式'
        )
      },
      setTracks: (next: TrackSetting[]) => {
        store.set({ tracks: next })
      },
      previewSound: () => {
        synthRef.current!.preview(60)
      },
      toggleMapping: () => {
        const state = store.get()
        if (state.ui.mapping) {
          store.set((s) => ({ ui: { ...s.ui, mapping: false, learningMidi: null } }))
          return
        }
        const first = state.settings.keyboard.firstMidi
        const last = first + state.settings.keyboard.keyCount - 1
        const target = nextUnboundMidi(state.settings.input.keyMap, first, first, last, { skipBlack: true }) ?? first
        store.set((s) => ({
          ui: { ...s.ui, mapping: true, learningMidi: target, showSettings: false }
        }))
        notify('键盘映射：点琴键选中，再按电脑键盘上的键（Esc 退出）')
      },
      selectMappingKey: (midi: number) => {
        store.set((s) => ({ ui: { ...s.ui, mapping: true, learningMidi: midi } }))
      },
      moveMappingKey: (delta: number) => {
        const state = store.get()
        if (state.ui.learningMidi === null) return
        const first = state.settings.keyboard.firstMidi
        const last = first + state.settings.keyboard.keyCount - 1
        let next = state.ui.learningMidi + delta
        if (next < first) next = last
        if (next > last) next = first
        store.set((s) => ({ ui: { ...s.ui, learningMidi: next } }))
      },
      setMappingAutoNext: (value: boolean) => {
        store.set((s) => ({ ui: { ...s.ui, mappingAutoNext: value } }))
      },
      exitMapping: () => {
        store.set((s) => ({ ui: { ...s.ui, mapping: false, learningMidi: null } }))
      },
      bindKeyTo: (code: string, midi: number) => {
        const state = store.get()
        const keyMap = bindKey(state.settings.input.keyMap, code, midi)
        updateSettings((s) => ({ ...s, input: { ...s.input, keyMap } }))
        const audio = state.settings.audio
        if (audio.enabled && audio.playInput) synthRef.current!.noteOn(midi, 0.85)
        if (state.ui.mapping && state.ui.mappingAutoNext) {
          const first = state.settings.keyboard.firstMidi
          const last = first + state.settings.keyboard.keyCount - 1
          // Walk the white keys: black ones are a detour while mapping.
          const next =
            nextUnboundMidi(state.settings.input.keyMap, midi + 1, first, last, { skipBlack: true }) ??
            Math.min(last, midi + 1)
          store.set((s) => ({ ui: { ...s.ui, learningMidi: next } }))
        }
      },
      unbindMidi: (midi: number) => {
        updateSettings((s) => ({
          ...s,
          input: { ...s.input, keyMap: s.input.keyMap.filter((binding) => binding.midi !== midi) }
        }))
      },
      resetKeyMap: () => {
        patch('input', { keyMap: DEFAULT_KEY_MAP })
        notify('已恢复默认键位：A S D F G H J K L ; 为白键，W E T Y U O P 为黑键')
      },
      clearKeyMap: () => {
        patch('input', { keyMap: [] })
        notify('已清空所有键位绑定')
      },
      shiftKeyMapOctave: (delta: number) => {
        const next = shiftOctaves(store.get().settings.input.keyMap, delta)
        if (!next) {
          notify('已经到了音域边缘，没法再整体移八度')
          return
        }
        patch('input', { keyMap: next })
        notify(`键位整体${delta > 0 ? '升' : '降'}了一个八度`)
      },
      captureShortcut: (which) => {
        store.set((s) => ({ ui: { ...s.ui, captureShortcut: which } }))
      },
      setShortcut: (which, code) => {
        updateSettings((s) => ({
          ...s,
          input: { ...s.input, shortcuts: { ...s.input.shortcuts, [which]: code } }
        }))
        store.set((s) => ({ ui: { ...s.ui, captureShortcut: null } }))
        const boundTo = midiForKey(store.get().settings.input.keyMap, code)
        if (boundTo !== null) {
          notify(`${keyLabel(code)} 已经绑定到 ${noteName(boundTo)}；琴键绑定优先，这个快捷键会失效`)
        } else {
          notify(`快捷键已设为 ${keyLabel(code)}`)
        }
      },
      showHelp: (value: boolean) => {
        store.set((state) => ({ ui: { ...state.ui, showHelp: value } }))
        if (!value) localStorage.setItem(HELP_SEEN_KEY, '1')
      },
      openGameMode: () => {
        engineRef.current!.pause()
        store.set((state) => ({ ui: { ...state.ui, screen: 'game', showSettings: false } }))
      },
      exitGameMode: () => {
        store.set((state) => ({ ui: { ...state.ui, screen: 'player' } }))
      },
      openSheetImport: () => setSheetOpen(true),
      openLibrary: () => setLibraryOpen(true),
      notify,
      patch,
      patchTop: (values) => {
        updateSettings((s) => ({ ...s, ...values }))
      }
    }
  }, [applySong, loadPayload, notify, resetRhythm])

  // engine configuration follows settings
  useEffect(() => {
    engineRef.current!.setConfig(buildEngineConfig())
  }, [settings, tracks, buildEngineConfig])

  // 音游会话依赖引擎的「可弹音符」分组；这些设置一改（或重新载入曲目）就重开一局。
  useEffect(() => {
    resetRhythm()
  }, [
    settings.rhythm.enabled,
    settings.practice.waitMode,
    settings.practice.handFilter,
    settings.view.outOfRange,
    settings.keyboard.firstMidi,
    settings.keyboard.keyCount,
    tracks,
    resetRhythm
  ])

  // bootstrap: persisted state, display info, MIDI, startup file
  useEffect(() => {
    let cancelled = false
    const boot = async (): Promise<void> => {
      const api = window.api
      const persisted = await api.loadPersisted()
      const display = await api.getDisplayInfo().catch(() => null)
      const appInfo = await api.appInfo().catch(() => null)
      if (cancelled) return
      const normalized = persisted.settings
      // The key width follows the window by default, so a first launch on any screen
      // already looks right without touching a single setting.
      store.set({
        settings: normalized,
        display,
        appInfo: appInfo
          ? {
              version: appInfo.version,
              platform: appInfo.platform,
              electron: appInfo.electron,
              shortcuts: appInfo.shortcuts
            }
          : null,
        ready: true,
        ui: { ...store.get().ui, showHelp: localStorage.getItem(HELP_SEEN_KEY) === null }
      })

      const startupPath = await api.startupFile().catch(() => null)
      let opened = false
      if (startupPath) {
        const payload = await api.readMidiFile(startupPath).catch(() => null)
        if (payload) {
          await actions.loadPayload(payload)
          opened = true
        }
      }
      // No file on the command line: reopen whatever was open last time.
      if (!opened) {
        const lastId = normalized.session.lastSongId
        if (lastId) {
          const payload = await api.libraryOpen(lastId).catch(() => null)
          if (payload) {
            await actions.loadPayload(payload, { libraryId: lastId })
            opened = true
          }
        }
      }
      if (!opened) {
        const last = normalized.session.lastFile
        if (last) {
          if (last.kind === 'midi') {
            const payload = await api.readMidiFile(last.path).catch(() => null)
            if (payload) {
              await actions.loadPayload(payload)
              opened = true
            }
          } else {
            const score = await api.readScoreFile(last.path).catch(() => null)
            if (score) {
              actions.loadMusicXml(score.name || last.name, score.musicXml, last.path)
              opened = true
            }
          }
        }
      }
      if (cancelled) return
      if (!opened) actions.loadDemo()
      actions.refreshLibrary()
      await api.ready().catch(() => undefined)
    }
    void boot()
    return () => {
      cancelled = true
    }
  }, [actions])

  // persist settings
  useEffect(() => {
    if (!ready) return
    const timer = setTimeout(() => {
      void window.api.saveSettings(settings)
    }, 350)
    return () => clearTimeout(timer)
  }, [settings, ready])

  // Every note source (MIDI piano, computer keyboard, on-screen keys) goes through these two,
  // so playing a key always does the same thing: feed the engine and, optionally, make sound.
  const handleNoteOn = useCallback((midi: number, velocity = 0.85) => {
    const state = store.get()
    const engine = engineRef.current!

    // 音游模式：只在非等待模式下判定，而且必须在歌曲正在播放时（暂停/结算时不记分）。
    const rhythmOn =
      state.settings.rhythm.enabled &&
      !state.settings.practice.waitMode &&
      state.ui.screen !== 'game' &&
      engine.playing &&
      engine.countInRemaining <= 0 &&
      !state.rhythm.result
    if (rhythmOn) {
      const outcome = rhythmRef.current!.press(engine.time, midi, state.settings.assist.enabled)
      if (outcome.judged.length || outcome.broken) {
        const previousCombo = store.get().rhythm.combo
        const kind = outcome.judged[0]?.judgement
        const now = performance.now()
        store.set((s) => {
          let popups = s.rhythm.popups
          if (kind) {
            const label = kind === 'excellent' ? 'Excellent' : kind === 'great' ? 'Great' : 'Good'
            // Chord keys land within a few milliseconds: merge same-label popups into one so
            // they do not pile up on top of each other under the combo counter.
            const recentSame = popups.find(
              (popup) => popup.label === label && now - popup.at < 180
            )
            const fresh = recentSame ? popups.filter((popup) => popup.id !== recentSame.id) : popups
            const recentOthers = fresh.filter((popup) => now - popup.at < 260)
            const dx =
              recentSame?.dx ??
              (recentOthers.length === 0
                ? 0
                : (recentOthers.length % 2 === 1 ? -1 : 1) *
                  Math.ceil(recentOthers.length / 2) *
                  230)
            const seq = ++popupSeqRef.current
            popups = [
              ...fresh,
              {
                id: seq,
                kind,
                label,
                dx,
                tilt: ((seq * 37) % 25) - 12,
                at: now
              }
            ].slice(-32)
          }
          return {
            rhythm: {
              ...s.rhythm,
              ...rhythmRef.current!.snapshot(),
              popups,
              breakPulse:
                outcome.broken && previousCombo > 0 ? s.rhythm.breakPulse + 1 : s.rhythm.breakPulse,
              active: true
            }
          }
        })
      }
    }

    // 智能辅助演奏模式：按下哪个键只用来「选中」谱面目标，发出的永远是谱面音高。
    // 等待模式下目标来自冻结的 gate；自由模式下由时钟 + 时间窗口决定当前组。
    if (state.settings.assist.enabled) {
      const wait = engine.config.waitMode
      // 音游模式开着时，辅助发声也用同一套 Good 判定窗，避免「判定已经断了但还在响」。
      const rhythmTimed = state.settings.rhythm.enabled && !wait
      const freeGroup = wait
        ? null
        : engine.freeAssistGroup(
            engine.time,
            rhythmTimed ? RHYTHM_TIMING.good : undefined,
            rhythmTimed ? RHYTHM_TIMING.good : undefined
          )
      const targets = wait
        ? engine.gateNotes.map((index) => engine.effMidi[index])
        : (freeGroup?.notes ?? []).map((index) => engine.effMidi[index])
      const { start, advanced } = assistRef.current.press(midi, targets)
      for (const pitch of start) synthRef.current!.noteOn(pitch, velocity, { hold: true })
      if (advanced && wait) {
        engine.skipGate()
        // 这一组已经过了，覆盖记录不能带到下一组去。
        assistRef.current.newChord()
      }
      return
    }

    engine.press(midi)
    const audio = state.settings.audio
    if (audio.enabled && audio.playInput) synthRef.current!.noteOn(midi, velocity, { hold: true })
  }, [])

  const handleNoteOff = useCallback((midi: number) => {
    if (store.get().settings.assist.enabled) {
      for (const pitch of assistRef.current.release(midi)) synthRef.current!.noteOff(pitch)
      return
    }
    engineRef.current!.release(midi)
    synthRef.current!.noteOff(midi)
  }, [])

  const handleCapture = useCallback(
    (code: string): boolean => {
      const state = store.get()
      if (state.ui.screen === 'game') return false

      // 1. a shortcuts-editor row is waiting for a key
      if (state.ui.captureShortcut !== null) {
        if (code === 'Escape') {
          store.set((s) => ({ ui: { ...s.ui, captureShortcut: null } }))
          return true
        }
        if (MODIFIER_CODES.has(code)) return true
        actions.setShortcut(state.ui.captureShortcut, code)
        return true
      }

      // 2. key-mapping mode: the next key press binds to the selected piano key
      if (!state.ui.mapping) return false
      if (code === 'Escape') {
        actions.exitMapping()
        return true
      }
      if (code === 'ArrowLeft') {
        actions.moveMappingKey(-1)
        return true
      }
      if (code === 'ArrowRight') {
        actions.moveMappingKey(1)
        return true
      }
      if (MODIFIER_CODES.has(code)) return true
      const target = state.ui.learningMidi
      if (target === null) return true
      actions.bindKeyTo(code, target)
      return true
    },
    [actions]
  )

  const handleShortcut = useCallback(
    (event: KeyboardEvent): boolean => {
      const state = store.get()
      if (state.ui.screen === 'game') return false
      const repeat = event.repeat
      switch (event.key) {
        case ' ':
          if (!repeat) actions.togglePlay()
          return true
        case 'Tab':
          if (!repeat) actions.skipGate()
          return true
        case 'Escape':
          if (!repeat) {
            if (state.ui.showHelp) actions.showHelp(false)
            else if (state.ui.mapping) actions.exitMapping()
            else if (state.ui.showSettings) actions.toggleSettings()
            else if (state.ui.immersive) actions.toggleImmersive()
          }
          return true
        case 'ArrowLeft':
          actions.seekBy(event.shiftKey ? -10 : -2)
          return true
        case 'ArrowRight':
          actions.seekBy(event.shiftKey ? 10 : 2)
          return true
        case 'ArrowUp':
          actions.patch('practice', { speed: clamp(state.settings.practice.speed + 0.05, 0.1, 2) })
          return true
        case 'ArrowDown':
          actions.patch('practice', { speed: clamp(state.settings.practice.speed - 0.05, 0.1, 2) })
          return true
        default:
          break
      }
      const { octaveDown, octaveUp } = state.settings.input.shortcuts
      // Checked before the modifier guard below: the default shortcuts *are* modifiers.
      const pressed = normalizeModifier(event.code)
      if (pressed === normalizeModifier(octaveDown)) {
        actions.shiftKeyMapOctave(-1)
        return true
      }
      if (pressed === normalizeModifier(octaveUp)) {
        actions.shiftKeyMapOctave(1)
        return true
      }
      if (event.metaKey || event.ctrlKey || event.altKey) return false
      switch (event.code) {
        case 'KeyR':
          actions.restart()
          return true
        case 'KeyW':
          // 辅助模式下等待模式由它接管，手动切换没有意义。
          if (!state.settings.assist.enabled) {
            actions.patch('practice', { waitMode: !state.settings.practice.waitMode })
          }
          return true
        case 'KeyM':
          actions.toggleAssist()
          return true
        case 'KeyI':
          actions.toggleImmersive()
          return true
        case 'KeyH':
          store.set((s) => ({ ui: { ...s.ui, showToolbar: !s.ui.showToolbar } }))
          return true
        case 'KeyB':
          actions.jumpToBar(event.shiftKey ? -1 : 1)
          return true
        case 'BracketLeft':
          actions.setLoopPoint('A')
          return true
        case 'BracketRight':
          actions.setLoopPoint('B')
          return true
        default:
          return false
      }
    },
    [actions]
  )

  // MIDI input
  useEffect(() => {
    const input = createMidiInput({
      onNoteOn: (midi, velocity) => {
        handleNoteOn(midi, velocity)
        store.set((state) => ({
          input: {
            ...state.input,
            lastEvent: `${noteName(midi)} 按下 (${midi}) 力度 ${Math.round(velocity * 127)}`
          }
        }))
      },
      onNoteOff: (midi) => {
        handleNoteOff(midi)
      },
      onDevices: (devices) => {
        store.set((state) => ({ input: { ...state.input, devices } }))
      },
      onStatus: (status) => {
        store.set((state) => ({ input: { ...state.input, status } }))
      },
      onLog: (line) => {
        store.set((state) => ({ input: { ...state.input, log: [...state.input.log, line].slice(-160) } }))
      }
    })
    midiRef.current = input
    void input.refresh()
    return () => {
      input.dispose()
      midiRef.current = null
    }
  }, [handleNoteOff, handleNoteOn])

  // Piano key lights: a dedicated Web MIDI output that drives the LEDs over SysEx.
  // Only opened while the feature is on, so the sysex permission is never requested
  // for people who do not own a light-up piano.
  useEffect(() => {
    if (!settings.lights.enabled) {
      litRef.current = new Map()
      return
    }
    const output = createLightOutput({
      onDevices: (lightOutputs) => {
        store.set((state) => ({ input: { ...state.input, lightOutputs } }))
      },
      onStatus: (lightStatus) => {
        store.set((state) => ({ input: { ...state.input, lightStatus } }))
      },
      onLog: (line) => {
        store.set((state) => ({ input: { ...state.input, lightLog: [...state.input.lightLog, line].slice(-80) } }))
      }
    })
    lightsRef.current = output
    void output.refresh()
    return () => {
      output.dispose()
      lightsRef.current = null
      litRef.current = new Map()
    }
  }, [settings.lights.enabled])

  // Re-target the light output when the chosen device changes.
  useEffect(() => {
    if (!settings.lights.enabled) return
    void lightsRef.current?.select(settings.lights.outputId || null)
  }, [settings.lights.enabled, settings.lights.outputId])

  // 智能辅助演奏模式的生命周期：进入时打开声音（否则这个模式完全没声）、
  // 需要时关掉琴内音源；退出时把这一切原样恢复，不留任何残留状态。
  useEffect(() => {
    if (!settings.assist.enabled) {
      // Turning the mode off: silence anything it was still holding.
      for (const pitch of assistRef.current.reset()) synthRef.current!.noteOff(pitch)
      localControlRef.current?.restore()
      return
    }

    // The mode is pointless without sound, so make sure it is on once, visibly.
    if (!store.get().settings.audio.enabled) {
      updateSettings((s) => ({
        ...s,
        audio: { ...s.audio, enabled: true, playInput: true }
      }))
    }

    if (!settings.assist.muteLocal) {
      localControlRef.current?.restore()
      return
    }
    if (localControlRef.current) {
      localControlRef.current.mute()
      return
    }
    const output = createLocalControl(
      {
        onDevices: (localOutputs) => store.set((state) => ({ input: { ...state.input, localOutputs } })),
        onStatus: (localStatus) => store.set((state) => ({ input: { ...state.input, localStatus } })),
        onLog: (line) =>
          store.set((state) => ({ input: { ...state.input, localLog: [...state.input.localLog, line].slice(-80) } }))
      },
      // 建的时候就带上当前选定的输出，避免「先建后选」的时序问题。
      store.get().settings.assist.outputId || null
    )
    localControlRef.current = output
    void output.refresh().then(() => output.mute())
  }, [settings.assist.enabled, settings.assist.muteLocal])

  // Switching between wait and free assist changes what the "current target" means; drop
  // the accumulated chord state so progress from one mode never leaks into the other.
  useEffect(() => {
    if (!settings.assist.enabled) return
    for (const pitch of assistRef.current.reset()) synthRef.current!.noteOff(pitch)
  }, [settings.assist.enabled, settings.practice.waitMode])

  // 琴内发声（CC122）走自己的输出选择：一台电脑上常常有多个 MIDI 输出
  // （IAC 驱动、灯光控制器……），发到第一个不等于发到琴上，那样琴根本不会被静音。
  useEffect(() => {
    if (!settings.assist.enabled || !settings.assist.muteLocal) return
    localControlRef.current?.select(settings.assist.outputId || null)
  }, [settings.assist.enabled, settings.assist.muteLocal, settings.assist.outputId])

  // 采样音源：设置里选中哪个就加载哪个。解析上百 MB 的 SF2 会占用渲染线程一两秒，
  // 所以状态先写出去让界面有反馈；任何失败都退回内置合成器，绝不至于没声音。
  useEffect(() => {
    const id = settings.audio.soundfontId
    let cancelled = false
    const synth = synthRef.current!

    if (!id) {
      synth.setSoundfont(null)
      store.set({ soundfont: { status: '未加载音源，使用内置合成器', loading: false } })
      return
    }

    store.set({ soundfont: { status: `正在加载音源「${id}」…`, loading: true } })
    void (async () => {
      try {
        const bytes = await window.api.soundfontRead(id)
        if (cancelled) return
        if (!bytes || !bytes.length) throw new Error('音源文件读不出来，可能已经被删掉了')
        const bank = SoundfontBank.parse(bytes, id)
        if (cancelled) return
        synth.setSoundfont(bank)
        store.set({
          soundfont: {
            status: `音源：${bank.presetName}（${bank.sampleCount} 个采样，${bank.keyRange.lo}–${bank.keyRange.hi} 键）`,
            loading: false
          }
        })
      } catch (error) {
        if (cancelled) return
        synth.setSoundfont(null)
        store.set({
          soundfont: { status: `音源加载失败，已退回内置合成器：${(error as Error).message}`, loading: false }
        })
      }
    })()
    return () => {
      cancelled = true
    }
  }, [settings.audio.soundfontId])

  // Never leave the piano muted once the app is gone.
  useEffect(
    () => () => {
      localControlRef.current?.dispose()
      localControlRef.current = null
    },
    []
  )

  useEffect(
    () => () => {
      if (lightTestTimer.current) clearTimeout(lightTestTimer.current)
    },
    []
  )

  // sound settings follow the audio section of the settings
  useEffect(() => {
    const synth = synthRef.current!
    synth.setTimbre(settings.audio.timbre)
    synth.setVolume(settings.audio.volume)
    synth.setEnabled(settings.audio.enabled)
    return () => {
      if (!settings.audio.enabled) synth.allNotesOff()
    }
  }, [settings.audio])

  // Chromium only lets audio start after a user gesture
  useEffect(() => {
    const resume = (): void => synthRef.current!.resume()
    window.addEventListener('pointerdown', resume)
    window.addEventListener('keydown', resume)
    return () => {
      window.removeEventListener('pointerdown', resume)
      window.removeEventListener('keydown', resume)
    }
  }, [])

  // MIDI note -> computer key label, for the hints drawn on the falling notes
  useEffect(() => {
    keyHintsRef.current = buildKeyHints(settings.input.keyMap)
  }, [settings.input.keyMap])

  // computer keyboard: bound keys play notes, everything else is an app shortcut
  useEffect(() => {
    return attachKeyboard({
      playEnabled: () =>
        store.get().ui.screen === 'player' &&
        store.get().settings.input.computerKeyboard &&
        store.get().ui.learningMidi === null,
      resolve: (code) => midiForKey(store.get().settings.input.keyMap, code),
      onNoteOn: (midi, velocity) => handleNoteOn(midi, velocity),
      onNoteOff: (midi) => handleNoteOff(midi),
      onCapture: handleCapture,
      onShortcut: handleShortcut
    })
  }, [handleCapture, handleNoteOff, handleNoteOn, handleShortcut])

  // immersive auto-hide toolbar + idle cursor
  useEffect(() => {
    const onMove = (event: MouseEvent) => {
      setCursorHidden(false)
      if (hideTimer.current) clearTimeout(hideTimer.current)
      const immersive = store.get().ui.immersive
      if (immersive) {
        const near = event.clientY < 96
        revealedRef.current = near
        barVisibleRef.current = near
        setBarVisible(near)
        if (near) return
      } else {
        barVisibleRef.current = store.get().ui.showToolbar
        setBarVisible(store.get().ui.showToolbar)
      }
      hideTimer.current = setTimeout(() => {
        if (store.get().ui.immersive) {
          revealedRef.current = false
          barVisibleRef.current = false
          setBarVisible(false)
          setCursorHidden(true)
        }
      }, 2600)
    }
    window.addEventListener('mousemove', onMove)
    return () => {
      window.removeEventListener('mousemove', onMove)
      if (hideTimer.current) clearTimeout(hideTimer.current)
    }
  }, [])

  // drag & drop anywhere: a .mid plays, sheet images/PDFs open the recognizer
  useEffect(() => {
    const isMidi = (name: string): boolean => /\.(mid|midi|kar|rmi)$/i.test(name)
    const isSheet = (file: File): boolean =>
      /\.(png|jpe?g|bmp|tiff?|webp|pdf)$/i.test(file.name) || file.type.startsWith('image/')

    const hasFiles = (event: DragEvent): boolean =>
      Array.from(event.dataTransfer?.types ?? []).includes('Files')

    const onDragOver = (event: DragEvent) => {
      if (!hasFiles(event)) return
      event.preventDefault()
      setDragging(true)
    }
    const clearDrag = () => setDragging(false)
    const onDragLeave = (event: DragEvent) => {
      // relatedTarget is null when the pointer really left the window.
      if (event.relatedTarget === null) setDragging(false)
    }

    const stageSheets = async (files: File[]): Promise<void> => {
      const inputs: SheetImageInput[] = []
      for (const file of files) {
        const path = window.api.pathForFile(file)
        if (path) inputs.push({ name: file.name, path })
        else inputs.push({ name: file.name, data: new Uint8Array(await file.arrayBuffer()) })
      }
      const staged = await window.api.omrStageImages(inputs).catch(() => [])
      if (!staged.length) {
        notify('这些文件没法识别（支持 png / jpg / bmp / tif / webp / pdf）')
        return
      }
      store.set((state) => ({ ui: { ...state.ui, sheetInbox: staged } }))
      setSheetOpen(true)
    }

    const onDrop = (event: DragEvent) => {
      event.preventDefault()
      setDragging(false)
      const files = Array.from(event.dataTransfer?.files ?? [])
      if (!files.length) return

      const sheets = files.filter((file) => !isMidi(file.name) && isSheet(file))
      if (sheets.length) {
        // Sheets win: a mixed drop would otherwise load a song and open a dialog at once.
        void stageSheets(sheets)
        return
      }
      const midi = files.find((file) => isMidi(file.name))
      if (midi) {
        void midi
          .arrayBuffer()
          .then((buffer) => void loadPayload({ name: midi.name, path: '', data: new Uint8Array(buffer) }))
        return
      }
      notify('只认识 .mid / .midi 音乐文件，以及五线谱图片（png / jpg / pdf…）')
    }

    window.addEventListener('dragover', onDragOver)
    window.addEventListener('dragleave', onDragLeave)
    window.addEventListener('drop', onDrop)
    window.addEventListener('dragend', clearDrag)
    window.addEventListener('blur', clearDrag)
    return () => {
      window.removeEventListener('dragover', onDragOver)
      window.removeEventListener('dragleave', onDragLeave)
      window.removeEventListener('drop', onDrop)
      window.removeEventListener('dragend', clearDrag)
      window.removeEventListener('blur', clearDrag)
    }
  }, [loadPayload, notify])

  // main menu / accelerators from the main process
  useEffect(() => {
    return window.api.onCommand((command, payload) => {
      switch (command) {
        case 'open-file': {
          const path = (payload as { path?: string } | undefined)?.path
          if (path) {
            void window.api.readMidiFile(path).then((result) => {
              if (result) void loadPayload(result)
            })
          } else {
            actions.openFile()
          }
          break
        }
        case 'play-pause':
          actions.togglePlay()
          break
        case 'restart':
          actions.restart()
          break
        case 'toggle-fullscreen':
          actions.toggleFullscreen()
          break
        case 'toggle-settings':
          actions.toggleSettings()
          break
        case 'toggle-immersive':
          actions.toggleImmersive()
          break
        case 'toggle-help':
          actions.showHelp(!store.get().ui.showHelp)
          break
        case 'seek-forward':
          actions.seekBy(2)
          break
        case 'seek-back':
          actions.seekBy(-2)
          break
        case 'smoke-setup': {
          const options = payload as { demo: boolean; time: number; waitMode?: boolean } | undefined
          if (!options) break
          if (options.demo) actions.loadDemo()
          const engine = engineRef.current!
          if (options.waitMode) {
            updateSettings((s) => ({ ...s, practice: { ...s.practice, waitMode: true } }))
          }
          const song = store.get().song
          if (song) {
            const target = options.time
            const note = song.notes.find((n) => n.time >= target) ?? song.notes[song.notes.length - 1]
            engine.seek(note ? note.time : target)
          }
          engine.pause()
          break
        }
        default:
          break
      }
    })
  }, [actions, loadPayload])

  // keep the screen awake while playing
  useEffect(() => {
    void window.api.keepAwake(playback.playing)
  }, [playback.playing])

  // render loop
  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const renderer = new RollRenderer(canvas)
    rendererRef.current = renderer
    let raf = 0
    let last = performance.now()
    let lastMirror = 0

    const frame = (now: number): void => {
      const dt = Math.min(0.06, (now - last) / 1000)
      last = now
      const engine = engineRef.current!
      const state = store.get()
      if (state.ui.screen === 'game') {
        // Game mode has its own clock; park the lights instead of freezing them mid-chord.
        if (litRef.current.size) {
          litRef.current = new Map()
          lightsRef.current?.send([RESET_MESSAGE])
        }
        raf = requestAnimationFrame(frame)
        return
      }
      const previousTime = engine.time
      const wasPlaying = engine.playing
      engine.advance(dt)

      const rhythmActive = state.settings.rhythm.enabled && !state.settings.practice.waitMode
      if (rhythmActive) {
        if (engine.time + 0.01 < previousTime) {
          // A loop wrapped (or some seek path bypassed its action): start a fresh run.
          resetRhythm(engine.time)
        } else {
          const update = rhythmRef.current!.update(engine.time)
          if (update.missed > 0 || update.broken) {
            store.set((s) => ({
              rhythm: {
                ...s.rhythm,
                ...rhythmRef.current!.snapshot(),
                breakPulse:
                  update.broken && s.rhythm.combo > 0 ? s.rhythm.breakPulse + 1 : s.rhythm.breakPulse
              }
            }))
          }
        }
        if (wasPlaying && !engine.playing && engine.time >= engine.duration - 1e-3) {
          finalizeRhythm()
        }
      }

      const audio = state.settings.audio
      // 辅助模式下音高由按键触发，谱面音符本身不再自动发声，否则会和按键触发的声音重复。
      if (audio.enabled && audio.playSong && !state.settings.assist.enabled) {
        synthRef.current!.updateSong(engine, previousTime, engine.time, (track) => {
          const setting = state.tracks.find((item) => item.index === track)
          return setting ? !setting.visible : false
        })
      }

      // Light the keys the player is about to need, straight on the piano itself.
      const lightSettings = state.settings.lights
      if (lightSettings.enabled && lightsRef.current && now > lightTestUntilRef.current) {
        const target = selectLights({
          notes: engine.notes,
          effMidi: engine.effMidi,
          playable: engine.playable,
          time: engine.time,
          chordToleranceSec: lightSettings.chordToleranceMs / 1000,
          maxLights: lightSettings.maxLights
        })
        const plan = planLightChanges(litRef.current, target)
        if (plan.messages.length) lightsRef.current.send(plan.messages)
        litRef.current = plan.lit
      }

      const cssWidth = window.innerWidth
      const cssHeight = window.innerHeight
      renderer.resize(cssWidth, cssHeight, window.devicePixelRatio || 1)

      const toolbarVisible = state.ui.immersive
        ? revealedRef.current && barVisibleRef.current
        : state.ui.showToolbar
      const topInset = toolbarVisible ? toolbarHeightRef.current : 0
      const metrics = computeLayout(state.settings, cssWidth, cssHeight, topInset)
      metricsRef.current = metrics

      const hintMode = state.settings.view.keyHints
      const showKeyHints =
        hintMode === 'on' || (hintMode === 'auto' && state.settings.input.computerKeyboard)

      renderer.draw(engine, state.settings, metrics, {
        hoverMidi: hoverRef.current,
        ruler: state.ui.ruler,
        showAlignmentGuides: state.ui.ruler,
        learnMidi: state.ui.mapping ? state.ui.learningMidi : null,
        highlightMidis: state.ui.mapping
          ? state.settings.input.keyMap.map((binding) => binding.midi)
          : [],
        keyHints: showKeyHints ? keyHintsRef.current : null
      })

      if (now - lastMirror > 90) {
        lastMirror = now
        store.set({
          playback: {
            playing: engine.playing,
            time: engine.time,
            duration: engine.duration,
            countIn: engine.countInRemaining,
            atGate: engine.atGate,
            waitingNotes: engine.gateNotes.map((index) => engine.effMidi[index])
          }
        })
      }
      raf = requestAnimationFrame(frame)
    }
    raf = requestAnimationFrame(frame)
    return () => cancelAnimationFrame(raf)
  }, [])

  // toolbar is allowed to wrap onto a second row on narrow windows
  useEffect(() => {
    const node = toolbarWrapRef.current
    if (!node) return
    const measure = (): void => {
      toolbarHeightRef.current = Math.max(40, Math.round(node.getBoundingClientRect().height))
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(node)
    return () => observer.disconnect()
  }, [])

  const onPointerMove = useCallback((event: React.PointerEvent<HTMLCanvasElement>) => {
    const metrics = metricsRef.current
    if (!metrics) return
    hoverRef.current = pickKeyAt(metrics, event.clientX, event.clientY)
  }, [])

  const onPointerDown = useCallback(
    (event: React.PointerEvent<HTMLCanvasElement>) => {
      const metrics = metricsRef.current
      if (!metrics || event.clientY < metrics.judgmentY) return
      const midi = pickKeyAt(metrics, event.clientX, event.clientY)
      if (midi === null) return
      // In key-mapping mode a click selects the piano key instead of playing it.
      if (store.get().ui.mapping) {
        actions.selectMappingKey(midi)
        return
      }
      handleNoteOn(midi)
      mousePressed.current.add(midi)
    },
    [actions, handleNoteOn]
  )

  const onPointerUp = useCallback(() => {
    for (const midi of mousePressed.current) handleNoteOff(midi)
    mousePressed.current.clear()
  }, [handleNoteOff])

  const toolbarHidden = ui.immersive ? !barVisible : !ui.showToolbar
  const waitingLabel = playback.waitingNotes.length
    ? `等待 ${playback.waitingNotes.map((midi) => noteName(midi)).join(' + ')}`
    : '等待你按下琴键'
  const mappingBoundCode = ui.learningMidi !== null ? codeForMidi(settings.input.keyMap, ui.learningMidi) : null

  return (
    <div
      className="app"
      style={{
        cursor: cursorHidden ? 'none' : 'default',
        ['--keybed' as string]: `${Math.round(settings.keyboard.keybedHeightPx)}px`
      }}
    >
      <div className="player-view" style={{ display: ui.screen === 'game' ? 'none' : undefined }}>
        <canvas
          ref={canvasRef}
          className="stage"
          onPointerMove={onPointerMove}
          onPointerDown={onPointerDown}
          onPointerUp={onPointerUp}
          onPointerLeave={() => {
            hoverRef.current = null
            onPointerUp()
          }}
        />

      <div ref={toolbarWrapRef}>
        <Toolbar
          actions={actions}
          height={toolbarHeightRef.current}
          hidden={toolbarHidden}
          panelOpen={ui.showSettings}
        />
      </div>

      {playback.atGate && settings.practice.waitMode && !ui.mapping ? (
        <div className="wait-badge">{waitingLabel}　·　Tab 跳过</div>
      ) : null}

      {ui.mapping ? (
        <div className="learn-bar">
          <span className="target">{ui.learningMidi !== null ? noteName(ui.learningMidi) : '—'}</span>
          <span className="current">{mappingBoundCode ? `当前 ${keyLabel(mappingBoundCode)}` : '未绑定'}</span>
          <span>点屏幕上的琴键选中它，再按电脑键盘上的键</span>
          <Toggle
            checked={ui.mappingAutoNext}
            onChange={actions.setMappingAutoNext}
            label="绑定后跳到下一个"
          />
          <span className="meta">← → 换琴键 · Esc 退出</span>
          <Btn onClick={actions.exitMapping}>完成</Btn>
        </div>
      ) : null}

      {ui.captureShortcut !== null ? (
        <div className="learn-bar">
          <span>快捷键：请按下要使用的键</span>
          <span className="meta">Esc 取消</span>
        </div>
      ) : null}

      {playback.countIn > 0.01 ? (
        <div className="count-in">
          <div className="num">{Math.ceil(playback.countIn)}</div>
        </div>
      ) : null}

      <RhythmOverlay rhythm={rhythm} />

      {ui.showSettings ? <SettingsPanel actions={actions} /> : null}
      {ui.showHelp ? <HelpOverlay actions={actions} /> : null}
      {dragging ? (
        <div className="drop-hint">
          <div>松开鼠标：MIDI 直接播放 · 五线谱图片进入识谱</div>
          <div className="meta">支持 .mid / .midi / .kar 与 png / jpg / pdf</div>
        </div>
      ) : null}
      {!playback.playing && !ui.showHelp && playback.time === 0 && ready ? (
        <div
          className="meta"
          style={{ position: 'absolute', left: 14, bottom: 'calc(var(--keybed) + 10px)', zIndex: 5 }}
        >
          空格播放 · 拖动进度条或点琴键试听 · 设置里可开启等待模式
        </div>
      ) : null}
      </div>

      {ui.screen === 'game' ? <GameModeScreen onExit={actions.exitGameMode} /> : null}
      {sheetOpen ? <SheetImport actions={actions} onClose={() => setSheetOpen(false)} /> : null}
      {libraryOpen ? <LibraryDialog actions={actions} onClose={() => setLibraryOpen(false)} /> : null}
      {rhythm.result && ui.screen === 'player' ? (
        <RhythmResultDialog
          result={rhythm.result}
          onClose={() => store.set((state) => ({ rhythm: { ...state.rhythm, result: null } }))}
          onRetry={() => {
            store.set((state) => ({ rhythm: { ...state.rhythm, result: null } }))
            actions.restart()
            actions.togglePlay()
          }}
        />
      ) : null}
      {ui.notice && ui.screen === 'player' ? <div className="notice">{ui.notice}</div> : null}
    </div>
  )
}
