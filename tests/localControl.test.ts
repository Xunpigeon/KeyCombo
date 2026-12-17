import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  LOCAL_CONTROL_CC,
  LOCAL_OFF,
  LOCAL_ON,
  createLocalControl,
  localControlMessages
} from '../src/renderer/src/core/localControl'

interface FakePort {
  id: string
  name: string
  manufacturer: string
  sent: number[][]
  opened: boolean
  open(): void
  send(data: number[] | Uint8Array): void
}

function port(id: string, name: string): FakePort {
  const sent: number[][] = []
  return {
    id,
    name,
    manufacturer: 'test',
    sent,
    opened: false,
    open() {
      this.opened = true
    },
    send(data) {
      sent.push([...data])
    }
  }
}

/** A MIDIAccess stand-in whose output list can be swapped mid-test. */
function fakeAccess(ports: FakePort[]) {
  return {
    outputs: new Map(ports.map((item) => [item.id, item])),
    inputs: new Map(),
    onstatechange: null as null | (() => void)
  }
}

function harness(ports: FakePort[], initialOutputId: string | null = null) {
  const access = fakeAccess(ports)
  vi.stubGlobal('navigator', { requestMIDIAccess: async () => access })
  const devices: Array<Array<{ id: string }>> = []
  const statuses: string[] = []
  const control = createLocalControl(
    {
      onDevices: (list) => devices.push(list),
      onStatus: (status) => statuses.push(status),
      onLog: () => undefined
    },
    initialOutputId
  )
  return { control, access, devices, statuses }
}

/** Just the CC122 frames for one channel, so assertions stay readable. */
const cc122 = (value: number, channel = 0): number[] => [0xb0 | channel, LOCAL_CONTROL_CC, value]

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('local control messages', () => {
  it('sends CC122 on every channel, since not every piano listens on channel 1', () => {
    const messages = localControlMessages(LOCAL_OFF)
    expect(messages).toHaveLength(16)
    expect(messages[0]).toEqual(cc122(LOCAL_OFF, 0))
    expect(messages[15]).toEqual(cc122(LOCAL_OFF, 15))
  })
})

describe('muting the piano', () => {
  it('mutes and restores the selected output', async () => {
    const piano = port('piano', 'Digital Piano')
    const { control } = harness([piano])

    await control.refresh()
    expect(piano.opened).toBe(true)
    expect(piano.sent).toEqual([])

    control.mute()
    expect(piano.sent).toHaveLength(16)
    expect(piano.sent[0]).toEqual(cc122(LOCAL_OFF))

    control.restore()
    expect(piano.sent).toHaveLength(32)
    expect(piano.sent[16]).toEqual(cc122(LOCAL_ON))
  })

  it('does not repeat the same command twice', async () => {
    const piano = port('piano', 'Digital Piano')
    const { control } = harness([piano])
    await control.refresh()

    control.mute()
    control.mute()
    expect(piano.sent).toHaveLength(16)

    control.restore()
    control.restore()
    expect(piano.sent).toHaveLength(32)
  })

  it('restores the piano when the app disposes while muted', async () => {
    const piano = port('piano', 'Digital Piano')
    const { control } = harness([piano])
    await control.refresh()
    control.mute()

    control.dispose()
    // The last frame of the 16-channel burst is channel 15.
    expect(piano.sent[piano.sent.length - 1]).toEqual(cc122(LOCAL_ON, 15))
  })
})

describe('choosing the output device', () => {
  /**
   * The bug this guards: with more than one MIDI output on the machine, sending CC122 to
   * "the first output" mutes nothing, and the piano keeps making its own sound on top of
   * the app's — which reads to the player as "the sound font does not work".
   */
  it('honours the requested device instead of the first one', async () => {
    const iac = port('iac', 'IAC Driver Bus 1')
    const piano = port('piano', 'Digital Piano')
    const { control } = harness([iac, piano], 'piano')

    await control.refresh()
    control.mute()

    expect(piano.sent).toHaveLength(16)
    expect(iac.sent).toEqual([])
  })

  it('falls back to the first output when the chosen one is gone', async () => {
    const iac = port('iac', 'IAC Driver Bus 1')
    const { control } = harness([iac], 'unplugged')

    await control.refresh()
    control.mute()

    expect(iac.sent).toHaveLength(16)
  })

  it('moves the mute to the new device and releases the old one', async () => {
    const iac = port('iac', 'IAC Driver Bus 1')
    const piano = port('piano', 'Digital Piano')
    const { control, access } = harness([iac, piano], 'iac')

    await control.refresh()
    control.mute()
    expect(iac.sent).toHaveLength(16)

    // The user picks the piano in the settings.
    access.outputs = new Map([iac, piano].map((item) => [item.id, item]))
    control.select('piano')

    // The old output must not be left silent…
    expect(iac.sent[16]).toEqual(cc122(LOCAL_ON))
    // …and the new one has to actually get the mute.
    expect(piano.sent).toHaveLength(16)
    expect(piano.sent[0]).toEqual(cc122(LOCAL_OFF))
  })

  it('reports the device it actually sends to', async () => {
    const iac = port('iac', 'IAC Driver Bus 1')
    const piano = port('piano', 'Digital Piano')
    const { control, statuses } = harness([iac, piano], 'piano')

    await control.refresh()

    expect(statuses.some((status) => status.includes('Digital Piano'))).toBe(true)
  })

  it('reports when there is no output to mute', async () => {
    const { control, statuses } = harness([])

    await control.refresh()

    expect(statuses.some((status) => status.includes('未发现 MIDI 输出'))).toBe(true)
  })
})

describe('device arriving after the mode is switched on', () => {
  /**
   * Regression test: the assist effect calls `refresh().then(() => mute())`, so on a cold
   * start the mute request can land before MIDIAccess has resolved. That used to be dropped
   * silently and the piano stayed audible for the whole session.
   */
  it('applies a mute requested before the device is connected', async () => {
    const piano = port('piano', 'Digital Piano')
    const { control } = harness([piano])

    // Mute first, refresh afterwards — the order the app can actually produce.
    control.mute()
    expect(piano.sent).toEqual([])

    await control.refresh()

    expect(piano.sent).toHaveLength(16)
    expect(piano.sent[0]).toEqual(cc122(LOCAL_OFF))
  })

  it('does not mute a device that appears after the mode was switched off', async () => {
    const piano = port('piano', 'Digital Piano')
    const { control } = harness([piano])

    control.mute()
    control.restore()
    await control.refresh()

    expect(piano.sent).toEqual([])
  })

  it('picks up a device plugged in later', async () => {
    const { control, access } = harness([])
    await control.refresh()
    control.mute()

    const piano = port('piano', 'Digital Piano')
    access.outputs = new Map([['piano', piano]])
    access.onstatechange?.()

    expect(piano.sent).toHaveLength(16)
    expect(piano.sent[0]).toEqual(cc122(LOCAL_OFF))
  })
})
