export interface MidiHandlers {
  onNoteOn(midi: number, velocity: number): void
  onNoteOff(midi: number): void
  onDevices(devices: Array<{ id: string; name: string; manufacturer: string }>): void
  onStatus(status: string): void
  onLog(line: string): void
}

export interface MidiInput {
  refresh(): Promise<void>
  select(id: string | null): Promise<void>
  dispose(): void
}

const NOTE_ON = 0x90
const NOTE_OFF = 0x80
const CONTROL_CHANGE = 0xb0

export function createMidiInput(handlers: MidiHandlers): MidiInput {
  let access: MIDIAccess | null = null
  let selectedId: string | null = null
  let disposed = false
  const bound = new Set<MIDIInput>()

  const describe = () => {
    if (!access) return []
    return [...access.inputs.values()].map((input) => ({
      id: input.id,
      name: input.name || '未命名设备',
      manufacturer: input.manufacturer || ''
    }))
  }

  const detach = (input: MIDIInput) => {
    input.onmidimessage = null
    bound.delete(input)
  }

  const handleMessage = (event: MIDIMessageEvent) => {
    const data = event.data
    if (!data || data.length < 2) return
    const status = data[0] & 0xf0
    const pitch = data[1]
    const value = data.length > 2 ? data[2] : 0
    if (status === NOTE_ON && value > 0) {
      handlers.onNoteOn(pitch, value / 127)
      handlers.onLog(`on  ${pitch}  vel ${value}`)
    } else if (status === NOTE_OFF || (status === NOTE_ON && value === 0)) {
      handlers.onNoteOff(pitch)
      handlers.onLog(`off ${pitch}`)
    } else if (status === CONTROL_CHANGE && (pitch === 64 || pitch === 66 || pitch === 67)) {
      handlers.onLog(`cc  ${pitch} = ${value}`)
    }
  }

  const attach = () => {
    if (!access) return
    const inputs = [...access.inputs.values()]
    const wanted = selectedId ? inputs.filter((input) => input.id === selectedId) : inputs
    for (const input of [...bound]) {
      if (!wanted.includes(input)) detach(input)
    }
    for (const input of wanted) {
      if (bound.has(input)) continue
      input.onmidimessage = handleMessage
      bound.add(input)
    }
    const devices = describe()
    handlers.onDevices(devices)
    if (!devices.length) {
      handlers.onStatus('未发现 MIDI 输入设备，请用 USB 连接电钢琴后点「重新扫描」')
    } else if (selectedId) {
      const match = devices.find((d) => d.id === selectedId)
      handlers.onStatus(`已连接：${match ? match.name : selectedId}`)
    } else {
      handlers.onStatus(`正在监听 ${devices.length} 个 MIDI 设备（${devices.map((d) => d.name).join('、')}）`)
    }
  }

  const refresh = async (): Promise<void> => {
    if (disposed) return
    if (typeof navigator.requestMIDIAccess !== 'function') {
      handlers.onStatus('当前环境不支持 Web MIDI，无法读取电钢琴输入')
      return
    }
    try {
      access = await navigator.requestMIDIAccess({ sysex: false })
      access.onstatechange = () => attach()
      attach()
    } catch (error) {
      handlers.onStatus(`MIDI 权限被拒绝：${(error as Error).message}`)
    }
  }

  return {
    refresh,
    select: async (id) => {
      selectedId = id
      attach()
    },
    dispose: () => {
      disposed = true
      for (const input of [...bound]) detach(input)
    }
  }
}

export interface KeyboardOptions {
  /** Bound keys play notes only when the computer keyboard is on and nothing is being rebound. */
  playEnabled(): boolean
  /** Physical key code -> MIDI note, or null when the key is not bound to a piano key. */
  resolve(code: string): number | null
  onNoteOn(midi: number, velocity: number): void
  onNoteOff(midi: number): void
  /** A key press that is not a piano key. Return true when the app consumed it. */
  onShortcut(event: KeyboardEvent): boolean
  /** Key-mapping capture. Return true when the press was consumed by the editor. */
  onCapture(code: string): boolean
}

/**
 * One window-level keyboard listener owns every key press, so precedence is explicit:
 * key-mapping capture, then piano keys, then app shortcuts.
 */
export function attachKeyboard(opts: KeyboardOptions): () => void {
  const down = new Map<string, number>()

  const isTypingTarget = (target: EventTarget | null): boolean => {
    const element = target as HTMLElement | null
    return !!element && ['INPUT', 'SELECT', 'TEXTAREA'].includes(element.tagName)
  }

  const releaseAll = (): void => {
    for (const midi of down.values()) opts.onNoteOff(midi)
    down.clear()
  }

  const onKeyDown = (event: KeyboardEvent): void => {
    if (isTypingTarget(event.target)) return
    if (opts.onCapture(event.code)) {
      event.preventDefault()
      return
    }
    if (opts.playEnabled()) {
      const midi = opts.resolve(event.code)
      if (midi !== null) {
        event.preventDefault()
        if (!event.repeat && !down.has(event.code)) {
          down.set(event.code, midi)
          opts.onNoteOn(midi, 0.85)
        }
        return
      }
    }
    if (opts.onShortcut(event)) event.preventDefault()
  }

  const onKeyUp = (event: KeyboardEvent): void => {
    const midi = down.get(event.code)
    if (midi === undefined) return
    down.delete(event.code)
    opts.onNoteOff(midi)
  }

  window.addEventListener('keydown', onKeyDown)
  window.addEventListener('keyup', onKeyUp)
  window.addEventListener('blur', releaseAll)
  return () => {
    window.removeEventListener('keydown', onKeyDown)
    window.removeEventListener('keyup', onKeyUp)
    window.removeEventListener('blur', releaseAll)
    releaseAll()
  }
}
