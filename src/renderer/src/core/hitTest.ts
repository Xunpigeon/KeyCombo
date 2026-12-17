import { BLACK_KEY_HEIGHT_RATIO, type KeyboardLayout } from '../../../shared/keyboard'

/**
 * Which key is under the pointer. Black keys only exist in the upper part of the key
 * bed, so a click below them belongs to the white key they overlap — otherwise the
 * black key would steal clicks from a much larger area than it is drawn on.
 */
export function pickKeyAt(
  layout: KeyboardLayout,
  x: number,
  y: number,
  judgmentY: number,
  cssHeight: number
): number | null {
  const keybedHeight = Math.max(20, cssHeight - judgmentY)
  const blackBottom = judgmentY + keybedHeight * BLACK_KEY_HEIGHT_RATIO
  let white: number | null = null
  for (const key of layout.keys) {
    if (x < key.x || x >= key.x + key.width) continue
    if (key.black) {
      if (y <= blackBottom) return key.midi
      continue
    }
    white = key.midi
  }
  return white
}