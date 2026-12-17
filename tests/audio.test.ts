import { beforeAll, describe, expect, it } from 'vitest'
import { NoteSynth, midiToFreq, onsetIndicesBetween } from '../src/renderer/src/core/audio'
import type { Engine } from '../src/renderer/src/core/engine'
import type { NoteEvent, SongData } from '../src/shared/types'

/* ------------------------------------------------------------------ *
 * Minimal Web Audio stand-in: enough to observe what the synth asks
 * the audio graph to do, without an audio device.
 * ------------------------------------------------------------------ */

class FakeParam {
  value = 0
  calls: string[] = []
  setValueAtTime(value: number): this {
    this.value = value
    this.calls.push(`set:${value}`)
    return this
  }
  linearRampToValueAtTime(value: number): this {
    this.value = value
    this.calls.push(`lin:${value}`)
    return this
  }
  exponentialRampToValueAtTime(value: number): this {
    if (value === 0) throw new Error('exponentialRampToValueAtTime(0) is illegal')
    this.value = value
    this.calls.push(`exp:${value}`)
    return this
  }
  cancelScheduledValues(): this {
    return this
  }
  cancelAndHoldAtTime(): this {
    return this
  }
}

class FakeNode {
  connect(): void {
    /* no-op */
  }
  disconnect(): void {
    /* no-op */
  }
}

class FakeGain extends FakeNode {
  gain = new FakeParam()
}

class FakeOscillator extends FakeNode {
  type = 'sine'
  frequency = new FakeParam()
  detune = new FakeParam()
  started = false
  stopped = false
  start(): void {
    this.started = true
  }
  stop(): void {
    this.stopped = true
  }
}

class FakeFilter extends FakeNode {
  type = 'lowpass'
  frequency = new FakeParam()
  Q = new FakeParam()
}

class FakeCompressor extends FakeNode {
  threshold = new FakeParam()
  knee = new FakeParam()
  ratio = new FakeParam()
  attack = new FakeParam()
  release = new FakeParam()
}

class FakeConvolver extends FakeNode {
  buffer: unknown = null
}

class FakeAudioBuffer {
  constructor(private channels: number, private length: number) {}
  getChannelData(): Float32Array {
    return new Float32Array(this.length)
  }
  get numberOfChannels(): number {
    return this.channels
  }
}

class FakeAudioContext {
  static instances: FakeAudioContext[] = []
  state: 'suspended' | 'running' = 'suspended'
  sampleRate = 48000
  currentTime = 1
  destination = new FakeNode()
  oscillators: FakeOscillator[] = []
  gains: FakeGain[] = []

  constructor(public options?: unknown) {
    FakeAudioContext.instances.push(this)
  }

  createGain(): FakeGain {
    const gain = new FakeGain()
    this.gains.push(gain)
    return gain
  }
  createOscillator(): FakeOscillator {
    const osc = new FakeOscillator()
    this.oscillators.push(osc)
    return osc
  }
  createBiquadFilter(): FakeFilter {
    return new FakeFilter()
  }
  createDynamicsCompressor(): FakeCompressor {
    return new FakeCompressor()
  }
  createConvolver(): FakeConvolver {
    return new FakeConvolver()
  }
  createBuffer(channels: number, length: number): FakeAudioBuffer {
    return new FakeAudioBuffer(channels, length)
  }
  resume(): Promise<void> {
    this.state = 'running'
    return Promise.resolve()
  }
  close(): Promise<void> {
    return Promise.resolve()
  }
}

beforeAll(() => {
  ;(globalThis as unknown as { window: unknown }).window = {
    AudioContext: FakeAudioContext as unknown as typeof AudioContext,
    setTimeout: globalThis.setTimeout
  }
})

function makeSong(times: number[]): SongData {
  const notes: NoteEvent[] = times.map((time, index) => ({
    index,
    midi: 60 + index,
    time,
    duration: 0.5,
    track: 0,
    hand: 'R',
    velocity: 0.8
  }))
  return {
    name: 'audio-test',
    notes,
    duration: 4,
    trackCount: 1,
    minMidi: 60,
    maxMidi: 60 + times.length,
    bpm: 120,
    ppq: 480,
    beatTimes: [],
    barTimes: []
  }
}

function makeEngine(song: SongData, held: number[] = []): Engine {
  const heldSet = new Set(held)
  return {
    song,
    notes: song.notes,
    isHeld: (midi: number) => heldSet.has(midi)
  } as unknown as Engine
}

function enabledSynth(): { synth: NoteSynth; ctx: FakeAudioContext } {
  const synth = new NoteSynth()
  synth.setEnabled(true)
  const ctx = FakeAudioContext.instances[FakeAudioContext.instances.length - 1]
  return { synth, ctx }
}

describe('midiToFreq', () => {
  it('maps concert pitch', () => {
    expect(midiToFreq(69)).toBeCloseTo(440, 6)
    expect(midiToFreq(60)).toBeCloseTo(261.6256, 3)
  })
})

describe('onsetIndicesBetween', () => {
  const song = makeSong([1, 2, 3])

  it('returns the notes whose onset the playhead swept past', () => {
    expect(onsetIndicesBetween(song.notes, 0.9, 1.1)).toEqual([0])
    expect(onsetIndicesBetween(song.notes, 0.9, 3.1)).toEqual([0, 1, 2])
  })

  it('excludes the note sitting exactly on the previous position', () => {
    expect(onsetIndicesBetween(song.notes, 1, 2)).toEqual([1])
    expect(onsetIndicesBetween(song.notes, 2, 2)).toEqual([])
  })
})

describe('NoteSynth', () => {
  it('stays completely silent and creates no audio context while disabled', () => {
    const before = FakeAudioContext.instances.length
    const synth = new NoteSynth()
    synth.noteOn(60)
    synth.updateSong(makeEngine(makeSong([1])), 0.9, 1.1, () => false)
    expect(FakeAudioContext.instances.length).toBe(before)
  })

  it('builds the voice graph when enabled and plays a note', () => {
    const { synth, ctx } = enabledSynth()
    expect(ctx.state).toBe('running')
    synth.noteOn(60, 0.9)
    expect(ctx.oscillators).toHaveLength(4)
    expect(ctx.oscillators.every((osc) => osc.started)).toBe(true)
    expect(ctx.oscillators.every((osc) => osc.stopped)).toBe(true) // percussive voices are scheduled to stop
    expect(ctx.oscillators[0].frequency.value).toBeCloseTo(261.6256, 3)
    const ramps = ctx.gains.flatMap((gain) => gain.gain.calls)
    expect(ramps.some((call) => call.startsWith('lin:'))).toBe(true)
    expect(ramps.some((call) => call.startsWith('exp:'))).toBe(true)
  })

  it('releases a held note on note off', () => {
    const { synth, ctx } = enabledSynth()
    synth.noteOn(64, 0.8, { hold: true })
    const before = ctx.gains.flatMap((gain) => gain.gain.calls).length
    synth.noteOff(64)
    const after = ctx.gains.flatMap((gain) => gain.gain.calls)
    expect(after.length).toBeGreaterThan(before)
    expect(after.some((call) => call === 'exp:0.0001')).toBe(true)
    // releasing again is harmless
    synth.noteOff(64)
  })

  it('sounds each song note exactly once as the playhead sweeps it', () => {
    const { synth, ctx } = enabledSynth()
    const song = makeSong([1, 2])
    const engine = makeEngine(song)

    synth.updateSong(engine, 0.9, 1.1, () => false)
    expect(ctx.oscillators).toHaveLength(4)

    synth.updateSong(engine, 1.1, 1.2, () => false)
    expect(ctx.oscillators).toHaveLength(4)

    synth.updateSong(engine, 1.9, 2.1, () => false)
    expect(ctx.oscillators).toHaveLength(8)
  })

  it('does not machine-gun notes when the playhead jumps (seek / restart)', () => {
    const { synth, ctx } = enabledSynth()
    const song = makeSong([1, 2, 3])
    const engine = makeEngine(song)

    synth.updateSong(engine, 0, 3, () => false)
    expect(ctx.oscillators).toHaveLength(0)

    // ... and the skipped notes are not played later either
    synth.updateSong(engine, 3, 3.1, () => false)
    expect(ctx.oscillators).toHaveLength(0)

    // after rewinding, the notes become armed again
    synth.resetPlayed(song.notes, 0)
    synth.updateSong(engine, 0.9, 1.1, () => false)
    expect(ctx.oscillators).toHaveLength(4)
  })

  it('keeps hidden tracks silent but still marks them as played', () => {
    const { synth, ctx } = enabledSynth()
    const song = makeSong([1])
    const engine = makeEngine(song)

    synth.updateSong(engine, 0.9, 1.1, () => true)
    expect(ctx.oscillators).toHaveLength(0)

    synth.updateSong(engine, 0.9, 1.1, () => false)
    expect(ctx.oscillators).toHaveLength(0)
  })

  it('leaves a pitch the player is already holding to the input voice', () => {
    const { synth, ctx } = enabledSynth()
    const song = makeSong([1, 2])
    const engine = makeEngine(song, [60]) // the player is holding C4 (the note at t=1)

    synth.updateSong(engine, 0.9, 1.1, () => false)
    expect(ctx.oscillators).toHaveLength(0)

    synth.updateSong(engine, 1.9, 2.1, () => false)
    expect(ctx.oscillators).toHaveLength(4)
  })

  it('follows the master volume and can be turned off again', () => {
    const { synth, ctx } = enabledSynth()
    synth.setVolume(0.8)
    const master = ctx.gains[0]
    expect(master.gain.value).toBeCloseTo(0.8, 5)
    synth.setEnabled(false)
    synth.noteOn(60)
    expect(ctx.oscillators).toHaveLength(0)
  })
})
