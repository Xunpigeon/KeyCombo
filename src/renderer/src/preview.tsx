/**
 * Browser preview for the Electron app, without Electron.
 *
 *   out/renderer/preview.html?t=4&wait=1&keys=61&labels=all   render only (canvas)
 *   out/renderer/preview.html?ui=1&panel=1                    full React UI, mocked bridge
 *
 * Render-only parameters:
 *   t       seconds to seek to (defaults to the first note at/after 4s)
 *   wait    1 = freeze on the judgment line (wait mode), 0 = notes in the air
 *   keys    keyboard preset id (default 61)
 *   labels  none | c | all
 *   ruler   1 = draw the calibration ruler
 *
 * UI parameters:
 *   ui=1     mount the real App against a stub window.api
 *   panel=1  open the settings panel
 *   help=1   open the help dialog
 */
import { createElement } from 'react'
import type { AppApi, LibraryEntry, SoundfontEntry } from '../../shared/api'
import { DEFAULT_SETTINGS, DEFAULT_WINDOW } from '../../shared/settings'
import { Engine } from './core/engine'
import { computeLayout, RollRenderer } from './core/renderer'
import { createDemoSong, buildMidiFile } from './core/song'
import { findPreset, whiteKeyCount } from '../../shared/keyboard'
import { buildKeyHints } from '../../shared/keymap'

const params = new URLSearchParams(location.search)
const omrDemo = params.get('omrdemo') === '1'

// The design preview runs in a plain browser: there is no OMR engine, no file system and
// no real library here. Mark it so panels can say so instead of showing fake numbers.
;(window as unknown as { __FALLKEYS_PREVIEW__?: boolean }).__FALLKEYS_PREVIEW__ = true

/** Stand-in song list so the library tab has something to render in the preview. */
const previewLibrary: LibraryEntry[] = [
  {
    id: 'demo-score',
    name: '示例乐谱（识谱预览）',
    kind: 'score',
    fileName: 'demo-score.mid',
    createdAt: Date.now() - 3_600_000,
    noteCount: 569,
    durationSec: 123.4,
    tracks: 2
  },
  {
    id: 'demo-midi',
    name: '示例曲目 · 小星星（含左手伴奏）',
    kind: 'midi',
    fileName: 'twinkle.mid',
    createdAt: Date.now() - 86_400_000,
    noteCount: 66,
    durationSec: 31.3,
    tracks: 2
  }
]

/** Small engraved score used to exercise the sheet-import result panel in the preview. */
const PREVIEW_SCORE_XML = `<score-partwise version="3.1">
  <part-list><score-part id="P1"><part-name>Piano</part-name></score-part></part-list>
  <part id="P1">
    <measure number="1">
      <attributes><divisions>1</divisions><time><beats>4</beats><beat-type>4</beat-type></time><staves>2</staves></attributes>
      <sound tempo="140"/>
      <note><pitch><step>G</step><octave>4</octave></pitch><duration>1</duration><staff>1</staff></note>
      <note><pitch><step>A</step><octave>4</octave></pitch><duration>1</duration><staff>1</staff></note>
      <note><pitch><step>B</step><octave>4</octave></pitch><duration>1</duration><staff>1</staff></note>
      <note><pitch><step>C</step><octave>5</octave></pitch><duration>1</duration><staff>1</staff></note>
      <backup><duration>4</duration></backup>
      <note><pitch><step>G</step><octave>3</octave></pitch><duration>2</duration><staff>2</staff></note>
      <note><pitch><step>D</step><octave>3</octave></pitch><duration>2</duration><staff>2</staff></note>
    </measure>
  </part>
</score-partwise>`

function installMockApi(): void {
  const waitMode = params.get('wait') === '1'
  const speed = Number(params.get('speed') ?? 0)
  const settings = {
    ...DEFAULT_SETTINGS,
    practice: {
      ...DEFAULT_SETTINGS.practice,
      waitMode,
      speed: speed > 0 ? speed : DEFAULT_SETTINGS.practice.speed
    },
    audio: {
      ...DEFAULT_SETTINGS.audio,
      enabled: params.get('audio') === '1',
      volume: params.get('audio') === '1' ? 0.25 : DEFAULT_SETTINGS.audio.volume
    },
    input: {
      ...DEFAULT_SETTINGS.input,
      computerKeyboard: params.get('keys') !== 'off'
    }
  }
  const mock: AppApi = {
    openMidiFile: async () => null,
    readMidiFile: async () => null,
    loadPersisted: async () => ({ settings, window: DEFAULT_WINDOW }),
    saveSettings: async () => undefined,
    saveWindow: async () => undefined,
    getDisplayInfo: async () => ({
      width: window.innerWidth,
      height: window.innerHeight,
      scaleFactor: window.devicePixelRatio || 1,
      workWidth: window.innerWidth,
      workHeight: window.innerHeight,
      isPrimary: true,
      all: []
    }),
    setFullScreen: async (value: boolean) => value,
    isFullScreen: async () => false,
    setAlwaysOnTop: async (value: boolean) => value,
    keepAwake: async () => undefined,
    appInfo: async () => ({ version: 'preview', platform: 'browser', electron: '-', chrome: '-' }),
    smokeOptions: async () => null,
    startupFile: async () => null,
    ready: async () => undefined,
    onCommand: () => () => undefined,
    overlayOpen: async () => ({ ok: false, supported: false, reason: '预览环境没有悬浮窗' }),
    overlayUpdate: async () => undefined,
    overlayClose: async () => undefined,
    overlayPush: () => undefined,
    onOverlayEvent: () => () => undefined,
    onGameCommand: () => () => undefined,
    onOverlaySetup: () => () => undefined,
    onOverlayFrame: () => () => undefined,
    omrStatus: async () => [
      { id: 'audiveris' as const, name: 'Audiveris', available: omrDemo, detail: omrDemo ? '可用：预览环境（模拟）' : '预览环境没有识谱引擎' },
      { id: 'oemer' as const, name: 'oemer', available: false, detail: '预览环境没有识谱引擎' }
    ],
    omrPickImage: async () => (omrDemo ? [{ name: 'minuet.pdf', path: 'C:\\demo\\minuet.pdf' }] : null),
    omrStageImages: async (inputs) =>
      inputs.map((input, index) => ({ name: input.name || `粘贴的乐谱-${index + 1}.png`, path: input.path || `C:\\demo\\pasted-${index + 1}.png` })),
    pathForFile: () => '',
    clipboardText: async () => 'https://example.invalid/score.html',
    sheetImportFromUrl: async (pageUrl) => ({
      title: '示例乐谱-简易版',
      pages: [
        { name: '示例乐谱 第1页.png', path: 'C:\\demo\\p1.png' },
        { name: '示例乐谱 第2页.png', path: 'C:\\demo\\p2.png' }
      ],
      pdfPath: `C:\\Users\\me\\Music\\FallKeys\\${pageUrl.split('/').pop() ?? 'sheet'}`.replace(/\.html$/, '.pdf')
    }),
    omrRecognize: async () => {
      if (!omrDemo) throw new Error('预览环境不能识谱')
      await new Promise((resolve) => setTimeout(resolve, 400))
      return {
        musicXml: PREVIEW_SCORE_XML,
        engine: 'audiveris',
        elapsedMs: 13800,
        log: []
      }
    },
    soundfontList: async () => [] as SoundfontEntry[],
    soundfontPick: async () => null,
    soundfontImport: async () => null,
    soundfontRemove: async () => undefined,
    soundfontRead: async () => null,
    soundfontReveal: async () => '',
    omrPickScoreFile: async () => null,
    readScoreFile: async () => null,
    libraryList: async () => previewLibrary,
    libraryAdd: async (input) => {
      const entry = {
        id: `preview-${previewLibrary.length + 1}-${Date.now().toString(36)}`,
        name: input.name,
        kind: input.kind,
        fileName: `${input.name}.mid`,
        createdAt: Date.now(),
        noteCount: input.noteCount,
        durationSec: input.durationSec,
        tracks: input.tracks
      }
      previewLibrary.unshift(entry)
      return entry
    },
    libraryOpen: async (id) => {
      const entry = previewLibrary.find((item) => item.id === id)
      if (!entry) return null
      // Behave like the real thing: hand back playable bytes so the row actually opens.
      const notes = createDemoSong().song.notes
      return {
        name: entry.name,
        path: `preview://${entry.fileName}`,
        data: buildMidiFile(entry.name, notes)
      }
    },
    libraryWrite: async (id, data, meta) => {
      const entry = previewLibrary.find((item) => item.id === id)
      if (!entry) return null
      if (typeof meta?.noteCount === 'number') entry.noteCount = meta.noteCount
      if (typeof meta?.durationSec === 'number') entry.durationSec = meta.durationSec
      void data
      return entry
    },
    libraryRecordScore: async (id, score, rank) => {
      const entry = previewLibrary.find((item) => item.id === id)
      if (!entry) return null
      if (!(typeof entry.bestScore === 'number') || score > entry.bestScore) {
        entry.bestScore = score
        entry.bestRank = rank
      }
      return entry
    },
    libraryRemove: async (id) => {
      const index = previewLibrary.findIndex((item) => item.id === id)
      if (index >= 0) previewLibrary.splice(index, 1)
    },
    libraryChoose: async () => ({
      dir: 'C:\\Users\\me\\Music\\FallKeys 曲库',
      entries: previewLibrary
    }),
    libraryScan: async () => previewLibrary,
    libraryPath: async () => 'C:\\Users\\me\\Music\\FallKeys 曲库',
    libraryRename: async () => null,
    libraryReveal: async () => '',
    omrPickEngine: async () => null
  }
  ;(window as unknown as { api: AppApi }).api = mock
}

async function mountCanvasPreview(): Promise<void> {
  document.getElementById('root')?.remove()
  const waitMode = params.get('wait') !== '0'
  const time = Number(params.get('t') ?? 4)
  const preset = findPreset(params.get('keys') ?? '61')
  const labels = (params.get('labels') ?? 'c') as 'none' | 'c' | 'all'
  const ruler = params.get('ruler') === '1'

  const canvas = document.getElementById('stage') as HTMLCanvasElement
  const renderer = new RollRenderer(canvas)
  const parsed = createDemoSong()
  const engine = new Engine()
  engine.setSong(parsed.song)
  engine.setConfig({
    waitMode,
    earlyWindowSec: 0.5,
    chordMode: 'all',
    holdAdvances: false,
    speed: 1,
    countInSec: 0,
    loopEnabled: false,
    loopStart: 0,
    loopEnd: 0,
    handFilter: 'both',
    outOfRange: 'ghost',
    firstMidi: preset.firstMidi,
    keyCount: preset.keyCount,
    trackVisible: [true, true],
    trackHandOverride: [null, null]
  })

  const settings = {
    ...DEFAULT_SETTINGS,
    keyboard: {
      ...DEFAULT_SETTINGS.keyboard,
      presetId: preset.id,
      firstMidi: preset.firstMidi,
      keyCount: preset.keyCount,
      keyLabels: labels
    },
    practice: { ...DEFAULT_SETTINGS.practice, waitMode }
  }

  const whites = whiteKeyCount(preset.firstMidi, preset.keyCount)
  const applySize = (): void => {
    settings.keyboard.whiteWidthPx = Math.floor(window.innerWidth / whites)
    settings.keyboard.keybedHeightPx = Math.round(window.innerHeight * 0.22)
  }
  applySize()

  const target = parsed.song.notes.find((note) => note.time >= time) ?? parsed.song.notes[0]
  engine.seek(waitMode ? target.time : time)
  engine.pause()

  window.addEventListener('resize', applySize)
  const frame = (): void => {
    applySize()
    const metrics = computeLayout(settings, window.innerWidth, window.innerHeight, 0)
    renderer.resize(window.innerWidth, window.innerHeight, window.devicePixelRatio || 1)
    renderer.draw(engine, settings, metrics, {
      hoverMidi: null,
      ruler,
      showAlignmentGuides: ruler,
      learnMidi: null,
      highlightMidis: [],
      keyHints: params.get('hints') === '0' ? null : buildKeyHints(DEFAULT_SETTINGS.input.keyMap)
    })
    requestAnimationFrame(frame)
  }
  requestAnimationFrame(frame)
}

async function mountUiPreview(): Promise<void> {
  document.getElementById('stage')?.remove()
  installMockApi()
  const [{ createRoot }, { default: App }, { store }] = await Promise.all([
    import('react-dom/client'),
    import('./App'),
    import('./core/store'),
    import('./styles.css')
  ])
  if (params.get('panel') === '1') store.set((state) => ({ ui: { ...state.ui, showSettings: true } }))
  if (params.get('help') === '1') store.set((state) => ({ ui: { ...state.ui, showHelp: true } }))
  if (params.get('help') === '0') localStorage.setItem('fallkeys.help.seen', '1')
  createRoot(document.getElementById('root')!).render(createElement(App))
  const learn = params.get('learn')
  if (learn) {
    const midi = learn === 'true' ? 60 : Number(learn)
    store.set((state) => ({ ui: { ...state.ui, mapping: true, learningMidi: midi } }))
  }
  if (params.get('mapping') === '1') {
    store.set((state) => ({ ui: { ...state.ui, mapping: true, learningMidi: null } }))
  }
  const clickAt = params.get('click')
  const keyCode = params.get('key')
  const sheetOpen = params.get('sheet') === '1' || omrDemo
  const wantedTab = params.get('tab')
  const libraryOpen = params.get('library') === '1'
  if (wantedTab || sheetOpen || libraryOpen) {
    const wanted = sheetOpen
      ? omrDemo
        ? ['识谱', '.dropzone', '开始识别']
        : ['识谱']
      : libraryOpen
        ? ['曲库']
        : [wantedTab!]
    let index = 0
    let attempts = 0
    const clickNext = (): void => {
      attempts++
      const label = wanted[index]
      const target = label.startsWith('.')
        ? document.querySelector(label)
        : [...document.querySelectorAll('button')].find((element) => element.textContent?.trim() === label)
      if (target instanceof HTMLElement && !target.dataset.previewClicked) {
        target.dataset.previewClicked = '1'
        target.click()
        index++
      }
      if (index < wanted.length && attempts < 300) requestAnimationFrame(clickNext)
    }
    requestAnimationFrame(clickNext)
  }
  const gameId = params.get('game')
  if (gameId) {
    store.set((state) => ({
      ui: { ...state.ui, screen: 'game' },
      settings: {
        ...state.settings,
        game: { ...state.settings.game, activeProfileId: gameId === 'select' ? null : gameId }
      }
    }))
    if (gameId !== 'select') {
      // Game mode starts empty; reuse the demo song so there is something to look at.
      let attempts = 0
      const clickUse = (): void => {
        attempts++
        const button = [...document.querySelectorAll('button')].find((element) =>
          element.textContent?.includes('用主页曲目')
        )
        if (button instanceof HTMLButtonElement && !button.disabled) button.click()
        if (attempts < 180) requestAnimationFrame(clickUse)
      }
      requestAnimationFrame(clickUse)
    }
  }
  if (clickAt || keyCode) {
    // Drives the real interaction path: click a piano key, then press a key. The
    // screenshot of a preview can happen within a couple of frames, so this keeps
    // retrying until the app's own state proves the interaction landed.
    const [x, y] = clickAt ? clickAt.split('x').map(Number) : [0, 0]
    if (keyCode) store.set((state) => ({ ui: { ...state.ui, mappingAutoNext: false } }))
    let frames = 0
    let clicked = !clickAt
    const bound = (): boolean =>
      !keyCode || store.get().settings.input.keyMap.some((binding) => binding.code === keyCode)
    const step = (): void => {
      frames++
      if (!clicked && frames >= 2) {
        const canvas = document.querySelector('canvas.stage')
        if (canvas) {
          canvas.dispatchEvent(new PointerEvent('pointerdown', { clientX: x, clientY: y, bubbles: true }))
          canvas.dispatchEvent(new PointerEvent('pointerup', { clientX: x, clientY: y, bubbles: true }))
          clicked = true
        }
      }
      if (keyCode && clicked && !bound()) {
        window.dispatchEvent(new KeyboardEvent('keydown', { code: keyCode, key: keyCode, bubbles: true }))
        window.dispatchEvent(new KeyboardEvent('keyup', { code: keyCode, key: keyCode, bubbles: true }))
      }
      if (frames < 150 && !bound()) requestAnimationFrame(step)
    }
    requestAnimationFrame(step)
  }
  if (params.get('scroll')) {
    const target =
      params.get('scroll') === 'bottom' ? Number.MAX_SAFE_INTEGER : Number(params.get('scroll'))
    const tryScroll = (attempt: number): void => {
      const body = document.querySelector('.panel-body')
      if (body) body.scrollTop = target
      if (attempt < 12) window.setTimeout(() => tryScroll(attempt + 1), 40)
    }
    tryScroll(0)
  }
  if (params.get('play') === '1') {
    const start = (): void => {
      if (!store.get().playback.playing) {
        window.dispatchEvent(new KeyboardEvent('keydown', { key: ' ' }))
      }
    }
    setTimeout(start, 250)
    setTimeout(start, 700)
    if (params.get('seek') === '1') {
      // jump onto the first chord so wait mode is guaranteed to be frozen for the shot
      setTimeout(() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight' })), 1100)
    }
  }
}

function reportError(error: unknown): void {
  const message = error instanceof Error ? `${error.message}\n\n${error.stack ?? ''}` : String(error)
  const pre = document.createElement('pre')
  pre.style.cssText =
    'position:fixed;inset:0;margin:0;padding:20px;color:#ff6b8a;background:#101018;font:13px/1.6 monospace;white-space:pre-wrap;z-index:9999'
  pre.textContent = `预览页启动失败：\n${message}`
  document.body.appendChild(pre)
}

if (params.get('ui') === '1') {
  mountUiPreview().catch(reportError)
} else {
  mountCanvasPreview().catch(reportError)
}
