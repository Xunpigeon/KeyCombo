import { describe, expect, it } from 'vitest'
import { buildKeyboardLayout } from '../src/shared/keyboard'
import { pickKeyAt } from '../src/renderer/src/core/hitTest'

// C4..C5, 40px white keys, black keys 58% wide centred on the white boundaries
const layout = buildKeyboardLayout({ firstMidi: 60, keyCount: 13, whiteWidth: 40, blackRatio: 0.58 })
const judgmentY = 700
const cssHeight = 900 // key bed is 200px, black keys end at 700 + 124 = 824

describe('key hit testing', () => {
  it('returns the white key when nothing overlaps', () => {
    expect(pickKeyAt(layout, 10, 750, judgmentY, cssHeight)).toBe(60) // C4
    expect(pickKeyAt(layout, 60, 750, judgmentY, cssHeight)).toBe(62) // D4, between C#4 and D#4
  })

  it('returns the black key inside its own drawn area', () => {
    // C#4 spans x 28.4..51.6, straddling the C4/D4 boundary at 40
    expect(pickKeyAt(layout, 35, 710, judgmentY, cssHeight)).toBe(61)
    expect(pickKeyAt(layout, 35, 820, judgmentY, cssHeight)).toBe(61) // still inside the black key
    expect(pickKeyAt(layout, 45, 800, judgmentY, cssHeight)).toBe(61)
  })

  it('hands the lower part of the key bed back to the white keys', () => {
    // below the black key (bottom at 824) the click must reach the white key underneath
    expect(pickKeyAt(layout, 35, 830, judgmentY, cssHeight)).toBe(60) // C4
    expect(pickKeyAt(layout, 45, 830, judgmentY, cssHeight)).toBe(62) // D4
    expect(pickKeyAt(layout, 35, 890, judgmentY, cssHeight)).toBe(60)
  })

  it('scales with the key-bed height', () => {
    // a much taller key bed pushes the black keys' bottom further down
    const tall = 1400
    expect(pickKeyAt(layout, 35, 1000, judgmentY, tall)).toBe(61)
    expect(pickKeyAt(layout, 35, 1000, judgmentY, cssHeight)).toBe(60)
  })

  it('returns null outside the keyboard', () => {
    expect(pickKeyAt(layout, 700, 750, judgmentY, cssHeight)).toBeNull()
  })
})