import type { NoteEvent } from '../../../shared/types'

/**
 * Key-light output for "smart pianos" — the ones whose keys can glow.
 *
 * Protocol reverse-engineered from `libMidiDispatcher.so` of the companion app
 * 简谱学钢琴 (com.chongchong.easypiano.notation 1.0.7, 虫虫钢琴) — see
 * `MidiDispatcher::controlLight` / `resetLights` / `handshake` — then confirmed on a
 * 特伦斯 TS04.
 *
 * Every message has the shape `F0 <payload length> <command> <payload…> F7`:
 *
 *   handshake   F0 01 7F F7                  puts the piano into MIDI-driven light mode
 *   lights off  F0 01 10 F7                  clears every lit key
 *   set a key   F0 03 11 <flags> <note> F7   flags = 0x10 | (on ? 1 : 0) | colour
 *
 * A plain Note On does *not* light anything on these pianos — they only react to the
 * SysEx above, and they only do it with `midiSysex` permission granted.
 */

export const LIGHT_COMMAND = 0x11
export const LIGHT_RESET_COMMAND = 0x10
export const LIGHT_HANDSHAKE_COMMAND = 0x7f

export const HANDSHAKE_MESSAGE: readonly number[] = [0xf0, 0x01, 0x7f, 0xf7]
export const RESET_MESSAGE: readonly number[] = [0xf0, 0x01, 0x10, 0xf7]

const FLAG_BASE = 0x10
const FLAG_ON = 0x01

/** Colour of the key the player has to press right now. */
export const COLOUR_PRIMARY = 0x04
/**
 * The protocol carries a second colour, but a 特伦斯 TS04 renders it exactly like the
 * first one (checked against every value of the flags nibble), so nothing uses it yet.
 */
export const COLOUR_SECONDARY = 0x08

/** Notes starting within this many seconds of each other count as one chord. */
export const GROUP_EPSILON = 0.004

/** The SysEx that turns one key on or off. */
export function lightMessage(note: number, on: boolean, colour: number = COLOUR_PRIMARY): number[] {
  const value = Math.max(0, Math.min(127, Math.round(note)))
  const tint = colour === COLOUR_SECONDARY ? COLOUR_SECONDARY : COLOUR_PRIMARY
  const flags = FLAG_BASE | (on ? FLAG_ON : 0) | tint
  return [0xf0, 0x03, LIGHT_COMMAND, flags, value, 0xf7]
}

export interface LightSelectionInput {
  /** All notes of the song, sorted by time. */
  notes: NoteEvent[]
  /** Effective (possibly octave-folded) pitch per note — the same one that gets drawn. */
  effMidi: Int16Array
  /** 1 when the note is playable (visible track, hand filter, inside the keyboard range). */
  playable: Uint8Array
  /** Current playhead, in seconds. */
  time: number
  /**
   * Notes this close together light up as one chord, in seconds.
   *
   * A human-played recording spreads a chord across the hands by a few milliseconds; with
   * only `GROUP_EPSILON` the two hands would light up one after the other. This widens the
   * *lighting* group only — the score and the wait-mode gate keep their own timing.
   */
  chordToleranceSec: number
  /** Upper bound on how many keys one chord may light. */
  maxLights: number
}

/**
 * The keys that should be glowing right now: exactly the next chord to be played.
 *
 * Deliberately *not* a look-ahead window — the piano is a "where do I go next" pointer,
 * and lighting everything inside a few seconds just turns the keyboard into a blue slab.
 *
 * Only playable notes are considered, exactly like the wait-mode gate: a hidden track,
 * a filtered hand or an out-of-range note must never light a key, otherwise the light
 * would point at something the player cannot press.
 */
export function selectLights(input: LightSelectionInput): Map<number, number> {
  const lights = new Map<number, number>()
  const limit = Math.floor(input.maxLights)
  if (limit <= 0 || input.notes.length === 0) return lights

  // A note the playhead has only just passed still counts as "next", which is what makes
  // the light sit still in wait mode while the player is holding the chord down.
  const from = input.time - GROUP_EPSILON
  const tolerance = Math.max(GROUP_EPSILON, input.chordToleranceSec)
  let groupTime: number | null = null

  for (let i = lowerBound(input.notes, from); i < input.notes.length; i++) {
    const note = input.notes[i]
    if (groupTime !== null && note.time > groupTime + tolerance) break
    if (input.playable[i] !== 1) continue
    if (groupTime === null) groupTime = note.time
    if (lights.size >= limit) break
    // Repeated pitches in one chord collapse into a single lit key.
    if (!lights.has(input.effMidi[i])) lights.set(input.effMidi[i], COLOUR_PRIMARY)
  }
  return lights
}

export interface LightPlan {
  messages: number[][]
  /** The keys that are lit once `messages` have been sent. */
  lit: Map<number, number>
}

/**
 * Diff two light states into the smallest set of SysEx messages.
 *
 * The lights mirror the score exactly: a key is lit while it is the next thing to play and
 * goes dark as soon as it is played or passed. Nothing here reacts to the player's fingers —
 * "press a key and it lights up" is the piano's own local feedback, not ours.
 */
export function planLightChanges(
  lit: ReadonlyMap<number, number>,
  target: ReadonlyMap<number, number>
): LightPlan {
  const messages: number[][] = []
  const next = new Map<number, number>()

  for (const [midi, colour] of target) {
    const previous = lit.get(midi)
    if (previous !== colour) messages.push(lightMessage(midi, true, colour))
    next.set(midi, colour)
  }
  for (const [midi, colour] of lit) {
    if (target.has(midi)) continue
    messages.push(lightMessage(midi, false, colour))
  }
  return { messages, lit: next }
}

export interface LightDevice {
  id: string
  name: string
  manufacturer: string
}

export interface LightOutputHandlers {
  onDevices(devices: LightDevice[]): void
  onStatus(status: string): void
  /** Every frame actually handed to the driver, plus anything that went wrong. */
  onLog(line: string): void
}

export interface LightOutput {
  refresh(): Promise<void>
  select(id: string | null): Promise<void>
  /** Send raw messages, e.g. the handshake or an all-off. */
  send(messages: ReadonlyArray<readonly number[]>): void
  dispose(): void
}

/**
 * Web MIDI output side of the lights. SysEx needs its own permission, which the main
 * process already grants (`midiSysex` in `ALLOWED_PERMISSIONS`).
 */
export function createLightOutput(handlers: LightOutputHandlers): LightOutput {
  let access: MIDIAccess | null = null
  let selectedId: string | null = null
  let disposed = false
  let connected: MIDIOutput | null = null

  /**
   * This piano family ignores light commands that arrive too soon after the handshake,
   * so everything is queued until the handshake has had time to land.
   */
  const HANDSHAKE_SETTLE_MS = 400
  let pending: number[][] = []
  let readyAt = 0
  let flushTimer: ReturnType<typeof setTimeout> | null = null

  const outputs = (): MIDIOutput[] => (access ? [...access.outputs.values()] : [])

  const hex = (bytes: readonly number[]): string =>
    bytes.map((byte) => byte.toString(16).padStart(2, '0').toUpperCase()).join(' ')

  const emit = (output: MIDIOutput, messages: ReadonlyArray<readonly number[]>, label: string): void => {
    for (const message of messages) {
      try {
        output.send(Array.from(message))
        handlers.onLog(`${label} → ${hex(message)}`)
      } catch (error) {
        handlers.onLog(`${label} ✗ ${hex(message)} (${(error as Error).message})`)
      }
    }
  }

  const scheduleFlush = (): void => {
    if (flushTimer) return
    flushTimer = setTimeout(() => {
      flushTimer = null
      flush()
    }, Math.max(0, readyAt - Date.now()))
  }

  const flush = (): void => {
    if (flushTimer) {
      clearTimeout(flushTimer)
      flushTimer = null
    }
    if (!connected || pending.length === 0) return
    if (Date.now() < readyAt) {
      scheduleFlush()
      return
    }
    const batch = pending
    pending = []
    emit(connected, batch, 'light')
  }

  const describe = (): LightDevice[] =>
    outputs().map((output) => ({
      id: output.id,
      name: output.name || '未命名设备',
      manufacturer: output.manufacturer || ''
    }))

  const pick = (): MIDIOutput | null => {
    const all = outputs()
    if (!all.length) return null
    if (!selectedId) return all[0]
    return all.find((output) => output.id === selectedId) ?? all[0]
  }

  const attach = (): void => {
    const list = describe()
    handlers.onDevices(list)
    const next = pick()
    if (next !== connected) {
      if (connected) emit(connected, [RESET_MESSAGE], 'all-off')
      pending = []
      connected = next
      if (connected) {
        connected.open?.()
        handlers.onLog(`已连接输出「${connected.name || connected.id}」，发送握手`)
        emit(connected, [HANDSHAKE_MESSAGE], 'handshake')
        readyAt = Date.now() + HANDSHAKE_SETTLE_MS
        scheduleFlush()
      }
    }
    if (!connected) {
      handlers.onStatus('未发现 MIDI 输出设备，琴键灯光无法点亮')
    } else {
      handlers.onStatus(`琴键灯光输出：${connected.name || connected.id}`)
    }
  }

  const refresh = async (): Promise<void> => {
    if (disposed) return
    if (typeof navigator.requestMIDIAccess !== 'function') {
      handlers.onStatus('当前环境不支持 Web MIDI，无法控制琴键灯光')
      handlers.onLog('✗ navigator.requestMIDIAccess 不存在')
      return
    }
    try {
      // SysEx is what actually drives the LEDs, so this access needs the sysex grant.
      handlers.onLog('正在申请 MIDI 输出权限（sysex）…')
      access = await navigator.requestMIDIAccess({ sysex: true })
      access.onstatechange = () => attach()
      attach()
    } catch (error) {
      const message = `MIDI 输出不可用：${(error as Error).message}`
      handlers.onStatus(message)
      handlers.onLog(`✗ ${message}`)
    }
  }

  return {
    refresh,
    select: async (id) => {
      selectedId = id
      attach()
    },
    send: (messages) => {
      if (!connected) {
        handlers.onLog(`✗ 尚未连接输出设备，丢弃 ${messages.length} 条消息`)
        return
      }
      for (const message of messages) pending.push(Array.from(message))
      if (pending.length > 256) pending = pending.slice(-256)
      flush()
    },
    dispose: () => {
      disposed = true
      pending = []
      if (flushTimer) {
        clearTimeout(flushTimer)
        flushTimer = null
      }
      if (connected) emit(connected, [RESET_MESSAGE], 'all-off')
      connected = null
      access = null
    }
  }
}

function lowerBound(notes: NoteEvent[], time: number): number {
  let low = 0
  let high = notes.length
  while (low < high) {
    const mid = (low + high) >> 1
    if (notes[mid].time < time) low = mid + 1
    else high = mid
  }
  return low
}
