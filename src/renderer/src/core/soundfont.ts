import { SoundFont2 } from 'soundfont2'
import type { Sample } from 'soundfont2/typings/types/sample'

/**
 * 采样音源（SoundFont2）播放层。
 *
 * 用户自己下载 `.sf2` 放进音源目录，这里负责把它变成能发声的东西：
 *
 *   解析 → 按「力度层 + 键范围」建立索引 → 播放时惰性解码成 AudioBuffer
 *
 * 刻意**惰性解码**：一个像样的钢琴音源动辄上百 MiB 的 PCM，全部解成 Float32 会翻倍占内存。
 * 只有真正弹到的采样才解码，并用一个带上限的缓存兜住，避免长曲子把内存吃光。
 *
 * 这里不做任何播放调度（那是 NoteSynth 的事），只回答两个问题：
 * 「这个音该用哪个采样」和「这个采样的音频数据在哪」。
 */

/** 生成器编号（SF2 规范），只列出我们需要的。 */
const GEN_VEL_RANGE = 44
const GEN_KEY_RANGE = 43

interface GeneratorEntry {
  range?: { lo: number; hi: number }
  value?: number
}

interface RawZone {
  keyRange?: { lo: number; hi: number }
  generators?: Record<string, GeneratorEntry>
  sample?: Sample
  instrument?: { zones: RawZone[] }
}

export interface SoundfontZone {
  keyLo: number
  keyHi: number
  sample: Sample
}

interface VelocityLayer {
  velLo: number
  velHi: number
  zones: SoundfontZone[]
}

/** 力度落在哪一层：命中就用它，落在层与层之间时取最接近的一层。 */
export function pickVelocityLayer<T extends { velLo: number; velHi: number }>(
  layers: readonly T[],
  velocity: number
): T | null {
  const exact = layers.find((layer) => velocity >= layer.velLo && velocity <= layer.velHi)
  if (exact) return exact
  let best: T | null = null
  let bestDistance = Number.POSITIVE_INFINITY
  for (const layer of layers) {
    const distance = Math.abs((layer.velLo + layer.velHi) / 2 - velocity)
    if (distance < bestDistance) {
      bestDistance = distance
      best = layer
    }
  }
  return best
}

/** 音高落在哪个采样区：命中就用它，落在空隙里时取最接近的一个。 */
export function pickZone(zones: readonly SoundfontZone[], midi: number): SoundfontZone | null {
  const exact = zones.find((zone) => midi >= zone.keyLo && midi <= zone.keyHi)
  if (exact) return exact
  let best: SoundfontZone | null = null
  let bestDistance = Number.POSITIVE_INFINITY
  for (const zone of zones) {
    const distance = midi < zone.keyLo ? zone.keyLo - midi : midi - zone.keyHi
    if (distance < bestDistance) {
      bestDistance = distance
      best = zone
    }
  }
  return best
}

/** 同时缓存的解码结果上限。一个采样平均几百 KB，48 个大约几十 MiB。 */
const MAX_DECODED = 48

function rangeOf(zone: RawZone, generator: number): { lo: number; hi: number } | null {
  const entry = zone.generators?.[String(generator)]
  const range = entry?.range
  if (range && Number.isFinite(range.lo) && Number.isFinite(range.hi)) return range
  return null
}

export class SoundfontBank {
  readonly name: string
  readonly presetName: string
  readonly sampleCount: number

  private layers: VelocityLayer[]
  private decoded = new Map<SoundfontZone, AudioBuffer>()

  private constructor(name: string, presetName: string, layers: VelocityLayer[], sampleCount: number) {
    this.name = name
    this.presetName = presetName
    this.layers = layers
    this.sampleCount = sampleCount
  }

  /**
   * 解析一份 `.sf2`。
   *
   * 只取第一个预设（bank 0 / program 0，也就是钢琴）——这个功能面向的就是钢琴音色，
   * 没必要做完整的 GM 音色库选择。
   */
  static parse(bytes: Uint8Array, name: string): SoundfontBank {
    const font = new SoundFont2(bytes)
    const preset = font.presets?.[0]
    if (!preset) throw new Error('这个音源里没有任何预设')

    const layers: VelocityLayer[] = []
    for (const presetZone of preset.zones as unknown as RawZone[]) {
      const instrument = presetZone.instrument
      if (!instrument) continue
      const vel = rangeOf(presetZone, GEN_VEL_RANGE) ?? { lo: 0, hi: 127 }

      const zones: SoundfontZone[] = []
      for (const instrumentZone of instrument.zones as unknown as RawZone[]) {
        const sample = instrumentZone.sample
        if (!sample?.data?.length) continue
        const key = instrumentZone.keyRange ?? rangeOf(instrumentZone, GEN_KEY_RANGE) ?? { lo: 0, hi: 127 }
        zones.push({ keyLo: key.lo, keyHi: key.hi, sample })
      }
      if (zones.length) layers.push({ velLo: vel.lo, velHi: vel.hi, zones })
    }
    if (!layers.length) throw new Error('这个音源里没有可用的采样')

    return new SoundfontBank(name, preset.header?.name ?? name, layers, font.samples.length)
  }

  /** 音源覆盖的最低/最高键，用来判断某个音能不能用采样发。 */
  get keyRange(): { lo: number; hi: number } {
    let lo = 127
    let hi = 0
    for (const layer of this.layers) {
      for (const zone of layer.zones) {
        lo = Math.min(lo, zone.keyLo)
        hi = Math.max(hi, zone.keyHi)
      }
    }
    return { lo, hi }
  }

  covers(midi: number): boolean {
    const { lo, hi } = this.keyRange
    return midi >= lo && midi <= hi
  }

  /**
   * 选出 (音高, 力度) 对应的采样。
   *
   * 力度落在层与层之间、或者音高落在采样空隙里时，取最接近的一层/一个采样，
   * 而不是直接放弃发声——用户听到的应该是琴声，不是静音。
   */
  zoneFor(midi: number, velocity: number): SoundfontZone | null {
    const layer = pickVelocityLayer(this.layers, velocity)
    if (!layer) return null
    return pickZone(layer.zones, midi)
  }

  /** 把采样的 16 位 PCM 解码成 AudioBuffer；同一个采样只解码一次。 */
  bufferFor(ctx: AudioContext, zone: SoundfontZone): AudioBuffer | null {
    const cached = this.decoded.get(zone)
    if (cached) return cached

    const header = zone.sample.header
    const data = zone.sample.data
    if (!header || !data?.length) return null

    const rate = header.sampleRate > 0 ? header.sampleRate : 44100
    const buffer = ctx.createBuffer(1, data.length, rate)
    const channel = buffer.getChannelData(0)
    for (let i = 0; i < data.length; i++) channel[i] = data[i] / 32768

    this.decoded.set(zone, buffer)
    if (this.decoded.size > MAX_DECODED) {
      // Insertion-ordered: drop the oldest. Anything still playing keeps its own reference.
      const oldest = this.decoded.keys().next().value
      if (oldest !== undefined) this.decoded.delete(oldest)
    }
    return buffer
  }

  /** 播放速率：把采样自身的音高搬到目标音高上。 */
  playbackRateFor(zone: SoundfontZone, midi: number): number {
    const header = zone.sample.header
    const root = header?.originalPitch ?? 60
    const correction = header?.pitchCorrection ?? 0
    const semitones = midi - root - correction / 100
    return Math.pow(2, semitones / 12)
  }

  /** 释放解码缓存（换音源或关闭声音时）。 */
  dispose(): void {
    this.decoded.clear()
  }
}
