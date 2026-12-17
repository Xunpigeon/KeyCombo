import type { NoteEvent } from '../../../shared/types'
import type { Engine } from './engine'
import type { SoundfontBank, SoundfontZone } from './soundfont'

export type TimbreId = 'piano' | 'epiano' | 'musicbox' | 'organ' | 'sine'

export const TIMBRES: Array<{ id: TimbreId; label: string }> = [
  { id: 'piano', label: '钢琴' },
  { id: 'epiano', label: '电钢' },
  { id: 'musicbox', label: '音乐盒' },
  { id: 'organ', label: '管风琴' },
  { id: 'sine', label: '纯音（练习）' }
]

interface Harmonic {
  ratio: number
  gain: number
  type: OscillatorType
  detune?: number
}

interface TimbreSpec {
  harmonics: Harmonic[]
  attack: number
  decay: number
  /** 0 = percussive (decays to silence on its own), >0 = held until note off. */
  sustain: number
  release: number
  /** Seconds until a percussive voice is silent. */
  tail: number
  cutoff: number
  brightness: number
  reverb: number
}

const SPECS: Record<TimbreId, TimbreSpec> = {
  piano: {
    harmonics: [
      { ratio: 1, gain: 1, type: 'triangle' },
      { ratio: 2, gain: 0.34, type: 'sine', detune: 3 },
      { ratio: 3, gain: 0.13, type: 'sine', detune: -4 },
      { ratio: 4.02, gain: 0.05, type: 'sine' }
    ],
    attack: 0.005,
    decay: 0.8,
    sustain: 0,
    release: 0.4,
    tail: 3.2,
    cutoff: 2400,
    brightness: 0.55,
    reverb: 0.3
  },
  epiano: {
    harmonics: [
      { ratio: 1, gain: 1, type: 'sine' },
      { ratio: 2, gain: 0.42, type: 'sine', detune: 6 },
      { ratio: 4, gain: 0.09, type: 'sine' },
      { ratio: 7, gain: 0.04, type: 'sine', detune: -8 }
    ],
    attack: 0.008,
    decay: 1.4,
    sustain: 0.12,
    release: 0.6,
    tail: 2.8,
    cutoff: 1600,
    brightness: 0.5,
    reverb: 0.35
  },
  musicbox: {
    harmonics: [
      { ratio: 1, gain: 1, type: 'sine' },
      { ratio: 3.01, gain: 0.5, type: 'sine' },
      { ratio: 6, gain: 0.2, type: 'sine', detune: 4 },
      { ratio: 9.02, gain: 0.09, type: 'sine' }
    ],
    attack: 0.002,
    decay: 0.9,
    sustain: 0,
    release: 0.3,
    tail: 2.2,
    cutoff: 5200,
    brightness: 0.4,
    reverb: 0.42
  },
  organ: {
    harmonics: [
      { ratio: 1, gain: 1, type: 'sine' },
      { ratio: 2, gain: 0.6, type: 'sine' },
      { ratio: 3, gain: 0.34, type: 'sine' },
      { ratio: 4, gain: 0.2, type: 'sine' }
    ],
    attack: 0.02,
    decay: 0.06,
    sustain: 0.8,
    release: 0.14,
    tail: 1.2,
    cutoff: 3200,
    brightness: 0.3,
    reverb: 0.25
  },
  sine: {
    harmonics: [{ ratio: 1, gain: 1, type: 'sine' }],
    attack: 0.012,
    decay: 0.08,
    sustain: 0.85,
    release: 0.18,
    tail: 1,
    cutoff: 9000,
    brightness: 0.15,
    reverb: 0.12
  }
}

export function midiToFreq(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12)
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

/** Note indices whose onset falls in (fromTime, toTime]. */
export function onsetIndicesBetween(notes: NoteEvent[], fromTime: number, toTime: number): number[] {
  const out: number[] = []
  for (let i = lowerBound(notes, fromTime); i < notes.length; i++) {
    const time = notes[i].time
    if (time > toTime) break
    if (time > fromTime) out.push(i)
  }
  return out
}

interface VoiceHandle {
  midi: number
  gain: GainNode
  /** Oscillator voices and sample voices both just need to be stoppable. */
  oscillators: Array<OscillatorNode | AudioBufferSourceNode>
  sustained: boolean
  stopped: boolean
  startedAt: number
}

const MAX_VOICES = 48
/** Jumps larger than this are seeks, not playback: never machine-gun the skipped notes. */
const MAX_PLAYBACK_STEP = 0.25
const VOICE_GAIN = 0.22

/**
 * Small additive synth so the app can make sound without shipping any samples.
 * Everything is optional: with `enabled = false` no AudioContext is ever created.
 */
export class NoteSynth {
  private ctx: AudioContext | null = null
  private dry: GainNode | null = null
  private convolver: ConvolverNode | null = null
  private reverbSend: GainNode | null = null
  private master: GainNode | null = null
  private voices: VoiceHandle[] = []
  private held = new Map<number, VoiceHandle[]>()
  private played = new Set<number>()
  private failed = false
  /** When set, notes covered by this font play as samples; everything else uses the synth. */
  private bank: SoundfontBank | null = null

  volume = 0.45
  timbre: TimbreId = 'piano'
  enabled = false

  get ready(): boolean {
    return this.ctx !== null && this.ctx.state === 'running'
  }

  setEnabled(value: boolean): void {
    this.enabled = value
    if (value) {
      this.ensure()
    } else {
      this.allNotesOff()
    }
  }

  setVolume(value: number): void {
    this.volume = Math.max(0, Math.min(1, value))
    if (this.master) this.master.gain.value = this.volume
  }

  setTimbre(timbre: TimbreId): void {
    this.timbre = timbre
  }

  /**
   * 装上（或卸下）采样音源。
   *
   * 只影响之后新发出的音：正在响的声部保持原样，所以切换音源不会把当前的和弦掐断。
   * 传 null 就退回内置合成器。
   */
  setSoundfont(bank: SoundfontBank | null): void {
    if (this.bank === bank) return
    this.bank?.dispose()
    this.bank = bank
  }

  /** 当前音源能覆盖这个音高吗（用来判断是不是得回退到合成器）。 */
  coversWithSoundfont(midi: number): boolean {
    return this.bank?.covers(midi) ?? false
  }

  /** Audio can only start after a user gesture in Chromium; call this from any input event. */
  resume(): void {
    if (!this.enabled) return
    this.ensure()
    if (this.ctx && this.ctx.state === 'suspended') void this.ctx.resume()
  }

  private ensure(): void {
    if (this.ctx || this.failed) return
    const Ctor =
      window.AudioContext ??
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
    if (!Ctor) {
      this.failed = true
      return
    }
    try {
      this.build(Ctor)
    } catch (error) {
      // A machine without a usable audio device must not take the whole app down.
      this.failed = true
      this.enabled = false
      console.warn('音频初始化失败，已自动关闭声音：', error)
    }
  }

  private build(Ctor: typeof AudioContext): void {
    const ctx = new Ctor({ latencyHint: 'interactive' })
    const master = ctx.createGain()
    master.gain.value = this.volume
    const compressor = ctx.createDynamicsCompressor()
    compressor.threshold.value = -14
    compressor.knee.value = 24
    compressor.ratio.value = 3.5
    compressor.attack.value = 0.004
    compressor.release.value = 0.25
    const dry = ctx.createGain()
    dry.gain.value = 1

    const convolver = ctx.createConvolver()
    convolver.buffer = buildImpulse(ctx, 1.7)
    const reverbSend = ctx.createGain()
    reverbSend.gain.value = 0.5
    const reverbOut = ctx.createGain()
    reverbOut.gain.value = 0.32

    dry.connect(compressor)
    reverbSend.connect(convolver)
    convolver.connect(reverbOut)
    reverbOut.connect(compressor)
    compressor.connect(master)
    master.connect(ctx.destination)

    this.ctx = ctx
    this.master = master
    this.dry = dry
    this.convolver = convolver
    this.reverbSend = reverbSend
    if (ctx.state === 'suspended') void ctx.resume()
  }

  noteOn(midi: number, velocity = 0.8, options: { hold?: boolean } = {}): void {
    if (!this.enabled) return
    this.ensure()
    const ctx = this.ctx
    const dry = this.dry
    if (!ctx || !dry) return

    // A loaded sound font takes over for the notes it covers; the synth stays as the
    // fallback for everything else, so loading a font can never silence a piece.
    const zone = this.bank?.zoneFor(midi, Math.round(velocity * 127)) ?? null
    if (zone) {
      this.playSample(midi, velocity, zone, options.hold === true)
      return
    }

    const spec = SPECS[this.timbre]
    const freq = midiToFreq(midi)
    const t0 = ctx.currentTime + 0.003
    const velocityGain = Math.max(0.15, Math.min(1, velocity)) * (0.6 + 0.4 * (1 - Math.min(1, (midi - 21) / 87)))

    const gain = ctx.createGain()
    gain.gain.setValueAtTime(0.0001, t0)
    const filter = ctx.createBiquadFilter()
    filter.type = 'lowpass'
    filter.frequency.value = Math.max(
      220,
      Math.min(16000, spec.cutoff * Math.pow(2, ((midi - 69) / 12) * spec.brightness))
    )
    filter.Q.value = 0.6

    const oscillators: OscillatorNode[] = []
    for (const harmonic of spec.harmonics) {
      const osc = ctx.createOscillator()
      osc.type = harmonic.type
      osc.frequency.value = freq * harmonic.ratio
      if (harmonic.detune) osc.detune.value = harmonic.detune
      const hg = ctx.createGain()
      hg.gain.value = harmonic.gain
      osc.connect(hg)
      hg.connect(filter)
      osc.start(t0)
      oscillators.push(osc)
    }

    filter.connect(gain)
    gain.connect(dry)
    if (this.reverbSend) {
      const send = ctx.createGain()
      send.gain.value = spec.reverb
      gain.connect(send)
      send.connect(this.reverbSend)
    }

    const peak = VOICE_GAIN * velocityGain
    const sustained = spec.sustain > 0
    const endOfAttack = t0 + spec.attack

    gain.gain.linearRampToValueAtTime(peak, endOfAttack)
    if (sustained) {
      gain.gain.linearRampToValueAtTime(Math.max(0.0002, peak * spec.sustain), endOfAttack + spec.decay)
    } else {
      gain.gain.exponentialRampToValueAtTime(Math.max(0.0002, peak * 0.24), endOfAttack + spec.decay)
      gain.gain.exponentialRampToValueAtTime(0.0001, endOfAttack + spec.tail)
    }

    const voice: VoiceHandle = {
      midi,
      gain,
      oscillators,
      sustained,
      stopped: false,
      startedAt: t0
    }

    if (sustained) {
      for (const osc of oscillators) osc.stop(t0 + 120)
    } else {
      const stopAt = endOfAttack + spec.tail + 0.08
      for (const osc of oscillators) osc.stop(stopAt)
    }

    this.voices.push(voice)
    this.trimVoices()
    if (options.hold) {
      const list = this.held.get(midi)
      if (list) list.push(voice)
      else this.held.set(midi, [voice])
    } else if (voice.sustained) {
      // a song note that never gets a note-off still needs to end eventually
      window.setTimeout(() => this.releaseVoice(voice, 0.6), 4000)
    }
  }

  /**
   * 用采样音源发声。
   *
   * 和振荡器路径的区别只在「声音从哪来」：包络、声部登记、释放、限流全部复用同一套。
   * 采样本身自带钢琴的自然衰减，所以这里只做一次很短的起音，不再叠加合成器那套衰减曲线，
   * 并且把声部标成 sustained——按下持续、松手才释放。
   */
  private playSample(midi: number, velocity: number, zone: SoundfontZone, hold: boolean): void {
    const ctx = this.ctx
    const dry = this.dry
    const bank = this.bank
    if (!ctx || !dry || !bank) return
    const buffer = bank.bufferFor(ctx, zone)
    if (!buffer) return

    const t0 = ctx.currentTime + 0.003
    const gain = ctx.createGain()
    gain.gain.setValueAtTime(0.0001, t0)

    const source = ctx.createBufferSource()
    source.buffer = buffer
    source.playbackRate.value = bank.playbackRateFor(zone, midi)

    // A gentle low-pass keeps the top octaves from sounding brittle when transposed up.
    const filter = ctx.createBiquadFilter()
    filter.type = 'lowpass'
    filter.frequency.value = Math.max(900, Math.min(16000, 11000 * Math.pow(2, ((midi - 60) / 12) * 0.4)))
    filter.Q.value = 0.4

    source.connect(filter)
    filter.connect(gain)
    gain.connect(dry)
    if (this.reverbSend) {
      const send = ctx.createGain()
      send.gain.value = 0.2
      gain.connect(send)
      send.connect(this.reverbSend)
    }

    // Velocity already picks the sample layer, so this is only a light trim on top.
    const level = Math.max(0.15, Math.min(1, velocity))
    const peak = VOICE_GAIN * 0.9 * (0.4 + 0.6 * level)
    gain.gain.linearRampToValueAtTime(peak, t0 + 0.004)
    source.start(t0)

    const voice: VoiceHandle = {
      midi,
      gain,
      oscillators: [source],
      sustained: true,
      stopped: false,
      startedAt: t0
    }
    this.voices.push(voice)
    this.trimVoices()
    if (hold) {
      const list = this.held.get(midi)
      if (list) list.push(voice)
      else this.held.set(midi, [voice])
    } else {
      window.setTimeout(() => this.releaseVoice(voice, 0.6), 4000)
    }
  }

  noteOff(midi: number): void {
    const list = this.held.get(midi)
    if (!list) return
    this.held.delete(midi)
    for (const voice of list) this.releaseVoice(voice, SPECS[this.timbre].release)
  }

  allNotesOff(): void {
    for (const voice of this.voices) this.releaseVoice(voice, 0.05)
    this.held.clear()
  }

  private releaseVoice(voice: VoiceHandle, release: number): void {
    if (voice.stopped) return
    voice.stopped = true
    const ctx = this.ctx
    if (!ctx) return
    const now = ctx.currentTime
    const param = voice.gain.gain
    if (typeof param.cancelAndHoldAtTime === 'function') param.cancelAndHoldAtTime(now)
    else param.cancelScheduledValues(now)
    const current = Math.max(0.0002, param.value)
    param.setValueAtTime(current, now)
    param.exponentialRampToValueAtTime(0.0001, now + release + 0.02)
    for (const osc of voice.oscillators) {
      try {
        osc.stop(now + release + 0.06)
      } catch {
        /* already stopped */
      }
    }
  }

  private trimVoices(): void {
    if (this.voices.length <= MAX_VOICES) return
    const excess = this.voices.length - MAX_VOICES
    const dropped = this.voices.splice(0, excess)
    for (const voice of dropped) this.releaseVoice(voice, 0.08)
  }

  /** Plays an arpeggiated chord so the user can hear the current timbre. */
  preview(midi = 60): void {
    if (!this.enabled) return
    this.ensure()
    this.resume()
    const chord = [0, 4, 7, 12, 16]
    chord.forEach((interval, index) => {
      window.setTimeout(() => this.noteOn(midi + interval, 0.85), index * 110)
    })
  }

  resetPlayed(notes: NoteEvent[], time: number): void {
    this.played.clear()
    for (let i = 0; i < notes.length; i++) {
      if (notes[i].time <= time) this.played.add(i)
      else break
    }
  }

  /**
   * Sounds every note the playhead swept past since the previous frame.
   * Hidden tracks stay silent; notes filtered out by hand or octave folding still
   * sound at their written pitch, which is what makes "只听左手" practise work.
   * A pitch the player is already holding is left to the input voice instead of
   * stacking a second voice on top of it.
   */
  updateSong(
    engine: Engine,
    fromTime: number,
    toTime: number,
    skipTrack: (track: number) => boolean
  ): void {
    if (!this.enabled || !engine.song) return
    const notes = engine.notes
    if (toTime <= fromTime || toTime - fromTime > MAX_PLAYBACK_STEP) {
      this.resetPlayed(notes, toTime)
      return
    }
    for (const index of onsetIndicesBetween(notes, fromTime, toTime)) {
      if (this.played.has(index)) continue
      this.played.add(index)
      const note = notes[index]
      if (skipTrack(note.track)) continue
      if (engine.isHeld(note.midi)) continue
      this.noteOn(note.midi, Math.max(0.5, note.velocity))
    }
  }

  dispose(): void {
    this.allNotesOff()
    if (this.ctx) void this.ctx.close()
    this.ctx = null
    this.dry = null
    this.convolver = null
    this.reverbSend = null
    this.master = null
    this.voices = []
  }
}

function buildImpulse(ctx: AudioContext, seconds: number): AudioBuffer {
  const rate = ctx.sampleRate
  const length = Math.max(1, Math.floor(rate * seconds))
  const buffer = ctx.createBuffer(2, length, rate)
  for (let channel = 0; channel < 2; channel++) {
    const data = buffer.getChannelData(channel)
    for (let i = 0; i < length; i++) {
      const decay = Math.pow(1 - i / length, 2.8)
      data[i] = (Math.random() * 2 - 1) * decay
    }
  }
  return buffer
}
