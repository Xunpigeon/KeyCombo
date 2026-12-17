import { triggerLabel, type GameProfile } from '../../../shared/game/profile'
import { noteName } from '../../../shared/keyboard'
import { clamp, lowerBoundBy, roundRect } from './canvasUtil'

export const GAME_ROW_COLORS = ['#2f8bff', '#ff9a3c', '#4fd1a5', '#c78bff'] as const

export interface GameColumn {
  /** Pitch of the base key — a column is one physical key of the instrument. */
  baseMidi: number
  rowId: string
  rowIndex: number
  indexInRow: number
  x: number
  width: number
  /** Key cap label, e.g. "Z". */
  keyLabel: string
  /** Note name, e.g. "C3". */
  noteLabel: string
}

export interface GameRowLayout {
  id: string
  label: string
  y: number
  height: number
  columns: GameColumn[]
}

export interface GameLayout {
  width: number
  height: number
  rows: GameRowLayout[]
  columns: GameColumn[]
  byBaseMidi: Map<number, GameColumn>
  /** The judgment line: notes land here. */
  padTop: number
  padHeight: number
  modifierBarHeight: number
  topInset: number
  shiftChips: Array<{ label: string; keyLabel: string; offset: number }>
}

export interface GameLayoutOptions {
  width: number
  height: number
  /** Height of the instrument key pad at the bottom. */
  padHeight: number
  topInset: number
}

export function buildGameLayout(profile: GameProfile, options: GameLayoutOptions): GameLayout {
  const { width, height, topInset } = options
  const padHeight = clamp(options.padHeight, 40, height * 0.7)
  const padTop = height - padHeight
  const modifierBarHeight = profile.shifts.length ? 26 : 0
  const rowsArea = Math.max(60, padHeight - modifierBarHeight)
  const rowHeight = rowsArea / Math.max(1, profile.rows.length)
  const sidePad = 10
  const gap = 6
  const maxCols = Math.max(1, ...profile.rows.map((row) => row.binds.length))
  const cellWidth = (width - sidePad * 2) / maxCols

  const rows: GameRowLayout[] = profile.rows.map((row, rowIndex) => {
    const centered = (maxCols - row.binds.length) / 2
    const columns: GameColumn[] = row.binds.map((bind, indexInRow) => ({
      baseMidi: bind.midi,
      rowId: row.id,
      rowIndex,
      indexInRow,
      x: sidePad + (centered + indexInRow) * cellWidth + gap / 2,
      width: Math.max(8, cellWidth - gap),
      keyLabel: triggerLabel(bind.trigger),
      noteLabel: noteName(bind.midi)
    }))
    return {
      id: row.id,
      label: row.label,
      y: padTop + modifierBarHeight + rowIndex * rowHeight,
      height: rowHeight,
      columns
    }
  })

  const columns = rows.flatMap((row) => row.columns)
  return {
    width,
    height,
    rows,
    columns,
    byBaseMidi: new Map(columns.map((column) => [column.baseMidi, column])),
    padTop,
    padHeight,
    modifierBarHeight,
    topInset,
    shiftChips: profile.shifts.map((shift) => ({
      label: shift.label,
      keyLabel: triggerLabel(shift.trigger),
      offset: shift.offset
    }))
  }
}

/** Everything the renderer needs to know about one falling note. */
export interface SceneNote {
  time: number
  duration: number
  playable: boolean
  /** Column identity: pitch of the base key. */
  baseMidi: number
  /** What the player must press, e.g. "Z" or "中键+Z". */
  label: string
  /** Names of the modifiers this note needs, e.g. ["升半音"]. */
  shiftLabels: string[]
}

export interface GameScene {
  time: number
  duration: number
  /** Seconds visible above the judgment line. */
  lookahead: number
  /** Notes sorted by time. */
  notes: SceneNote[]
  /** Draw without an opaque background (for the overlay window). */
  transparent: boolean
  showKeyPad: boolean
  playing: boolean
}

const MODIFIER_MOUSE_LABEL: Record<string, string> = {
  MouseLeft: '左键',
  MouseMiddle: '中键',
  MouseRight: '右键'
}

export function drawGameScene(
  ctx: CanvasRenderingContext2D,
  layout: GameLayout,
  scene: GameScene
): void {
  const { width, height, padTop, topInset } = layout
  const fallTop = Math.max(0, topInset)
  const fallHeight = Math.max(60, padTop - fallTop)
  const pxPerSecond = fallHeight / Math.max(0.5, scene.lookahead)

  if (!scene.transparent) {
    const gradient = ctx.createLinearGradient(0, fallTop, 0, padTop)
    gradient.addColorStop(0, '#080a10')
    gradient.addColorStop(1, '#0c1018')
    ctx.fillStyle = gradient
    ctx.fillRect(0, 0, width, height)
  } else {
    ctx.clearRect(0, 0, width, height)
  }

  drawColumnGuides(ctx, layout)
  drawNotes(ctx, layout, scene, pxPerSecond, fallTop)
  if (scene.showKeyPad) drawKeyPad(ctx, layout, scene)
  drawJudgmentLine(ctx, layout)
}

function drawColumnGuides(ctx: CanvasRenderingContext2D, layout: GameLayout): void {
  ctx.save()
  ctx.lineWidth = 1
  ctx.strokeStyle = 'rgba(255,255,255,0.05)'
  ctx.beginPath()
  for (const column of layout.columns) {
    const x = Math.round(column.x) + 0.5
    ctx.moveTo(x, 0)
    ctx.lineTo(x, layout.padTop)
  }
  ctx.stroke()

  // faint band per instrument row so the octaves read as groups
  for (const row of layout.rows) {
    ctx.globalAlpha = 0.35
    ctx.strokeStyle = 'rgba(255,255,255,0.07)'
    const y = Math.round(row.y) + 0.5
    ctx.beginPath()
    ctx.moveTo(0, y)
    ctx.lineTo(layout.width, y)
    ctx.stroke()
    ctx.globalAlpha = 1
  }
  ctx.restore()
}

function drawNotes(
  ctx: CanvasRenderingContext2D,
  layout: GameLayout,
  scene: GameScene,
  pxPerSecond: number,
  fallTop: number
): void {
  const notes = scene.notes
  const from = lowerBoundBy(notes, scene.time - 1.5, (note) => note.time)
  ctx.save()
  for (let i = from; i < notes.length; i++) {
    const note = notes[i]
    const delta = note.time - scene.time
    if (delta > scene.lookahead + 0.4) break
    if (!note.playable) continue
    const column = layout.byBaseMidi.get(note.baseMidi)
    if (!column) continue

    const bottom = layout.padTop - delta * pxPerSecond
    const noteHeight = Math.max(8, note.duration * pxPerSecond)
    const top = bottom - noteHeight
    if (bottom < fallTop - 40 || top > layout.padTop + noteHeight) continue

    const passed = note.time < scene.time - 0.02
    const color = GAME_ROW_COLORS[column.rowIndex % GAME_ROW_COLORS.length]
    // Notes sit inside their key's column but stay narrower than it, so dense
    // passages still read as separate falling objects.
    const noteWidth = Math.min(column.width * 0.62, 58)
    const noteX = column.x + (column.width - noteWidth) / 2
    ctx.globalAlpha = passed ? 0.3 : 1
    ctx.fillStyle = color
    roundRect(ctx, noteX, top, noteWidth, noteHeight, Math.min(4, noteWidth / 6))
    ctx.fill()

    if (noteHeight > 4) {
      ctx.globalAlpha = passed ? 0.25 : 0.5
      ctx.fillStyle = '#ffffff'
      ctx.fillRect(noteX + 1, top + 1, noteWidth - 2, Math.min(2, noteHeight / 3))
    }

    const label = note.label ?? ''
    if (label && noteHeight > 14) {
      ctx.globalAlpha = passed ? 0.45 : 0.95
      drawKeyChip(ctx, label, column.x + column.width / 2, bottom - 9, noteWidth)
    }
    ctx.globalAlpha = 1
  }
  ctx.restore()
}

/** Dark key-cap chip with the label the player must press (may be a combo). */
function drawKeyChip(
  ctx: CanvasRenderingContext2D,
  label: string,
  centerX: number,
  centerY: number,
  columnWidth: number
): void {
  const combo = label.includes('+')
  const fontSize = combo ? 9 : 11
  ctx.font = `700 ${fontSize}px "JetBrains Mono", "Cascadia Mono", Consolas, monospace`
  const textWidth = ctx.measureText(label).width
  const chipWidth = Math.max(14, textWidth + 8)
  const chipHeight = fontSize + 6
  const maxWidth = Math.max(columnWidth, columnWidth * 1.8)
  if (chipWidth > maxWidth) return
  roundRect(ctx, centerX - chipWidth / 2, centerY - chipHeight / 2, chipWidth, chipHeight, 3)
  ctx.fillStyle = 'rgba(5,8,13,0.85)'
  ctx.fill()
  ctx.strokeStyle = 'rgba(255,255,255,0.3)'
  ctx.lineWidth = 1
  ctx.stroke()
  ctx.fillStyle = '#eef5ff'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText(label, centerX, centerY + 0.5)
}

function drawKeyPad(ctx: CanvasRenderingContext2D, layout: GameLayout, scene: GameScene): void {
  const activeColumns = new Set<number>()
  const neededShifts = new Set<string>()
  for (const note of scene.notes) {
    const delta = note.time - scene.time
    if (delta < -0.12 || delta > 0.3) continue
    activeColumns.add(note.baseMidi)
    for (const shift of note.shiftLabels) neededShifts.add(shift)
  }

  // pad background
  ctx.save()
  ctx.fillStyle = scene.transparent ? 'rgba(7,9,14,0.55)' : 'rgba(7,9,14,0.92)'
  ctx.fillRect(0, layout.padTop, layout.width, layout.padHeight)

  // modifier chips
  if (layout.modifierBarHeight > 0) {
    ctx.font = '11px "Segoe UI", "PingFang SC", system-ui, sans-serif'
    ctx.textBaseline = 'middle'
    ctx.textAlign = 'left'
    let x = 14
    const y = layout.padTop + layout.modifierBarHeight / 2
    for (const chip of layout.shiftChips) {
      const needed = neededShifts.has(chip.label)
      const text = `${chip.keyLabel} · ${chip.label}`
      const width = ctx.measureText(text).width + 16
      roundRect(ctx, x, y - 9, width, 18, 9)
      ctx.fillStyle = needed ? 'rgba(255,154,61,0.28)' : 'rgba(255,255,255,0.06)'
      ctx.fill()
      ctx.strokeStyle = needed ? 'rgba(255,154,61,0.8)' : 'rgba(255,255,255,0.14)'
      ctx.stroke()
      ctx.fillStyle = needed ? '#ffd9ac' : 'rgba(220,230,240,0.75)'
      ctx.fillText(text, x + 8, y + 0.5)
      x += width + 8
    }
  }

  for (const row of layout.rows) {
    for (const column of row.columns) {
      const active = activeColumns.has(column.baseMidi)
      const color = GAME_ROW_COLORS[column.rowIndex % GAME_ROW_COLORS.length]
      const cellTop = row.y + 4
      const cellHeight = Math.max(20, row.height - 10)
      roundRect(ctx, column.x, cellTop, column.width, cellHeight, 6)
      ctx.fillStyle = active ? `${color}44` : 'rgba(255,255,255,0.05)'
      ctx.fill()
      ctx.strokeStyle = active ? color : 'rgba(255,255,255,0.14)'
      ctx.lineWidth = active ? 2 : 1
      ctx.stroke()

      const capSize = clamp(column.width * 0.34, 10, 18)
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.fillStyle = active ? '#ffffff' : 'rgba(238,245,255,0.92)'
      ctx.font = `700 ${capSize}px "JetBrains Mono", "Cascadia Mono", Consolas, monospace`
      ctx.fillText(column.keyLabel, column.x + column.width / 2, cellTop + cellHeight * 0.42)
      ctx.font = `11px "Segoe UI", "PingFang SC", system-ui, sans-serif`
      ctx.fillStyle = active ? 'rgba(255,255,255,0.8)' : 'rgba(160,175,195,0.85)'
      ctx.fillText(column.noteLabel, column.x + column.width / 2, cellTop + cellHeight * 0.76)
    }
  }
  ctx.restore()
}

function drawJudgmentLine(ctx: CanvasRenderingContext2D, layout: GameLayout): void {
  ctx.save()
  ctx.strokeStyle = 'rgba(255,255,255,0.75)'
  ctx.lineWidth = 2
  ctx.beginPath()
  ctx.moveTo(0, layout.padTop - 1)
  ctx.lineTo(layout.width, layout.padTop - 1)
  ctx.stroke()
  ctx.restore()
}

/** Small helper for overlays that only draw the falling notes. */
export function modifierLabelForMouse(code: string): string {
  return MODIFIER_MOUSE_LABEL[code] ?? code
}