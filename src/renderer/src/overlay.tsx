/**
 * Overlay window entry: draws the game waterfall on a transparent background.
 * The main window owns the clock and the adapted plan; this page only renders the
 * scene it is handed, so there is exactly one source of truth for timing.
 */
import type { OverlayFrame, OverlaySetup } from '../../shared/api'
import { buildGameLayout, drawGameScene, type GameLayout } from './core/gameRender'

const canvas = document.getElementById('stage') as HTMLCanvasElement
const grip = document.getElementById('grip') as HTMLDivElement
const titleEl = document.getElementById('title') as HTMLSpanElement
const closeButton = document.getElementById('close') as HTMLButtonElement
const ctx = canvas.getContext('2d', { alpha: true })

if (!ctx) throw new Error('无法创建悬浮窗画布')

let setup: OverlaySetup | null = null
let frame: OverlayFrame | null = null
let layout: GameLayout | null = null
let dpr = 1

closeButton.addEventListener('click', () => {
  void window.api.overlayClose()
})

window.api.onOverlaySetup((next) => {
  setup = next
  layout = null
  document.body.classList.toggle('nogrip', next.clickThrough)
  grip.classList.toggle('hidden', next.clickThrough)
  titleEl.textContent = `${next.profile.name} · ${next.profile.instrument}`
  resize()
})

window.api.onOverlayFrame((next) => {
  frame = next
})

function resize(): void {
  dpr = Math.min(2, Math.max(1, window.devicePixelRatio || 1))
  const cssWidth = canvas.clientWidth || window.innerWidth
  const cssHeight = canvas.clientHeight || window.innerHeight
  const width = Math.max(1, Math.round(cssWidth * dpr))
  const height = Math.max(1, Math.round(cssHeight * dpr))
  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width
    canvas.height = height
  }
  layout = null
}

window.addEventListener('resize', resize)
resize()

function frameLoop(): void {
  if (setup && ctx) {
    const cssWidth = canvas.clientWidth
    const cssHeight = canvas.clientHeight
    if (!layout) {
      layout = buildGameLayout(setup.profile, {
        width: cssWidth,
        height: cssHeight,
        padHeight: setup.showKeyPad ? setup.padHeight : 56,
        topInset: 0
      })
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    drawGameScene(ctx, layout, {
      time: frame?.time ?? 0,
      duration: frame?.duration ?? 0,
      lookahead: setup.lookahead,
      notes: (frame?.notes ?? []).map((note) => ({
        time: note.time,
        duration: note.duration,
        playable: true,
        baseMidi: note.baseMidi,
        label: note.label,
        shiftLabels: note.shiftLabels
      })),
      transparent: true,
      showKeyPad: setup.showKeyPad,
      playing: frame?.playing ?? false
    })
  }
  requestAnimationFrame(frameLoop)
}

requestAnimationFrame(frameLoop)