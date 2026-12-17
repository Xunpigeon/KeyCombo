import { describe, expect, it, vi } from 'vitest'
import {
  COLOUR_PRIMARY,
  COLOUR_SECONDARY,
  HANDSHAKE_MESSAGE,
  RESET_MESSAGE,
  createLightOutput,
  lightMessage,
  planLightChanges,
  selectLights
} from '../src/renderer/src/core/lights'
import type { NoteEvent, Settings } from '../src/shared/types'
import { DEFAULT_SETTINGS, normalizeSettings } from '../src/shared/settings'

function note(index: number, midi: number, time: number): NoteEvent {
  return { index, midi, time, duration: 0.5, track: 0, hand: 'R', velocity: 0.8 }
}

function selection(
  notes: NoteEvent[],
  options: { time: number; maxLights?: number; muted?: number[]; chordToleranceSec?: number }
) {
  const muted = new Set(options.muted ?? [])
  return selectLights({
    notes,
    effMidi: Int16Array.from(notes.map((item) => item.midi)),
    playable: Uint8Array.from(notes.map((_, i) => (muted.has(i) ? 0 : 1))),
    time: options.time,
    // 0 falls back to the engine's own 4 ms grouping, which is what the other cases assume.
    chordToleranceSec: options.chordToleranceSec ?? 0,
    maxLights: options.maxLights ?? 10
  })
}

describe('light protocol messages', () => {
  it('encodes the reverse-engineered SysEx exactly', () => {
    // Verified on a 特伦斯 TS04: this is the frame that actually lights a key.
    expect(lightMessage(60, true, COLOUR_PRIMARY)).toEqual([0xf0, 0x03, 0x11, 0x15, 60, 0xf7])
    expect(lightMessage(60, false, COLOUR_PRIMARY)).toEqual([0xf0, 0x03, 0x11, 0x14, 60, 0xf7])
  })

  it('keeps the note byte inside the 7-bit range', () => {
    expect(lightMessage(999, true)[4]).toBe(127)
    expect(lightMessage(-4, true)[4]).toBe(0)
    expect(lightMessage(60.4, true)[4]).toBe(60)
  })

  it('uses the documented handshake and all-off frames', () => {
    expect(HANDSHAKE_MESSAGE).toEqual([0xf0, 0x01, 0x7f, 0xf7])
    expect(RESET_MESSAGE).toEqual([0xf0, 0x01, 0x10, 0xf7])
  })
})

describe('selectLights', () => {
  // Two notes on the same beat form one chord; the rest follow later.
  const notes = [note(0, 60, 1), note(1, 64, 1.002), note(2, 67, 2), note(3, 72, 5)]

  it('lights the next chord and nothing beyond it', () => {
    expect([...selection(notes, { time: 1 }).keys()].sort()).toEqual([60, 64])
    expect([...selection(notes, { time: 0.5 }).keys()].sort()).toEqual([60, 64])
    // Nothing from the two later groups leaks in.
    expect(selection(notes, { time: 1 }).has(67)).toBe(false)
    expect(selection(notes, { time: 1 }).has(72)).toBe(false)
  })

  it('moves on once the playhead passes the chord', () => {
    expect([...selection(notes, { time: 1.5 }).keys()]).toEqual([67])
    expect([...selection(notes, { time: 3 }).keys()]).toEqual([72])
    expect(selection(notes, { time: 6 }).size).toBe(0)
  })

  it('keeps a chord lit when the playhead has only just reached it', () => {
    // This is what makes the light sit still in wait mode while the chord is held.
    expect([...selection(notes, { time: 1.001 }).keys()].sort()).toEqual([60, 64])
  })

  it('skips notes the player cannot play when picking the next chord', () => {
    expect([...selection(notes, { time: 1, muted: [0, 1] }).keys()]).toEqual([67])
  })

  it('caps how many keys one chord may light', () => {
    const chord = [note(0, 60, 1), note(1, 64, 1), note(2, 67, 1)]
    expect(selection(chord, { time: 1, maxLights: 2 }).size).toBe(2)
    expect(selection(chord, { time: 1, maxLights: 0 }).size).toBe(0)
  })

  it('collapses a repeated pitch inside one chord', () => {
    expect(selection([note(0, 60, 1), note(1, 60, 1)], { time: 1 }).size).toBe(1)
  })
})

describe('chord tolerance for the lights', () => {
  it('lights both hands at once when a human recording spreads the chord', () => {
    const spread = [note(0, 60, 1), note(1, 64, 1.02), note(2, 67, 1.038)]
    // With no tolerance the 4 ms grouping only sees the first note…
    expect([...selection(spread, { time: 1 }).keys()]).toEqual([60])
    // …while the 40 ms default — what a played-as-one chord actually looks like — takes all three.
    expect([...selection(spread, { time: 1, chordToleranceSec: 0.04 }).keys()].sort()).toEqual([60, 64, 67])
  })

  it('leaves a genuinely later note for its own turn', () => {
    const notes = [note(0, 60, 1), note(1, 64, 1.2)]
    expect([...selection(notes, { time: 1, chordToleranceSec: 0.04 }).keys()]).toEqual([60])
    // The knob is what decides: widen it far enough and the two merge.
    expect([...selection(notes, { time: 1, chordToleranceSec: 0.3 }).keys()].sort()).toEqual([60, 64])
  })

  it('still lights only the earliest group, never the whole tolerance window at once', () => {
    // 1.05 is 50 ms after 1.0 — further apart than the tolerance, so it waits its turn.
    const run = [note(0, 60, 1), note(1, 64, 1.05), note(2, 67, 1.15)]
    expect([...selection(run, { time: 1, chordToleranceSec: 0.04 }).keys()]).toEqual([60])
    expect([...selection(run, { time: 1.05, chordToleranceSec: 0.04 }).keys()]).toEqual([64])
  })
})

describe('planLightChanges', () => {
  it('emits a message only when something really changed', () => {
    const stable = new Map([[60, COLOUR_PRIMARY]])
    expect(planLightChanges(stable, new Map([[60, COLOUR_PRIMARY]])).messages).toEqual([])
    expect(planLightChanges(stable, new Map()).messages).toEqual([lightMessage(60, false, COLOUR_PRIMARY)])
    expect(planLightChanges(new Map(), stable).messages).toEqual([lightMessage(60, true, COLOUR_PRIMARY)])
    expect(planLightChanges(stable, new Map([[60, COLOUR_SECONDARY]])).messages).toEqual([
      lightMessage(60, true, COLOUR_SECONDARY)
    ])
  })

  it('turns off everything that left the window', () => {
    const lit = new Map([
      [60, COLOUR_PRIMARY],
      [64, COLOUR_PRIMARY]
    ])
    const plan = planLightChanges(lit, new Map([[67, COLOUR_PRIMARY]]))
    expect(plan.messages).toEqual([
      lightMessage(67, true, COLOUR_PRIMARY),
      lightMessage(60, false, COLOUR_PRIMARY),
      lightMessage(64, false, COLOUR_PRIMARY)
    ])
    expect([...plan.lit.keys()]).toEqual([67])
  })

  it('turns a key off as soon as it stops being the next thing to play', () => {
    // Nothing keeps a key lit because the player is holding it: the lights mirror the score.
    const lit = new Map([[60, COLOUR_PRIMARY]])
    const plan = planLightChanges(lit, new Map())
    expect(plan.messages).toEqual([lightMessage(60, false, COLOUR_PRIMARY)])
    expect(plan.lit.size).toBe(0)
  })
})

describe('light output handshake timing', () => {
  /**
   * The piano ignores light commands that arrive in the same burst as the handshake —
   * this was caught on real hardware, so it gets a regression test.
   */
  it('queues light commands until the handshake has settled', async () => {
    vi.useFakeTimers()
    const sent: number[][] = []
    const fakeOutput = {
      id: 'port-1',
      name: 'USB-MIDI.10',
      manufacturer: 'GZU-tek',
      open: () => undefined,
      send: (data: number[] | Uint8Array) => {
        sent.push([...data])
      }
    }
    const fakeAccess = {
      outputs: new Map([['port-1', fakeOutput]]),
      inputs: new Map(),
      onstatechange: null
    }
    vi.stubGlobal('navigator', { requestMIDIAccess: async () => fakeAccess })

    const lights = createLightOutput({
      onDevices: () => undefined,
      onStatus: () => undefined,
      onLog: () => undefined
    })
    await lights.refresh()

    // Only the handshake goes out straight away…
    expect(sent).toEqual([[...HANDSHAKE_MESSAGE]])
    // …a light command right behind it has to wait.
    lights.send([lightMessage(60, true, COLOUR_PRIMARY)])
    expect(sent).toHaveLength(1)

    vi.advanceTimersByTime(600)
    expect(sent).toHaveLength(2)
    expect(sent[1]).toEqual(lightMessage(60, true, COLOUR_PRIMARY))

    lights.dispose()
    expect(sent[sent.length - 1]).toEqual([...RESET_MESSAGE])

    vi.unstubAllGlobals()
    vi.useRealTimers()
  })
})

describe('light settings normalization', () => {
  it('repairs junk coming from disk', () => {
    const settings = normalizeSettings({
      ...DEFAULT_SETTINGS,
      lights: { enabled: 'yes', outputId: 42, maxLights: 500 }
    } as unknown as Settings)

    expect(settings.lights.enabled).toBe(false)
    expect(settings.lights.outputId).toBe('')
    expect(settings.lights.chordToleranceMs).toBe(40)
    expect(settings.lights.maxLights).toBe(88)
  })

  it('drops settings from the earlier look-ahead design', () => {
    const settings = normalizeSettings({
      ...DEFAULT_SETTINGS,
      lights: { enabled: true, outputId: '', leadSec: 2, highlight: 'blink', maxLights: 10 }
    } as unknown as Settings)
    expect(settings.lights).toEqual({
      enabled: true,
      outputId: '',
      chordToleranceMs: 40,
      maxLights: 10
    })
  })

  it('fills in defaults for configs written before lights existed', () => {
    const { lights, ...legacy } = DEFAULT_SETTINGS
    void lights
    const settings = normalizeSettings(legacy as unknown as Settings)
    expect(settings.lights).toEqual(DEFAULT_SETTINGS.lights)
  })
})
