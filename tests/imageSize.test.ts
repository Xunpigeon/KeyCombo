import { describe, expect, it } from 'vitest'
import { readImageSize, MIN_RECOGNIZABLE_WIDTH } from '../src/main/imageSize'

function png(width: number, height: number): Buffer {
  const buffer = Buffer.alloc(40)
  buffer.write('\x89PNG\r\n\x1a\n', 0, 'binary')
  buffer.writeUInt32BE(13, 8)
  buffer.write('IHDR', 12, 'ascii')
  buffer.writeUInt32BE(width, 16)
  buffer.writeUInt32BE(height, 20)
  return buffer
}

function jpeg(width: number, height: number): Buffer {
  const sof = Buffer.alloc(11)
  sof.writeUInt16BE(0xffc0, 0)
  sof.writeUInt16BE(8, 2) // segment length
  sof.writeUInt8(8, 4) // precision
  sof.writeUInt16BE(height, 5)
  sof.writeUInt16BE(width, 7)
  return Buffer.concat([Buffer.from([0xff, 0xd8]), sof, Buffer.from([0xff, 0xd9])])
}

describe('image size sniffing', () => {
  it('reads PNG dimensions', () => {
    expect(readImageSize(png(2500, 3400))).toEqual({ width: 2500, height: 3400, format: 'png' })
  })

  it('reads JPEG dimensions', () => {
    expect(readImageSize(jpeg(1200, 1600))).toEqual({ width: 1200, height: 1600, format: 'jpeg' })
  })

  it('skips the APP0/JFIF segment before the frame header', () => {
    const jfif = Buffer.alloc(18)
    jfif.writeUInt16BE(0xffe0, 0)
    jfif.writeUInt16BE(16, 2)
    const buffer = Buffer.concat([Buffer.from([0xff, 0xd8]), jfif, jpeg(800, 600).subarray(2)])
    expect(readImageSize(buffer)?.width).toBe(800)
  })

  it('returns null for data that is not an image', () => {
    expect(readImageSize(Buffer.from('not an image at all'))).toBeNull()
    expect(readImageSize(Buffer.alloc(0))).toBeNull()
  })

  it('knows the practical minimum width', () => {
    expect(MIN_RECOGNIZABLE_WIDTH).toBeGreaterThan(500)
  })
})