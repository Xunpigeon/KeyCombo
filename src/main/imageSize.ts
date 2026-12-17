export interface ImageSize {
  width: number
  height: number
  format: 'png' | 'jpeg' | 'gif' | 'bmp' | 'webp' | 'unknown'
}

/**
 * Reads the pixel size straight from the file header. Deliberately dependency-free:
 * recognition quality depends on resolution, and we want to say so even on machines
 * where the Electron image helpers are not available.
 */
export function readImageSize(buffer: Buffer): ImageSize | null {
  if (buffer.length > 24 && buffer[0] === 0x89 && buffer.toString('ascii', 1, 4) === 'PNG') {
    return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20), format: 'png' }
  }

  if (buffer.length > 4 && buffer[0] === 0xff && buffer[1] === 0xd8) {
    let offset = 2
    while (offset + 9 < buffer.length) {
      if (buffer[offset] !== 0xff) {
        offset++
        continue
      }
      const marker = buffer[offset + 1]
      if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
        offset += 2
        continue
      }
      const length = buffer.readUInt16BE(offset + 2)
      const isSof = marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc
      if (isSof) {
        return {
          height: buffer.readUInt16BE(offset + 5),
          width: buffer.readUInt16BE(offset + 7),
          format: 'jpeg'
        }
      }
      offset += 2 + length
    }
    return null
  }

  if (buffer.length > 10 && buffer.toString('ascii', 0, 3) === 'GIF') {
    return { width: buffer.readUInt16LE(6), height: buffer.readUInt16LE(8), format: 'gif' }
  }
  if (buffer.length > 26 && buffer[0] === 0x42 && buffer[1] === 0x4d) {
    return { width: buffer.readInt32LE(18), height: Math.abs(buffer.readInt32LE(22)), format: 'bmp' }
  }
  if (buffer.length > 30 && buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP') {
    return { width: 0, height: 0, format: 'webp' }
  }
  return null
}

/** Below this width the staff lines are usually too few pixels apart to recognize. */
export const MIN_RECOGNIZABLE_WIDTH = 1200