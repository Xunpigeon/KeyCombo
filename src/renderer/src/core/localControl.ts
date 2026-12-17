/**
 * 把电子琴自己的发声关掉，避免和电脑合成器的声音叠在一起。
 *
 * 用的是标准 MIDI「Local Control」(CC122)：0 = 键盘只发 MIDI 不触发琴内音源，
 * 127 = 恢复。这是行业标准指令，但**不是所有琴都实现它**——被忽略时不会报错，
 * 只是琴照旧发声，所以设置里也留了提示让用户手动把琴的音量拧小。
 *
 * 刻意做成独立模块，不复用也不改动琴键灯光（lights.ts）的输出通道：
 * 灯光有自己的握手时序和协议，两者不该互相牵连。
 */

export const LOCAL_CONTROL_CC = 122
export const LOCAL_OFF = 0
export const LOCAL_ON = 127

export interface LocalControlHandlers {
  onDevices(devices: LocalDevice[]): void
  onStatus(status: string): void
  onLog(line: string): void
}

export interface LocalDevice {
  id: string
  name: string
  manufacturer: string
}

export interface LocalControl {
  refresh(): Promise<void>
  /** 选择要把 CC122 发到哪个输出；null = 第一个可用输出。 */
  select(id: string | null): void
  /** 静音琴内音源（开启辅助模式时）。 */
  mute(): void
  /** 恢复琴内音源（关闭辅助模式时）。 */
  restore(): void
  dispose(): void
}

/** 给每个 MIDI 通道发一次；有些琴只在特定通道上响应。 */
export function localControlMessages(value: number): number[][] {
  const messages: number[][] = []
  for (let channel = 0; channel < 16; channel++) {
    messages.push([0xb0 | channel, LOCAL_CONTROL_CC, value])
  }
  return messages
}

export function createLocalControl(
  handlers: LocalControlHandlers,
  initialOutputId: string | null = null
): LocalControl {
  let access: MIDIAccess | null = null
  let disposed = false
  let connected: MIDIOutput | null = null
  let selectedId: string | null = initialOutputId
  let muted = false

  const outputs = (): MIDIOutput[] => (access ? [...access.outputs.values()] : [])

  const describe = (): LocalDevice[] =>
    outputs().map((output) => ({
      id: output.id,
      name: output.name || '未命名设备',
      manufacturer: output.manufacturer || ''
    }))

  /**
   * 选输出设备。默认取第一个，但用户可以在界面上指定——一台电脑上常常不止一个
   * MIDI 输出（IAC 驱动、灯光控制器、琴本身），发错设备就等于琴根本没被静音。
   */
  const pick = (): MIDIOutput | null => {
    const all = outputs()
    if (!all.length) return null
    if (!selectedId) return all[0]
    return all.find((output) => output.id === selectedId) ?? all[0]
  }

  /**
   * 想不想静音。和 `muted`（当前这个输出是否真的已经静音）分开记，
   * 这样「先要求静音、设备随后才连上」也能补发，不会静默漏掉。
   */
  let wanted = false

  const send = (value: number, label: string): void => {
    if (!connected) return
    for (const message of localControlMessages(value)) {
      try {
        connected.send(message)
      } catch (error) {
        handlers.onLog(`${label} ✗ ${(error as Error).message}`)
        return
      }
    }
    handlers.onLog(`${label} → CC122=${value} ×16 通道 @ ${connected.name || connected.id}`)
  }

  /** 让当前输出追上 `wanted`；设备刚连上、刚切换、或刚改过意愿时都要调一次。 */
  const apply = (): void => {
    if (!connected) return
    if (wanted && !muted) {
      send(LOCAL_OFF, '关闭琴内发声')
      muted = true
    } else if (!wanted && muted) {
      send(LOCAL_ON, '恢复琴内发声')
      muted = false
    }
  }

  const attach = (): void => {
    const list = describe()
    handlers.onDevices(list)
    const next = pick()
    if (next === connected) {
      // 设备没变，但意愿可能刚改过（mute/restore 走的就是这条路）。
      if (connected) apply()
      else handlers.onStatus('未发现 MIDI 输出，无法关闭琴内发声（请手动把琴的音量调小）')
      return
    }
    // Switching ports: make sure the old one is not left silent.
    if (connected && muted) send(LOCAL_ON, '恢复旧输出的琴内发声')
    connected = next
    muted = false
    if (!connected) {
      handlers.onStatus('未发现 MIDI 输出，无法关闭琴内发声（请手动把琴的音量调小）')
      return
    }
    connected.open?.()
    handlers.onStatus(`琴内发声控制：${connected.name || connected.id}`)
    apply()
  }

  const refresh = async (): Promise<void> => {
    if (disposed) return
    if (typeof navigator.requestMIDIAccess !== 'function') {
      handlers.onStatus('当前环境不支持 Web MIDI，无法关闭琴内发声')
      return
    }
    try {
      // No SysEx here: CC122 is a plain channel message, so the normal permission is enough.
      access = await navigator.requestMIDIAccess({ sysex: false })
      access.onstatechange = () => attach()
      attach()
    } catch (error) {
      handlers.onStatus(`MIDI 输出不可用：${(error as Error).message}`)
    }
  }

  return {
    refresh,
    select: (id) => {
      if (selectedId === id) return
      selectedId = id
      // 设备可能在 refresh() 完成之前就被选中；那种情况下 attach() 会
      // 在拿到 MIDIAccess 之后自己按 selectedId 挑设备。
      attach()
    },
    mute: () => {
      wanted = true
      apply()
    },
    restore: () => {
      wanted = false
      apply()
    },
    dispose: () => {
      // Never leave the piano silent after the app goes away.
      if (muted) send(LOCAL_ON, '恢复琴内发声')
      disposed = true
      connected = null
      access = null
      muted = false
      wanted = false
    }
  }
}
