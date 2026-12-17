import type { Settings } from '../../../shared/types'
import {
  buildKeyboardLayout,
  noteName,
  pitchClassName,
  whiteKeyCount,
  BLACK_KEY_HEIGHT_RATIO,
  type KeyboardLayout,
  type KeyGeometry
} from '../../../shared/keyboard'
import type { Engine } from './engine'
import { roundRect } from './canvasUtil'
import { TRACK_PALETTE } from './store'

export interface RenderExtras {
  hoverMidi: number | null
  ruler: boolean
  showAlignmentGuides: boolean
  /** Piano key the user is currently binding in the key-mapping editor. */
  learnMidi: number | null
  highlightMidis: number[]
  /** MIDI note -> computer key label, drawn on the falling notes. Null hides them. */
  keyHints: Map<number, string> | null
}

export interface LayoutMetrics {
  cssWidth: number
  cssHeight: number
  keybedHeight: number
  judgmentY: number
  fallTop: number
  fallHeight: number
  pxPerSecond: number
  layout: KeyboardLayout
  pxPerMm: number
}

export function computeLayout(
  settings: Settings,
  cssWidth: number,
  cssHeight: number,
  topInset: number
): LayoutMetrics {
  const keybedHeight = Math.max(24, Math.min(settings.keyboard.keybedHeightPx, cssHeight * 0.75))
  let judgmentY = cssHeight - keybedHeight + settings.view.judgmentOffsetPx
  judgmentY = Math.max(topInset + 90, Math.min(cssHeight - 8, judgmentY))
  const fallTop = Math.max(0, topInset)
  const fallHeight = Math.max(80, judgmentY - fallTop)

  // "Fill the window" keeps the keys readable on any screen size — including the very
  // first launch — until the user sets a width by hand.
  const whites = Math.max(1, whiteKeyCount(settings.keyboard.firstMidi, settings.keyboard.keyCount))
  const fitToWindow = settings.keyboard.fitToWindow
  const whiteWidthPx = fitToWindow
    ? Math.max(4, (cssWidth - 2) / whites)
    : settings.keyboard.whiteWidthPx

  const layout = buildKeyboardLayout({
    firstMidi: settings.keyboard.firstMidi,
    keyCount: settings.keyboard.keyCount,
    whiteWidth: whiteWidthPx,
    blackRatio: settings.keyboard.blackRatio,
    originX: fitToWindow ? 1 : settings.keyboard.originOffsetPx
  })
  const pxPerMm = whiteWidthPx / Math.max(1, settings.physical.whiteKeyMm)
  return {
    cssWidth,
    cssHeight,
    keybedHeight,
    judgmentY,
    fallTop,
    fallHeight,
    pxPerSecond: fallHeight / settings.view.lookaheadSec,
    layout,
    pxPerMm
  }
}

function isWrongFlash(engine: Engine, midi: number): boolean {
  const wrong = engine.lastWrongNote
  if (!wrong || wrong.midi !== midi) return false
  return performance.now() - wrong.at < 320
}

function lowerBound(values: number[], target: number): number {
  let low = 0
  let high = values.length
  while (low < high) {
    const mid = (low + high) >> 1
    if (values[mid] < target) low = mid + 1
    else high = mid
  }
  return low
}

const HAND_COLORS = ['#2f8bff', '#ff9a3c', '#8b95a3']
const PRESSED_WHITE = '#2fd6a5'
const PRESSED_BLACK = '#1c8f6d'

export class RollRenderer {
  private ctx: CanvasRenderingContext2D
  private dpr = 1

  constructor(private canvas: HTMLCanvasElement) {
    const ctx = canvas.getContext('2d', { alpha: false })
    if (!ctx) throw new Error('无法创建 2D 画布上下文')
    this.ctx = ctx
  }

  resize(cssWidth: number, cssHeight: number, dpr: number): void {
    this.dpr = Math.min(2, Math.max(1, dpr))
    const width = Math.max(1, Math.round(cssWidth * this.dpr))
    const height = Math.max(1, Math.round(cssHeight * this.dpr))
    if (this.canvas.width !== width || this.canvas.height !== height) {
      this.canvas.width = width
      this.canvas.height = height
      this.canvas.style.width = `${cssWidth}px`
      this.canvas.style.height = `${cssHeight}px`
    }
  }

  draw(engine: Engine, settings: Settings, metrics: LayoutMetrics, extras: RenderExtras): void {
    const ctx = this.ctx
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0)
    ctx.clearRect(0, 0, metrics.cssWidth, metrics.cssHeight)
    ctx.fillStyle = '#07080c'
    ctx.fillRect(0, 0, metrics.cssWidth, metrics.cssHeight)

    this.drawColumns(metrics)
    this.drawGrid(engine, settings, metrics)
    this.drawLoopRegion(engine, settings, metrics)
    this.drawNotes(engine, settings, metrics, extras)
    this.drawKeyboardKeys(engine, settings, metrics, extras)
    this.drawGateMarkers(engine, metrics)
    this.drawJudgmentLine(metrics)
    this.drawLearnHighlight(metrics, extras)
    if (extras.showAlignmentGuides) this.drawAlignmentGuides(metrics)
    if (extras.ruler) this.drawRuler(metrics)
  }

  /** Marks the key being rebound, plus its column, so it is obvious what is being bound. */
  private drawLearnHighlight(metrics: LayoutMetrics, extras: RenderExtras): void {
    const { layout, judgmentY } = metrics
    const full = Math.max(20, metrics.cssHeight - judgmentY)
    const ctx = this.ctx
    const pulse = 0.62 + 0.38 * Math.sin(performance.now() / 240)

    // Already bound keys get a quiet tint so the span of the mapping is visible.
    for (const midi of extras.highlightMidis) {
      if (midi === extras.learnMidi) continue
      const key = layout.byMidi.get(midi)
      if (!key) continue
      const keyHeight = key.black ? full * BLACK_KEY_HEIGHT_RATIO : full
      ctx.fillStyle = 'rgba(58,160,255,0.18)'
      roundRect(ctx, key.x + 1, judgmentY + 1, key.width - 2, keyHeight - 2, 3)
      ctx.fill()
    }

    const target = extras.learnMidi
    if (target === null) return
    const key = layout.byMidi.get(target)
    if (!key) return
    ctx.save()
    ctx.fillStyle = `rgba(58,160,255,${0.07 + 0.05 * pulse})`
    ctx.fillRect(key.x, 0, key.width, judgmentY)
    const keyHeight = key.black ? full * BLACK_KEY_HEIGHT_RATIO : full
    ctx.fillStyle = `rgba(58,160,255,${0.3 + 0.28 * pulse})`
    roundRect(ctx, key.x + 1, judgmentY + 1, key.width - 2, keyHeight - 2, 3)
    ctx.fill()
    ctx.strokeStyle = '#66c0ff'
    ctx.lineWidth = 2
    ctx.stroke()
    ctx.restore()
  }

  private drawColumns(metrics: LayoutMetrics): void {
    const ctx = this.ctx
    ctx.fillStyle = '#0d1017'
    if (metrics.layout.originX > 0) ctx.fillRect(0, 0, metrics.layout.originX, metrics.judgmentY)
    const right = metrics.layout.originX + metrics.layout.totalWidth
    if (right < metrics.cssWidth) ctx.fillRect(right, 0, metrics.cssWidth - right, metrics.judgmentY)

    ctx.strokeStyle = 'rgba(255,255,255,0.075)'
    ctx.lineWidth = 1
    ctx.beginPath()
    for (const key of metrics.layout.keys) {
      if (key.black) continue
      const x = Math.round(key.x) + 0.5
      ctx.moveTo(x, 0)
      ctx.lineTo(x, metrics.judgmentY)
    }
    ctx.stroke()
  }

  private drawGrid(engine: Engine, settings: Settings, metrics: LayoutMetrics): void {
    if (!settings.view.showBeatLines || !engine.song) return
    const ctx = this.ctx
    const { pxPerSecond, judgmentY, fallTop } = metrics
    const from = engine.time - 0.05
    const to = engine.time + settings.view.lookaheadSec + 0.2

    const beats = engine.song.beatTimes
    const bars = engine.song.barTimes
    const startBeat = Math.max(0, lowerBound(beats, from))
    ctx.lineWidth = 1
    ctx.strokeStyle = 'rgba(255,255,255,0.10)'
    ctx.beginPath()
    for (let i = startBeat; i < beats.length; i++) {
      const t = beats[i]
      if (t > to) break
      const y = Math.round(judgmentY - (t - engine.time) * pxPerSecond) + 0.5
      if (y < fallTop || y > judgmentY) continue
      ctx.moveTo(0, y)
      ctx.lineTo(metrics.cssWidth, y)
    }
    ctx.stroke()

    const startBar = Math.max(0, lowerBound(bars, from))
    ctx.strokeStyle = 'rgba(255,255,255,0.26)'
    ctx.beginPath()
    for (let i = startBar; i < bars.length; i++) {
      const t = bars[i]
      if (t > to) break
      const y = Math.round(judgmentY - (t - engine.time) * pxPerSecond) + 0.5
      if (y < fallTop || y > judgmentY) continue
      ctx.moveTo(0, y)
      ctx.lineTo(metrics.cssWidth, y)
    }
    ctx.stroke()
  }

  private drawLoopRegion(engine: Engine, settings: Settings, metrics: LayoutMetrics): void {
    const practice = settings.practice
    if (!practice.loopEnabled || practice.loopEnd <= practice.loopStart) return
    const ctx = this.ctx
    const yStart = metrics.judgmentY - (practice.loopStart - engine.time) * metrics.pxPerSecond
    const yEnd = metrics.judgmentY - (practice.loopEnd - engine.time) * metrics.pxPerSecond
    const top = Math.max(metrics.fallTop, Math.min(yStart, yEnd))
    const bottom = Math.min(metrics.judgmentY, Math.max(yStart, yEnd))
    if (bottom <= top) return
    ctx.save()
    ctx.fillStyle = 'rgba(90,170,255,0.10)'
    ctx.fillRect(0, top, metrics.cssWidth, bottom - top)
    ctx.strokeStyle = 'rgba(90,170,255,0.7)'
    ctx.lineWidth = 2
    ctx.beginPath()
    ctx.moveTo(0, top)
    ctx.lineTo(metrics.cssWidth, top)
    ctx.moveTo(0, bottom)
    ctx.lineTo(metrics.cssWidth, bottom)
    ctx.stroke()
    ctx.restore()
  }

  private drawNotes(engine: Engine, settings: Settings, metrics: LayoutMetrics, extras: RenderExtras): void {
    const ctx = this.ctx
    const { layout, pxPerSecond, judgmentY, fallTop } = metrics
    const notes = engine.notes
    const lookahead = settings.view.lookaheadSec
    const minHeight = settings.view.minNoteHeightPx
    const gateNotes = new Set(engine.gateNotes)
    const now = performance.now()
    const from = engine.visibleFrom(lookahead)

    const first = layout.firstMidi
    const last = layout.lastMidi

    for (let i = from; i < notes.length; i++) {
      const note = notes[i]
      const delta = note.time - engine.time
      if (delta > lookahead + 0.35) break

      const effective = engine.effMidi[i]
      const inRange = effective >= first && effective <= last
      const playable = engine.playable[i] === 1
      if (!playable && !(inRange === false && settings.view.outOfRange === 'ghost')) continue
      if (!inRange && settings.view.outOfRange === 'hide') continue

      const keyMidi = inRange ? effective : effective < first ? first : last
      const key = layout.byMidi.get(keyMidi)
      if (!key) continue

      const bottom = judgmentY - delta * pxPerSecond
      const height = Math.max(minHeight, note.duration * pxPerSecond)
      const top = bottom - height
      if (bottom < fallTop - 60 || top > judgmentY + height) continue

      const x = key.x + 1
      const width = Math.max(2, key.width - 2)
      const passed = note.time < engine.time - 0.02
      const isGate = gateNotes.has(i)
      const satisfied = engine.isSatisfied(i)

      let color = this.noteColor(engine, settings, i)
      let alpha = 1
      if (!playable) alpha = 0.3
      else if (passed && settings.view.dimPastNotes) alpha = 0.32
      else if (passed) alpha = 0.6

      ctx.globalAlpha = alpha
      ctx.fillStyle = color
      roundRect(ctx, x, top, width, height, Math.min(4, width / 6, height / 2))
      ctx.fill()

      if (!playable) {
        ctx.globalAlpha = alpha * 0.9
        ctx.setLineDash([4, 4])
        ctx.strokeStyle = color
        ctx.lineWidth = 1
        ctx.stroke()
        ctx.setLineDash([])
      } else if (height > 6) {
        ctx.globalAlpha = alpha * 0.55
        ctx.fillStyle = '#ffffff'
        ctx.fillRect(x + 1, top + 1, width - 2, Math.min(2, height / 3))
      }

      if (isGate) {
        const pulse = 0.55 + 0.45 * Math.sin(now / 190)
        ctx.globalAlpha = 0.95
        ctx.strokeStyle = satisfied ? 'rgba(80,230,170,0.85)' : `rgba(255,255,255,${0.45 + 0.5 * pulse})`
        ctx.lineWidth = 2
        roundRect(ctx, x - 1, top - 1, width + 2, height + 2, Math.min(5, width / 5))
        ctx.stroke()
        ctx.save()
        ctx.globalAlpha = 0.16 * pulse
        ctx.fillStyle = '#ffffff'
        roundRect(ctx, x - 3, top - 3, width + 6, height + 6, 6)
        ctx.fill()
        ctx.restore()
      }

      if (settings.view.showNoteNames && height > 13 && width > 16) {
        ctx.globalAlpha = Math.min(1, alpha + 0.25)
        ctx.fillStyle = 'rgba(6,8,12,0.85)'
        const fontSize = Math.min(13, Math.max(9, width * 0.34))
        ctx.font = `600 ${fontSize}px "Segoe UI", "PingFang SC", system-ui, sans-serif`
        ctx.textAlign = 'center'
        ctx.textBaseline = 'middle'
        ctx.fillText(pitchClassName(note.midi), x + width / 2, Math.min(top + 9, bottom - 6))
      }

      if (extras.keyHints && playable && !passed) {
        const hint = extras.keyHints.get(effective)
        if (hint) {
          ctx.globalAlpha = Math.min(1, alpha + 0.4)
          this.drawKeyHintChip(hint, x, width, bottom, height)
        }
      }

      ctx.globalAlpha = 1
    }
  }

  /** Key-cap chip on a falling note, telling the player which computer key to press. */
  private drawKeyHintChip(label: string, x: number, width: number, bottom: number, height: number): void {
    const ctx = this.ctx
    const fontSize = Math.max(9, Math.min(15, Math.round(width * 0.44)))
    const chipHeight = fontSize + 7
    if (height < chipHeight + 6 || width < 12) return
    ctx.font = `700 ${fontSize}px "JetBrains Mono", "Cascadia Mono", Consolas, monospace`
    const textWidth = ctx.measureText(label).width
    const chipWidth = Math.min(width - 3, Math.max(14, textWidth + 9))
    const centerX = x + width / 2
    const centerY = bottom - chipHeight / 2 - 4
    roundRect(ctx, centerX - chipWidth / 2, centerY - chipHeight / 2, chipWidth, chipHeight, 4)
    ctx.fillStyle = 'rgba(6,9,15,0.82)'
    ctx.fill()
    ctx.strokeStyle = 'rgba(255,255,255,0.35)'
    ctx.lineWidth = 1
    ctx.stroke()
    ctx.fillStyle = '#eef5ff'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText(label, centerX, centerY + 0.5)
  }

  private noteColor(engine: Engine, settings: Settings, index: number): string {
    const note = engine.notes[index]
    switch (settings.view.colorBy) {
      case 'track':
        return TRACK_PALETTE[note.track % TRACK_PALETTE.length]
      case 'pitch': {
        const pc = ((note.midi % 12) + 12) % 12
        return `hsl(${pc * 30} 70% 60%)`
      }
      default:
        return HAND_COLORS[engine.handOf[index]] ?? HAND_COLORS[2]
    }
  }

  private drawKeyboardKeys(
    engine: Engine,
    settings: Settings,
    metrics: LayoutMetrics,
    extras: RenderExtras
  ): void {
    const ctx = this.ctx
    const { layout, keybedHeight, judgmentY, cssHeight } = metrics
    const height = Math.max(20, cssHeight - judgmentY)
    const blackHeight = height * BLACK_KEY_HEIGHT_RATIO
    const labelSize = Math.max(8, Math.min(20, layout.whiteWidth * 0.34))
    const labelMode = settings.keyboard.keyLabels
    // Wait mode: the keys the player has to hit right now (see drawGateMarkers).
    const gateMidis = this.gateMidis(engine)

    const drawWhite = (key: KeyGeometry) => {
      const held = engine.isHeld(key.midi)
      const hover = extras.hoverMidi === key.midi
      const wrong = isWrongFlash(engine, key.midi)
      const gradient = ctx.createLinearGradient(0, judgmentY, 0, judgmentY + height)
      if (wrong) {
        gradient.addColorStop(0, '#ff6b8a')
        gradient.addColorStop(1, '#8f2340')
      } else if (held) {
        gradient.addColorStop(0, PRESSED_WHITE)
        gradient.addColorStop(1, '#1a9a76')
      } else if (hover) {
        gradient.addColorStop(0, '#ffffff')
        gradient.addColorStop(1, '#ccd6e2')
      } else {
        gradient.addColorStop(0, '#f7f9fb')
        gradient.addColorStop(1, '#d5dbe3')
      }
      ctx.fillStyle = gradient
      roundRect(ctx, key.x + 0.5, judgmentY, key.width - 1, height - 2, 3)
      ctx.fill()
      ctx.strokeStyle = 'rgba(0,0,0,0.45)'
      ctx.lineWidth = 1
      ctx.stroke()
      // Painted here, before the black keys, so a black key never gets tinted over.
      if (gateMidis.has(key.midi)) this.paintGateKey(key, judgmentY, height)
    }

    const drawBlack = (key: KeyGeometry) => {
      const held = engine.isHeld(key.midi)
      const hover = extras.hoverMidi === key.midi
      const wrong = isWrongFlash(engine, key.midi)
      const heightBlack = blackHeight
      const gradient = ctx.createLinearGradient(0, judgmentY, 0, judgmentY + heightBlack)
      if (wrong) {
        gradient.addColorStop(0, '#ff6b8a')
        gradient.addColorStop(1, '#7a1b34')
      } else if (held) {
        gradient.addColorStop(0, PRESSED_BLACK)
        gradient.addColorStop(1, '#0d5a45')
      } else if (hover) {
        gradient.addColorStop(0, '#3b4553')
        gradient.addColorStop(1, '#10141b')
      } else {
        gradient.addColorStop(0, '#2a2f38')
        gradient.addColorStop(1, '#0b0e13')
      }
      ctx.fillStyle = gradient
      roundRect(ctx, key.x + 0.5, judgmentY, key.width - 1, heightBlack, 3)
      ctx.fill()
      ctx.strokeStyle = 'rgba(0,0,0,0.8)'
      ctx.lineWidth = 1
      ctx.stroke()
      if (gateMidis.has(key.midi)) this.paintGateKey(key, judgmentY, heightBlack)
    }

    for (const key of layout.keys) if (!key.black) drawWhite(key)
    for (const key of layout.keys) if (key.black) drawBlack(key)

    if (labelMode === 'none') return
    ctx.textAlign = 'center'
    ctx.textBaseline = 'alphabetic'
    for (const key of layout.keys) {
      const isC = key.midi % 12 === 0
      if (labelMode === 'c' && !isC) continue
      const label = labelMode === 'all' ? noteName(key.midi) : `C${Math.floor(key.midi / 12) - 1}`
      if (key.black) {
        if (labelMode !== 'all') continue
        ctx.fillStyle = 'rgba(220,230,240,0.75)'
        ctx.font = `500 ${Math.max(7, labelSize * 0.62)}px "Segoe UI", system-ui, sans-serif`
        ctx.fillText(label, key.x + key.width / 2, judgmentY + blackHeight - 5)
      } else {
        ctx.fillStyle = isC ? 'rgba(20,40,80,0.95)' : 'rgba(30,40,55,0.55)'
        ctx.font = `${isC ? 700 : 500} ${labelSize}px "Segoe UI", "PingFang SC", system-ui, sans-serif`
        ctx.fillText(label, key.x + key.width / 2, judgmentY + height - 7)
      }
    }
  }

  /** Effective pitches the player has to press right now (empty outside wait mode). */
  private gateMidis(engine: Engine): Set<number> {
    const out = new Set<number>()
    if (!engine.config.waitMode) return out
    for (const index of engine.gateNotes) out.add(engine.effMidi[index])
    return out
  }

  /**
   * Wait mode: make a single key unmistakable — a pulsing amber wash plus a glowing edge.
   *
   * The falling note already stops on the judgment line, but on a wide screen the eye is
   * on the keyboard, not on the note. Called from inside drawWhite/drawBlack so the wash
   * lands in the right z-order (a white key's highlight must sit *under* the black keys
   * that overlap its edges).
   */
  private paintGateKey(key: KeyGeometry, y: number, height: number): void {
    const ctx = this.ctx
    const pulse = 0.5 + 0.5 * Math.sin(performance.now() / 260)
    ctx.save()
    ctx.shadowColor = `rgba(255,190,70,${0.75 + 0.25 * pulse})`
    ctx.shadowBlur = 16 + 14 * pulse
    const wash = ctx.createLinearGradient(0, y, 0, y + height)
    wash.addColorStop(0, `rgba(255,214,102,${0.55 + 0.28 * pulse})`)
    wash.addColorStop(1, `rgba(255,168,40,${0.3 + 0.22 * pulse})`)
    ctx.fillStyle = wash
    roundRect(ctx, key.x + 1, y + 1, key.width - 2, height - 2, 3)
    ctx.fill()
    ctx.strokeStyle = `rgba(255,244,204,${0.8 + 0.2 * pulse})`
    ctx.lineWidth = 2
    ctx.stroke()
    ctx.restore()
  }

  /** A small triangle above the judgment line for each gated key, pointing down at it. */
  private drawGateMarkers(engine: Engine, metrics: LayoutMetrics): void {
    const gateMidis = this.gateMidis(engine)
    if (gateMidis.size === 0) return
    const ctx = this.ctx
    const { layout, judgmentY } = metrics
    const pulse = 0.5 + 0.5 * Math.sin(performance.now() / 260)
    for (const midi of gateMidis) {
      const key = layout.byMidi.get(midi)
      if (!key) continue
      const cx = key.x + key.width / 2
      const tip = judgmentY - 3
      const size = Math.min(11, Math.max(7, key.width * 0.34))
      ctx.save()
      ctx.globalAlpha = 0.65 + 0.35 * pulse
      ctx.fillStyle = '#ffd166'
      ctx.beginPath()
      ctx.moveTo(cx, tip)
      ctx.lineTo(cx - size / 2, tip - size)
      ctx.lineTo(cx + size / 2, tip - size)
      ctx.closePath()
      ctx.fill()
      ctx.restore()
    }
  }

  private drawJudgmentLine(metrics: LayoutMetrics): void {
    const ctx = this.ctx
    const y = metrics.judgmentY
    ctx.save()
    ctx.strokeStyle = 'rgba(255,255,255,0.85)'
    ctx.lineWidth = 2
    ctx.beginPath()
    ctx.moveTo(0, y - 1)
    ctx.lineTo(metrics.cssWidth, y - 1)
    ctx.stroke()
    ctx.restore()
  }

  private drawAlignmentGuides(metrics: LayoutMetrics): void {
    const ctx = this.ctx
    const { layout } = metrics
    ctx.save()
    ctx.strokeStyle = 'rgba(120,220,255,0.75)'
    ctx.lineWidth = 2
    ctx.setLineDash([8, 6])
    ctx.beginPath()
    ctx.moveTo(layout.originX, 0)
    ctx.lineTo(layout.originX, metrics.cssHeight)
    ctx.stroke()
    ctx.beginPath()
    ctx.moveTo(layout.originX + layout.totalWidth, 0)
    ctx.lineTo(layout.originX + layout.totalWidth, metrics.cssHeight)
    ctx.stroke()
    ctx.restore()
  }

  private drawRuler(metrics: LayoutMetrics): void {
    const ctx = this.ctx
    const pxPerMm = metrics.pxPerMm
    if (!(pxPerMm > 0)) return
    const top = 0
    const height = 46
    ctx.save()
    ctx.fillStyle = 'rgba(8,10,16,0.92)'
    ctx.fillRect(0, top, metrics.cssWidth, height)
    ctx.strokeStyle = 'rgba(120,220,255,0.9)'
    ctx.fillStyle = 'rgba(200,230,255,0.9)'
    ctx.lineWidth = 1
    ctx.font = '11px "Segoe UI", system-ui, sans-serif'
    ctx.textAlign = 'left'
    ctx.textBaseline = 'top'
    const stepMm = pxPerMm < 0.6 ? 20 : 10
    const totalMm = metrics.cssWidth / pxPerMm
    for (let mm = 0; mm <= totalMm; mm += stepMm) {
      const x = Math.round(mm * pxPerMm) + 0.5
      const major = mm % (stepMm * 5) === 0
      ctx.beginPath()
      ctx.moveTo(x, top)
      ctx.lineTo(x, top + (major ? height - 12 : 8))
      ctx.stroke()
      if (major) ctx.fillText(`${mm / 10}cm`, x + 3, top + height - 13)
    }
    ctx.restore()
  }
}
