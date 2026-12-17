import { inflateRawSync } from 'node:zlib'

export interface ZipEntry {
  name: string
  data: Buffer
}

const EOCD_SIGNATURE = 0x06054b50
const CENTRAL_SIGNATURE = 0x02014b50
const LOCAL_SIGNATURE = 0x04034b50

/**
 * Minimal ZIP reader. `.mxl` (compressed MusicXML) is a plain ZIP, and pulling a
 * dependency in just to read two small text files is not worth it.
 */
export function readZipEntries(buffer: Buffer): ZipEntry[] {
  const eocd = findEocd(buffer)
  if (eocd < 0) throw new Error('不是有效的 ZIP / MusicXML 压缩包')

  const entryCount = buffer.readUInt16LE(eocd + 10)
  let cursor = buffer.readUInt32LE(eocd + 16)
  const entries: ZipEntry[] = []

  for (let i = 0; i < entryCount; i++) {
    if (cursor + 46 > buffer.length || buffer.readUInt32LE(cursor) !== CENTRAL_SIGNATURE) break
    const method = buffer.readUInt16LE(cursor + 10)
    const compressedSize = buffer.readUInt32LE(cursor + 20)
    const nameLength = buffer.readUInt16LE(cursor + 28)
    const extraLength = buffer.readUInt16LE(cursor + 30)
    const commentLength = buffer.readUInt16LE(cursor + 32)
    const localOffset = buffer.readUInt32LE(cursor + 42)
    const rawName = buffer.subarray(cursor + 46, cursor + 46 + nameLength).toString('utf8')
    cursor += 46 + nameLength + extraLength + commentLength

    // some Windows zip tools write backslashes
    const name = rawName.replace(/\\/g, '/')
    if (name.endsWith('/')) continue

    const data = readLocalData(buffer, localOffset, compressedSize, method)
    if (data) entries.push({ name, data })
  }

  return entries
}

function findEocd(buffer: Buffer): number {
  const min = Math.max(0, buffer.length - 22 - 0xffff)
  for (let i = buffer.length - 22; i >= min; i--) {
    if (buffer.readUInt32LE(i) === EOCD_SIGNATURE) return i
  }
  return -1
}

function readLocalData(buffer: Buffer, localOffset: number, compressedSize: number, method: number): Buffer | null {
  if (localOffset + 30 > buffer.length) return null
  if (buffer.readUInt32LE(localOffset) !== LOCAL_SIGNATURE) return null
  const nameLength = buffer.readUInt16LE(localOffset + 26)
  const extraLength = buffer.readUInt16LE(localOffset + 28)
  const start = localOffset + 30 + nameLength + extraLength
  const raw = buffer.subarray(start, start + compressedSize)
  if (method === 0) return Buffer.from(raw)
  if (method === 8) return inflateRawSync(raw)
  return null
}

/**
 * Pulls the score XML out of a `.mxl` archive, following META-INF/container.xml
 * when present (that is what the MusicXML spec says the root file is).
 */
export function extractMusicXmlFromMxl(buffer: Buffer): string {
  const entries = readZipEntries(buffer)
  if (!entries.length) throw new Error('压缩包里没有文件')

  const container = entries.find((entry) => entry.name.toLowerCase() === 'meta-inf/container.xml')
  if (container) {
    const xml = container.data.toString('utf8')
    const match = /full-path\s*=\s*"([^"]+)"/i.exec(xml) ?? /full-path\s*=\s*'([^']+)'/i.exec(xml)
    if (match) {
      const wanted = match[1].replace(/\\/g, '/').toLowerCase()
      const root = entries.find((entry) => entry.name.toLowerCase() === wanted)
      if (root) return root.data.toString('utf8')
    }
  }

  const fallback = entries.find((entry) => /\.(musicxml|xml)$/i.test(entry.name))
  if (!fallback) throw new Error('压缩包里找不到 MusicXML')
  return fallback.data.toString('utf8')
}

export function isZip(buffer: Buffer): boolean {
  return buffer.length > 4 && buffer[0] === 0x50 && buffer[1] === 0x4b
}