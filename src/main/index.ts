import {
  app,
  BrowserWindow,
  clipboard,
  dialog,
  globalShortcut,
  ipcMain,
  Menu,
  powerSaveBlocker,
  screen,
  session,
  shell
} from 'electron'
import { readFile, writeFile } from 'node:fs/promises'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import {
  applyOverlayConfig,
  closeOverlay,
  openOverlay,
  pushOverlay,
  setupOverlay
} from './overlay'
import { detectOmrEngines, recognizeSheet, stageSheetImages, workRoot } from './omr'
import {
  downloadSheetImages,
  fetchSheetPage,
  saveSheetPdf,
  sheetFileName
} from './sheetUrl'
import {
  addToLibrary,
  libraryDir,
  libraryPathOf,
  listLibrary,
  migrateLegacyLibrary,
  readLibrarySong,
  recordLibraryScore,
  removeFromLibrary,
  renameLibraryEntry,
  scanLibraryFolder,
  setLibraryDir,
  writeLibrarySong
} from './library'
import { extractMusicXmlFromMxl, isZip } from './zip'
import {
  importSoundfont,
  listSoundfonts,
  readSoundfont,
  removeSoundfont,
  soundfontsDir
} from './soundfonts'
import type {
  GameCommand,
  LibraryAddInput,
  LibrarySelection,
  OverlayConfig,
  OverlayFrame,
  OverlaySetup,
  ScoreFilePayload,
  SheetImageInput,
  SheetImagePayload,
  SheetUrlImport
} from '../shared/api'
import {
  DEFAULT_SETTINGS,
  DEFAULT_WINDOW,
  normalizeSettings,
  normalizeWindow,
  type PersistedState
} from '../shared/settings'
import type { DisplayInfo, MidiFilePayload, Settings, WindowGeometry } from '../shared/types'

interface SmokeConfig {
  enabled: boolean
  shot: string | null
  time: number
  demo: boolean
  width: number
  height: number
  waitSeconds: number
}

function readArgv(): {
  smoke: SmokeConfig
  openPath: string | null
  noGpu: boolean
  sheetUrl: string | null
  sheetOut: string | null
} {
  const argv = process.argv.slice(1)
  const valueOf = (flag: string): string | null => {
    const index = argv.indexOf(flag)
    return index >= 0 && index + 1 < argv.length ? argv[index + 1] : null
  }
  const has = (flag: string) => argv.includes(flag)
  const openIndex = argv.findIndex((a) => a === '--open')
  const openPath = openIndex >= 0 && openIndex + 1 < argv.length ? argv[openIndex + 1] : null
  return {
    smoke: {
      enabled: has('--smoke'),
      shot: valueOf('--shot'),
      time: Number(valueOf('--time') ?? 4) || 0,
      demo: !has('--no-demo'),
      width: Number(valueOf('--width') ?? 1600) || 1600,
      height: Number(valueOf('--height') ?? 900) || 900,
      waitSeconds: Number(valueOf('--wait') ?? 1.6) || 1.6
    },
    openPath,
    noGpu: has('--no-gpu'),
    sheetUrl: valueOf('--sheet-url'),
    sheetOut: valueOf('--sheet-out')
  }
}

const launch = readArgv()
// Keep existing profiles after the product rename.
if (app.isPackaged) app.setPath('userData', join(app.getPath('appData'), 'FallKeys'))
if (launch.noGpu) app.disableHardwareAcceleration()
if (launch.sheetUrl) {
  // Headless runs have no window, so leave a breadcrumb where the shell can find it.
  try {
    writeFileSync(
      join(process.cwd(), '.cache', 'sheet-cli.log'),
      `argv=${JSON.stringify(process.argv)}\nurl=${launch.sheetUrl}\n`,
      'utf8'
    )
  } catch {
    /* ignore */
  }
}
// The built-in synth is an optional practice aid, not media playback: let it start
// without waiting for a user gesture.
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required')

const statePath = () => join(app.getPath('userData'), 'fallkeys-state.json')

function loadState(): PersistedState {
  try {
    const raw = readFileSync(statePath(), 'utf8')
    const parsed = JSON.parse(raw) as Partial<PersistedState>
    hasSavedWindow = !!parsed.window
    const settings = normalizeSettings({ ...DEFAULT_SETTINGS, ...(parsed.settings ?? {}) } as Settings)
    setLibraryDir(settings.library.dir)
    return { settings, window: normalizeWindow(parsed.window) }
  } catch {
    hasSavedWindow = false
    return { settings: normalizeSettings(DEFAULT_SETTINGS), window: normalizeWindow(DEFAULT_WINDOW) }
  }
}

let hasSavedWindow = false
let state = loadState()
let saveTimer: NodeJS.Timeout | null = null

function persist(): void {
  if (saveTimer) clearTimeout(saveTimer)
  saveTimer = setTimeout(() => {
    saveTimer = null
    const dir = app.getPath('userData')
    if (!existsSync(dir)) mkdirSync(dir, { recursive: true })
    writeFile(statePath(), JSON.stringify(state, null, 2), 'utf8').catch(() => undefined)
  }, 400)
}

let mainWindow: BrowserWindow | null = null
let sleepBlocker: number | null = null

const ALLOWED_PERMISSIONS = new Set(['midi', 'midiSysex', 'fullscreen', 'pointerLock', 'clipboard-sanitized-write'])

function grantMidiPermissions(): void {
  session.defaultSession.setPermissionRequestHandler((_wc, permission, callback) => {
    callback(ALLOWED_PERMISSIONS.has(permission))
  })
  session.defaultSession.setPermissionCheckHandler((_wc, permission) => ALLOWED_PERMISSIONS.has(permission))
}

function send(command: string, payload?: unknown): void {
  mainWindow?.webContents.send('command', command, payload)
}

function sendGameCommand(command: GameCommand): void {
  mainWindow?.webContents.send('game:command', command)
}

let shortcutStatus: Array<{ accelerator: string; ok: boolean }> = []

/** Global shortcuts work while a game has focus; they only toggle the overlay / pause. */
function registerGlobalShortcuts(): void {
  globalShortcut.unregisterAll()
  shortcutStatus = []
  const pairs: Array<[GameCommand, string]> = [
    ['overlay-toggle', state.settings.game.overlayShortcuts.toggle],
    ['pause-toggle', state.settings.game.overlayShortcuts.pause]
  ]
  for (const [command, accelerator] of pairs) {
    if (!accelerator) continue
    let ok = false
    try {
      ok = globalShortcut.register(accelerator, () => sendGameCommand(command))
    } catch {
      ok = false
    }
    shortcutStatus.push({ accelerator, ok })
  }
}

function captureGeometry(win: BrowserWindow): WindowGeometry {
  const bounds = win.getBounds()
  const isFull = win.isFullScreen()
  const isMax = win.isMaximized()
  const normal = win.getNormalBounds()
  return {
    x: isMax || isFull ? undefined : bounds.x,
    y: isMax || isFull ? undefined : bounds.y,
    width: isMax || isFull ? Math.round(normal.width) : Math.round(bounds.width),
    height: isMax || isFull ? Math.round(normal.height) : Math.round(bounds.height),
    maximized: isMax,
    fullScreen: isFull,
    alwaysOnTop: win.isAlwaysOnTop()
  }
}

function buildMenu(win: BrowserWindow): void {
  const template: Electron.MenuItemConstructorOptions[] = [
    {
      label: '文件',
      submenu: [
        { label: '打开 MIDI 文件…', accelerator: 'CmdOrCtrl+O', click: () => send('open-file') },
        { type: 'separator' },
        { label: '退出', role: 'quit' }
      ]
    },
    {
      label: '播放',
      submenu: [
        { label: '播放 / 暂停', accelerator: 'CmdOrCtrl+P', click: () => send('play-pause') },
        { label: '回到开头', accelerator: 'CmdOrCtrl+R', click: () => send('restart') },
        { label: '快退 2 秒', accelerator: 'CmdOrCtrl+Left', click: () => send('seek-back') },
        { label: '快进 2 秒', accelerator: 'CmdOrCtrl+Right', click: () => send('seek-forward') }
      ]
    },
    {
      label: '视图',
      submenu: [
        { label: '全屏', accelerator: 'F11', click: () => send('toggle-fullscreen') },
        { label: '沉浸模式（隐藏界面）', accelerator: 'CmdOrCtrl+Shift+F', click: () => send('toggle-immersive') },
        { label: '设置面板', accelerator: 'CmdOrCtrl+,', click: () => send('toggle-settings') },
        { type: 'separator' },
        { label: '放大界面', role: 'zoomIn' },
        { label: '缩小界面', role: 'zoomOut' },
        { label: '重置缩放', role: 'resetZoom' },
        { type: 'separator' },
        { label: '开发者工具', role: 'toggleDevTools' }
      ]
    },
    {
      label: '帮助',
      submenu: [
        {
          label: '使用说明',
          click: () => send('toggle-help')
        }
      ]
    }
  ]
  Menu.setApplicationMenu(Menu.buildFromTemplate(template))
  void win
}

function createWindow(): BrowserWindow {
  const geometry = state.window
  // First launch: open across the whole screen, so a wide monitor is used from the
  // start instead of a small window with tiny keys.
  const workArea = screen.getPrimaryDisplay().workAreaSize
  const firstRun = !hasSavedWindow && !launch.smoke.enabled
  const win = new BrowserWindow({
    x: firstRun ? undefined : geometry.x,
    y: firstRun ? undefined : geometry.y,
    width: launch.smoke.enabled ? launch.smoke.width : firstRun ? workArea.width : geometry.width,
    height: launch.smoke.enabled ? launch.smoke.height : firstRun ? workArea.height : geometry.height,
    minWidth: 720,
    minHeight: 420,
    show: false,
    backgroundColor: '#07080c',
    autoHideMenuBar: true,
    title: 'KeyCombo · 琴键连击',
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false
    }
  })

  win.setMenuBarVisibility(false)

  if (!launch.smoke.enabled) {
    if (geometry.maximized) win.maximize()
    if (geometry.fullScreen) win.setFullScreen(true)
    if (geometry.alwaysOnTop) win.setAlwaysOnTop(true)
  }

  const devUrl = process.env['ELECTRON_RENDERER_URL']
  if (devUrl) win.loadURL(devUrl)
  else win.loadFile(join(__dirname, '../renderer/index.html'))

  win.once('ready-to-show', () => win.show())

  const remember = () => {
    if (launch.smoke.enabled) return
    state.window = captureGeometry(win)
    persist()
  }
  win.on('resize', remember)
  win.on('move', remember)
  win.on('maximize', remember)
  win.on('unmaximize', remember)
  win.on('enter-full-screen', remember)
  win.on('leave-full-screen', remember)
  win.on('closed', () => {
    mainWindow = null
  })

  return win
}

async function runSmoke(win: BrowserWindow): Promise<void> {
  const { shot, time, demo, waitSeconds } = launch.smoke
  const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
  const capture = async (path: string) => {
    const image = await win.webContents.capturePage()
    mkdirSync(dirname(path), { recursive: true })
    await writeFile(path, image.toPNG())
    console.log(`[smoke] screenshot written: ${path}`)
  }

  send('smoke-setup', { demo, time, waitMode: false })
  await wait(Math.max(400, waitSeconds * 1000))
  if (shot) await capture(shot)

  if (shot) {
    send('smoke-setup', { demo: false, time: time + 2, waitMode: true })
    await wait(Math.max(400, waitSeconds * 1000))
    await capture(shot.replace(/\.png$/i, '-wait.png'))
  }

  console.log('[smoke] done')
  app.quit()
}

function registerIpc(): void {
  ipcMain.handle('app:open-midi', async (): Promise<MidiFilePayload | null> => {
    const options: Electron.OpenDialogOptions = {
      title: '选择 MIDI 文件',
      properties: ['openFile'],
      filters: [
        { name: 'MIDI 文件', extensions: ['mid', 'midi', 'kar', 'rmi'] },
        { name: '所有文件', extensions: ['*'] }
      ]
    }
    const result = mainWindow
      ? await dialog.showOpenDialog(mainWindow, options)
      : await dialog.showOpenDialog(options)
    if (result.canceled || !result.filePaths.length) return null
    return readMidi(result.filePaths[0])
  })

  ipcMain.handle('app:read-midi', async (_event, filePath: string): Promise<MidiFilePayload | null> => {
    if (typeof filePath !== 'string' || !filePath) return null
    return readMidi(filePath)
  })

  ipcMain.handle('state:load', () => state)
  ipcMain.handle('settings:save', (_event, settings: Settings) => {
    const previous = state.settings.game.overlayShortcuts
    const previousDir = state.settings.library.dir
    state.settings = normalizeSettings(settings)
    if (state.settings.library.dir !== previousDir) setLibraryDir(state.settings.library.dir)
    persist()
    const next = state.settings.game.overlayShortcuts
    if (previous.toggle !== next.toggle || previous.pause !== next.pause) registerGlobalShortcuts()
  })
  ipcMain.handle('window:save', (_event, geometry: WindowGeometry) => {
    state.window = normalizeWindow(geometry)
    persist()
  })
  ipcMain.handle('display:info', (): DisplayInfo => {
    const primary = screen.getPrimaryDisplay()
    const current = mainWindow ? screen.getDisplayMatching(mainWindow.getBounds()) : primary
    return {
      width: current.size.width,
      height: current.size.height,
      scaleFactor: current.scaleFactor,
      workWidth: current.workAreaSize.width,
      workHeight: current.workAreaSize.height,
      isPrimary: current.id === primary.id,
      all: screen.getAllDisplays().map((display) => ({
        width: display.size.width,
        height: display.size.height,
        scaleFactor: display.scaleFactor,
        primary: display.id === primary.id
      }))
    }
  })
  ipcMain.handle('window:set-fullscreen', (_event, value: boolean): boolean => {
    if (!mainWindow) return false
    mainWindow.setFullScreen(!!value)
    return mainWindow.isFullScreen()
  })
  ipcMain.handle('window:is-fullscreen', (): boolean => mainWindow?.isFullScreen() ?? false)
  ipcMain.handle('window:always-on-top', (_event, value: boolean): boolean => {
    if (!mainWindow) return false
    mainWindow.setAlwaysOnTop(!!value)
    return mainWindow.isAlwaysOnTop()
  })
  ipcMain.handle('power:keep-awake', (_event, value: boolean) => {
    if (value) {
      if (sleepBlocker === null || !powerSaveBlocker.isStarted(sleepBlocker)) {
        sleepBlocker = powerSaveBlocker.start('prevent-display-sleep')
      }
    } else if (sleepBlocker !== null) {
      if (powerSaveBlocker.isStarted(sleepBlocker)) powerSaveBlocker.stop(sleepBlocker)
      sleepBlocker = null
    }
  })
  ipcMain.handle('app:info', () => ({
    version: app.getVersion(),
    platform: process.platform,
    electron: process.versions.electron,
    chrome: process.versions.chrome,
    shortcuts: shortcutStatus
  }))
  ipcMain.handle('app:smoke-options', () => (launch.smoke.enabled ? launch.smoke : null))
  ipcMain.handle('app:startup-file', () => launch.openPath)
  ipcMain.handle('app:ready', () => {
    if (launch.smoke.enabled && mainWindow) void runSmoke(mainWindow)
  })

  ipcMain.handle('overlay:open', (_event, config: OverlayConfig) => openOverlay(config))
  ipcMain.handle('overlay:update', (_event, config: Partial<OverlayConfig>) => {
    applyOverlayConfig(config)
  })
  ipcMain.handle('overlay:close', () => {
    closeOverlay()
  })
  ipcMain.on('overlay:push', (_event, setup: OverlaySetup, frame: OverlayFrame) => {
    pushOverlay(setup, frame)
  })

  ipcMain.handle('omr:status', () => detectOmrEngines(state.settings.omr))

  ipcMain.handle('omr:pick-image', async (): Promise<SheetImagePayload[] | null> => {
    const result = mainWindow
      ? await dialog.showOpenDialog(mainWindow, {
          title: '选择五线谱图片（可多选，按页顺序）',
          properties: ['openFile', 'multiSelections'],
          filters: [
            { name: '图片 / PDF', extensions: ['png', 'jpg', 'jpeg', 'bmp', 'tif', 'tiff', 'webp', 'pdf'] },
            { name: '所有文件', extensions: ['*'] }
          ]
        })
      : await dialog.showOpenDialog({
          title: '选择五线谱图片（可多选，按页顺序）',
          properties: ['openFile', 'multiSelections']
        })
    if (result.canceled || !result.filePaths.length) return null
    return result.filePaths.map((filePath) => ({ name: basename(filePath), path: filePath }))
  })

  ipcMain.handle('clipboard:read-text', () => clipboard.readText())

  ipcMain.handle('sheet:import-url', async (_event, pageUrl: string): Promise<SheetUrlImport> => {
    if (typeof pageUrl !== 'string' || !pageUrl.trim()) throw new Error('请填写谱子页面的网址')
    const info = await fetchSheetPage(pageUrl)
    const staging = join(workRoot(), 'inputs')
    const downloaded = await downloadSheetImages(info, staging)
    let pdfPath: string | null = null
    let pdfError: string | null = null
    try {
      // A real PDF next to the songs, so the sheet can be kept or printed.
      pdfPath = await saveSheetPdf(
        downloaded.files,
        join(libraryDir(), sheetFileName(downloaded.title, 'pdf')),
        downloaded.title
      )
    } catch (error) {
      pdfError = (error as Error).message
    }
    return {
      title: downloaded.title,
      pages: downloaded.files.map((file) => ({ name: file.name, path: file.path })),
      pdfPath,
      pdfError
    }
  })

  ipcMain.handle('omr:stage-images', (_event, inputs: SheetImageInput[]) => stageSheetImages(inputs))

  ipcMain.handle('omr:pick-score', async (): Promise<ScoreFilePayload | null> => {
    const filePath = await showOpen({
      title: '选择 MusicXML 文件',
      filters: [
        { name: 'MusicXML', extensions: ['mxl', 'musicxml', 'xml'] },
        { name: '所有文件', extensions: ['*'] }
      ]
    })
    return filePath ? readScoreFromFile(filePath) : null
  })

  ipcMain.handle('omr:read-score', async (_event, filePath: string): Promise<ScoreFilePayload | null> => {
    if (typeof filePath !== 'string' || !filePath) return null
    return readScoreFromFile(filePath)
  })

  ipcMain.handle('omr:pick-engine', async (): Promise<string | null> => {
    return showOpen({
      title: '选择 Audiveris 启动程序（exe / bat / jar）',
      filters: [
        { name: '程序', extensions: ['exe', 'bat', 'cmd', 'jar'] },
        { name: '所有文件', extensions: ['*'] }
      ]
    })
  })

  ipcMain.handle('omr:recognize', async (_event, imagePath: string) => {
    if (typeof imagePath !== 'string' || !imagePath) throw new Error('缺少图片路径')
    return recognizeSheet({ imagePath, settings: state.settings.omr })
  })

  ipcMain.handle('library:list', () => listLibrary())
  ipcMain.handle('library:add', (_event, input: LibraryAddInput) => addToLibrary(input))
  ipcMain.handle('library:open', async (_event, id: string): Promise<MidiFilePayload | null> => {
    const found = await readLibrarySong(id)
    if (!found) return null
    return { name: found.entry.name, path: libraryPathOf(found.entry), data: found.data }
  })
  ipcMain.handle('library:remove', (_event, id: string) => removeFromLibrary(id))
  ipcMain.handle('library:record-score', (_event, id: string, score: number, rank: string) =>
    recordLibraryScore(id, score, rank)
  )
  ipcMain.handle(
    'library:write',
    (_event, id: string, data: Uint8Array, meta?: { noteCount?: number; durationSec?: number }) =>
      writeLibrarySong(id, data, meta)
  )
  ipcMain.handle('library:rename', (_event, id: string, name: string) => renameLibraryEntry(id, name))
  ipcMain.handle('library:choose', async (): Promise<LibrarySelection | null> => {
    const result = mainWindow
      ? await dialog.showOpenDialog(mainWindow, {
          title: '选择曲库文件夹',
          properties: ['openDirectory', 'createDirectory'],
          buttonLabel: '用这个文件夹'
        })
      : await dialog.showOpenDialog({ properties: ['openDirectory', 'createDirectory'] })
    if (result.canceled || !result.filePaths.length) return null
    const dir = result.filePaths[0]
    state.settings.library.dir = dir
    setLibraryDir(dir)
    persist()
    const entries = await scanLibraryFolder()
    return { dir, entries }
  })
  ipcMain.handle('library:scan', () => scanLibraryFolder())
  ipcMain.handle('library:path', () => libraryDir())
  ipcMain.handle('library:reveal', async (): Promise<string> => {
    const dir = libraryDir()
    const problem = await shell.openPath(dir)
    if (!problem) return ''
    // Fall back to selecting it in the file manager, which works even when the shell
    // refuses to launch a new Explorer window.
    try {
      shell.showItemInFolder(dir)
      return ''
    } catch {
      return problem
    }
  })

  ipcMain.handle('soundfont:list', () => listSoundfonts())
  ipcMain.handle('soundfont:pick', async (): Promise<string | null> => {
    const result = mainWindow
      ? await dialog.showOpenDialog(mainWindow, {
          title: '选择音源文件（.sf2）',
          properties: ['openFile'],
          filters: [{ name: 'SoundFont', extensions: ['sf2'] }]
        })
      : await dialog.showOpenDialog({ properties: ['openFile'], filters: [{ name: 'SoundFont', extensions: ['sf2'] }] })
    if (result.canceled || !result.filePaths.length) return null
    return result.filePaths[0]
  })
  ipcMain.handle('soundfont:import', (_event, sourcePath: string) => importSoundfont(sourcePath))
  ipcMain.handle('soundfont:remove', (_event, id: string) => removeSoundfont(id))
  ipcMain.handle('soundfont:read', (_event, id: string) => readSoundfont(id))
  ipcMain.handle('soundfont:reveal', async (): Promise<string> => {
    const dir = soundfontsDir()
    const problem = await shell.openPath(dir)
    if (!problem) return ''
    try {
      shell.showItemInFolder(dir)
      return ''
    } catch {
      return problem
    }
  })
}

async function readScoreFromFile(filePath: string): Promise<ScoreFilePayload | null> {
  try {
    const buffer = await readFile(filePath)
    const musicXml = isZip(buffer) ? extractMusicXmlFromMxl(buffer) : buffer.toString('utf8')
    return { name: basename(filePath), musicXml }
  } catch (error) {
    dialog.showErrorBox('无法读取乐谱', `${filePath}\n${(error as Error).message}`)
    return null
  }
}

async function showOpen(options: Electron.OpenDialogOptions): Promise<string | null> {
  const result = mainWindow
    ? await dialog.showOpenDialog(mainWindow, options)
    : await dialog.showOpenDialog(options)
  if (result.canceled || !result.filePaths.length) return null
  return result.filePaths[0]
}

async function readMidi(filePath: string): Promise<MidiFilePayload | null> {  try {
    const buffer = await readFile(filePath)
    return { name: basename(filePath), path: filePath, data: new Uint8Array(buffer) }
  } catch (error) {
    dialog.showErrorBox('无法读取文件', `${filePath}\n${(error as Error).message}`)
    return null
  }
}

const singleInstance = app.requestSingleInstanceLock()
if (!singleInstance) {
  app.quit()
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore()
      mainWindow.focus()
    }
  })

  app.whenReady().then(() => {
    grantMidiPermissions()
    registerIpc()
    // Bring an older library along, then pick up .mid files added to the folder from outside.
    void migrateLegacyLibrary()
      .then(() => scanLibraryFolder())
      .catch(() => undefined)

    // Headless helper: import a sheet page straight from the command line and quit.
    if (launch.sheetUrl) {
      void (async () => {
        let report: string
        try {
          const info = await fetchSheetPage(launch.sheetUrl!)
          const downloaded = await downloadSheetImages(info, join(workRoot(), 'inputs'))
          const pdfPath = await saveSheetPdf(
            downloaded.files,
            join(
              launch.sheetOut && existsSync(launch.sheetOut) ? launch.sheetOut : libraryDir(),
              sheetFileName(downloaded.title, 'pdf')
            ),
            downloaded.title
          )
          report = `SHEET_OK ${JSON.stringify({ title: downloaded.title, pages: downloaded.files.length, pdfPath })}`
        } catch (error) {
          report = `SHEET_FAIL ${(error as Error).message}`
        }
        process.stdout.write(`${report}\n`)
        // Also leave it next to the songs: a GUI binary's stdout is easy to lose on Windows.
        try {
          writeFileSync(join(libraryDir(), 'sheet-url.log'), report, 'utf8')
        } catch {
          /* ignore */
        }
        app.quit()
      })()
      return
    }

    mainWindow = createWindow()
    buildMenu(mainWindow)
    setupOverlay({
      preloadPath: join(__dirname, '../preload/index.js'),
      rendererDir: join(__dirname, '../renderer'),
      onEvent: (event) => mainWindow?.webContents.send('overlay:event', event)
    })
    registerGlobalShortcuts()
    if (launch.openPath) {
      mainWindow.webContents.once('did-finish-load', () => send('open-file', { path: launch.openPath }))
    }

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) {
        mainWindow = createWindow()
        buildMenu(mainWindow)
      }
    })
  })

  app.on('will-quit', () => {
    globalShortcut.unregisterAll()
    closeOverlay()
  })

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit()
  })
}
