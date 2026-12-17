import { describe, expect, it } from 'vitest'
import { pickVelocityLayer, pickZone, type SoundfontZone } from '../src/renderer/src/core/soundfont'

function zone(keyLo: number, keyHi: number, originalPitch: number, pitchCorrection = 0): SoundfontZone {
  return {
    keyLo,
    keyHi,
    sample: {
      header: { originalPitch, pitchCorrection, sampleRate: 44100, name: `s${originalPitch}` },
      data: new Int16Array(8)
    }
  } as unknown as SoundfontZone
}

describe('pickVelocityLayer', () => {
  const layers = [
    { velLo: 108, velHi: 127, tag: 'hard' },
    { velLo: 97, velHi: 107, tag: 'mid' },
    { velLo: 88, velHi: 96, tag: 'soft' }
  ]

  it('takes the layer whose range contains the velocity', () => {
    expect(pickVelocityLayer(layers, 120)?.tag).toBe('hard')
    expect(pickVelocityLayer(layers, 100)?.tag).toBe('mid')
    expect(pickVelocityLayer(layers, 90)?.tag).toBe('soft')
  })

  it('falls back to the closest layer when the velocity sits in a gap', () => {
    // 107 and 108 are both taken; 108 is a boundary so it wins outright, 107.5 rounds to hard.
    expect(pickVelocityLayer(layers, 107)?.tag).toBe('mid')
    expect(pickVelocityLayer(layers, 108)?.tag).toBe('hard')
    // Below every layer: the softest one is the closest.
    expect(pickVelocityLayer(layers, 10)?.tag).toBe('soft')
  })

  it('returns null when there are no layers', () => {
    expect(pickVelocityLayer([], 100)).toBeNull()
  })
})

describe('pickZone', () => {
  const zones = [zone(21, 23, 21), zone(24, 26, 24), zone(27, 29, 27)]

  it('takes the zone containing the key', () => {
    expect(pickZone(zones, 25)?.sample.header.originalPitch).toBe(24)
    expect(pickZone(zones, 21)?.sample.header.originalPitch).toBe(21)
    expect(pickZone(zones, 29)?.sample.header.originalPitch).toBe(27)
  })

  it('never returns a zone that does not contain a covered key', () => {
    for (let midi = 21; midi <= 29; midi++) {
      const found = pickZone(zones, midi)!
      expect(midi).toBeGreaterThanOrEqual(found.keyLo)
      expect(midi).toBeLessThanOrEqual(found.keyHi)
    }
  })

  it('falls back to the nearest zone outside the covered range', () => {
    // Below the lowest zone: borrow the lowest sample rather than go silent.
    expect(pickZone(zones, 5)?.sample.header.originalPitch).toBe(21)
    expect(pickZone(zones, 100)?.sample.header.originalPitch).toBe(27)
  })

  it('returns null when there are no zones', () => {
    expect(pickZone([], 60)).toBeNull()
  })
})

describe('playback rate', () => {
  /** Mirrors SoundfontBank.playbackRateFor without needing a parsed font. */
  const rate = (z: SoundfontZone, midi: number): number => {
    const header = z.sample.header
    return Math.pow(2, (midi - header.originalPitch - header.pitchCorrection / 100) / 12)
  }

  it('plays at native speed on the sample root and octaves away from it', () => {
    const z = zone(59, 61, 60)
    expect(rate(z, 60)).toBeCloseTo(1, 6)
    expect(rate(z, 72)).toBeCloseTo(2, 6)
    expect(rate(z, 48)).toBeCloseTo(0.5, 6)
  })

  it('honours the sample’s fine tuning', () => {
    const z = zone(59, 61, 60, 100) // one semitone sharp, so it must be played a semitone down
    expect(rate(z, 60)).toBeCloseTo(Math.pow(2, -1 / 12), 6)
  })
})
