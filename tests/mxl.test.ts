import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { extractMusicXmlFromMxl, isZip, readZipEntries } from '../src/main/zip'
import { musicXmlToSong } from '../src/shared/musicxml/parse'

const fixture = fileURLToPath(new URL('./fixtures/sample.mxl', import.meta.url))

describe('mxl (compressed MusicXML)', () => {
  it('lists the entries of a real zip archive', () => {
    const buffer = readFileSync(fixture)
    expect(isZip(buffer)).toBe(true)
    const entries = readZipEntries(buffer)
    const names = entries.map((entry) => entry.name)
    expect(names).toContain('score.xml')
    expect(names).toContain('META-INF/container.xml')
  })

  it('follows container.xml to the root score', () => {
    const xml = extractMusicXmlFromMxl(readFileSync(fixture))
    expect(xml).toContain('<score-partwise')
    const { song } = musicXmlToSong(xml, 'from mxl')
    expect(song.notes).toHaveLength(2)
    expect(song.notes[0].midi).toBe(67) // G4
    expect(song.notes[1].midi).toBe(69) // A4
    expect(song.bpm).toBe(90)
    expect(song.notes[1].time).toBeCloseTo(60 / 90, 5)
  })

  it('rejects data that is not a zip', () => {
    expect(isZip(Buffer.from('nope'))).toBe(false)
    expect(() => readZipEntries(Buffer.from('definitely not a zip file'))).toThrow(/ZIP/)
  })
})