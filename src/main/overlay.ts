import { BrowserWindow, screen } from 'electron'
import { join } from 'node:path'
import type {
  OverlayBounds,
  OverlayConfig,
  OverlayEvent,
  OverlayFrame,
  OverlayOpenResult,
  OverlaySetup
} from '../shared/api'

interface OverlayDeps {
  preloadPath: string
  rendererDir: string
  onEvent: (event: OverlayEvent) => void
}

let overlayWindow: BrowserWindow | null = null
let deps: OverlayDeps | null = null
let lastSetupKey = ''
let boundsTimer: NodeJS.Timeout | null = null

/**
 * Transparent + always-on-top + mouse pass-through is only dependable on Windows.
 * macOS and Linux are deliberately left out instead of shipping a half-working window.
 */
export function isOverlaySupported(): boolean {
  return process.platform === 'win32'
}

export function setupOverlay(dependencies: OverlayDeps): void {
  deps = dependencies
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

export function openOverlay(config: OverlayConfig): OverlayOpenResult {
  if (!isOverlaySupported()) {
    return {
      ok: false,
      supported: false,
      reason: '悬浮窗目前只在 Windows 上提供（macOS 版按计划不做，Linux 上透明/穿透不稳定）'
    }
  }
  if (!deps) return { ok: false, supported: false, reason: '悬浮窗模块未初始化' }

  if (!overlayWindow || overlayWindow.isDestroyed()) {
    const width = Math.round(clamp(config.bounds.width, 200, 4000))
    const height = Math.round(clamp(config.bounds.height, 120, 2000))
    const area = screen.getPrimaryDisplay().workArea
    const x = typeof config.bounds.x === 'number' ? config.bounds.x : Math.round(area.x + (area.width - width) / 2)
    const y =
      typeof config.bounds.y === 'number' ? config.bounds.y : Math.round(area.y + area.height - height - 60)

    overlayWindow = new BrowserWindow({
      x,
      y,
      width,
      height,
      frame: false,
      transparent: true,
      backgroundColor: '#00000000',
      hasShadow: false,
      resizable: true,
      movable: true,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      alwaysOnTop: config.alwaysOnTop,
      show: false,
      webPreferences: {
        preload: deps.preloadPath,
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        backgroundThrottling: false
      }
    })
    overlayWindow.setMenuBarVisibility(false)
    lastSetupKey = ''

    const reportBounds = (): void => {
      if (boundsTimer) clearTimeout(boundsTimer)
      boundsTimer = setTimeout(() => {
        boundsTimer = null
        if (!overlayWindow || overlayWindow.isDestroyed()) return
        const bounds: OverlayBounds = overlayWindow.getBounds()
        deps?.onEvent({ kind: 'bounds', bounds })
      }, 250)
    }

    overlayWindow.on('moved', reportBounds)
    overlayWindow.on('resized', reportBounds)
    overlayWindow.on('closed', () => {
      overlayWindow = null
      lastSetupKey = ''
      deps?.onEvent({ kind: 'closed' })
    })

    void overlayWindow.loadFile(join(deps.rendererDir, 'overlay.html'))
    overlayWindow.once('ready-to-show', () => overlayWindow?.showInactive())
    // Anything pushed before the page was ready is dropped, so force the next push to
    // re-send the static setup (profile, keypad, lookahead).
    overlayWindow.webContents.on('did-finish-load', () => {
      lastSetupKey = ''
    })
  }

  applyOverlayConfig(config)
  if (config.visible) overlayWindow.showInactive()
  return { ok: true, supported: true }
}

export function applyOverlayConfig(config: Partial<OverlayConfig>): void {
  if (!overlayWindow || overlayWindow.isDestroyed()) return

  if (typeof config.opacity === 'number') {
    try {
      overlayWindow.setOpacity(clamp(config.opacity, 0.2, 1))
    } catch {
      /* not supported on this platform */
    }
  }
  if (typeof config.alwaysOnTop === 'boolean') {
    overlayWindow.setAlwaysOnTop(config.alwaysOnTop, 'screen-saver')
  }
  if (typeof config.clickThrough === 'boolean') {
    overlayWindow.setIgnoreMouseEvents(config.clickThrough, { forward: true })
  }
  if (config.bounds) {
    const bounds = overlayWindow.getBounds()
    const width = Math.round(clamp(config.bounds.width, 200, 4000))
    const height = Math.round(clamp(config.bounds.height, 120, 2000))
    const x = typeof config.bounds.x === 'number' ? Math.round(config.bounds.x) : bounds.x
    const y = typeof config.bounds.y === 'number' ? Math.round(config.bounds.y) : bounds.y
    if (bounds.width !== width || bounds.height !== height || bounds.x !== x || bounds.y !== y) {
      overlayWindow.setBounds({ x, y, width, height })
    }
  }
  if (typeof config.visible === 'boolean') {
    if (config.visible) overlayWindow.showInactive()
    else overlayWindow.hide()
  }
}

/** Pushes a scene to the overlay. The static part is only re-sent when it changes. */
export function pushOverlay(setup: OverlaySetup, frame: OverlayFrame): void {
  if (!overlayWindow || overlayWindow.isDestroyed()) return
  const key = [
    setup.profile.id,
    setup.profile.profileVersion,
    setup.showKeyPad,
    setup.clickThrough,
    Math.round(setup.padHeight),
    setup.lookahead,
    setup.profile.rows.map((row) => `${row.id}:${row.binds.map((bind) => `${bind.midi}${bind.trigger.code}`).join(',')}`).join('|'),
    setup.profile.shifts.map((shift) => `${shift.id}:${shift.trigger.code}:${shift.offset}`).join('|')
  ].join('/')
  if (key !== lastSetupKey) {
    lastSetupKey = key
    overlayWindow.webContents.send('overlay:setup', setup)
  }
  overlayWindow.webContents.send('overlay:frame', frame)
}

export function closeOverlay(): void {
  if (overlayWindow && !overlayWindow.isDestroyed()) overlayWindow.close()
  overlayWindow = null
}

export function hasOverlay(): boolean {
  return !!overlayWindow && !overlayWindow.isDestroyed()
}