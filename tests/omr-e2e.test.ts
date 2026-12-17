import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { musicXmlToSong } from '../src/shared/musicxml/parse'
import { extractMusicXmlFromMxl, isZip } from '../src/main/zip'
import { parseMidi } from '../src/renderer/src/core/song'

/**
 * End-to-end check of the sheet-music pipeline against a real OMR engine.
 *
 * It needs two files, so it is skipped unless they are provided:
 *
 *   FALLKEYS_OMR_XML  MusicXML produced by Audiveris/oemer from the score image
 *   FALLKEYS_OMR_REF  the same piece as MIDI
 *
 * Example (Windows, Audiveris extracted under tools/audiveris):
 *   FALLKEYS_OMR_XML=.cache/omr-test/out/minuet.mxl FALLKEYS_OMR_REF=.cache/omr-test/minuet.mid npx vitest run omr
 */
const xmlPath = process.env.FALLKEYS_OMR_XML
const refPath = process.env.FALLKEYS_OMR_REF
const enginePath = process.env.FALLKEYS_AUDIVERIS
const pdfPath = process.env.FALLKEYS_OMR_PDF
const pagesEnv = process.env.FALLKEYS_OMR_PAGES
const outDir = process.env.FALLKEYS_OMR_OUT
const midiEnv = process.env.FALLKEYS_OMR_MIDI

describe.skipIf(!midiEnv)('quality of a recognized score', () => {
  it('points at the notes that look misread', async () => {
    const { parseMidi } = await import('../src/renderer/src/core/song')
    const { analyseRecognition, describeQuality } = await import('../src/shared/musicxml/quality')
    const song = parseMidi(readFileSync(midiEnv!), 'omr').song
    const report = analyseRecognition(song)
    console.log(
      `[quality] ${report.noteCount} notes, range ${report.minMidi}-${report.maxMidi}, ` +
        `octave jumps ${report.jumpOutliers.length}, far-from-median ${report.rangeOutliers.length}`
    )
    console.log(`[quality] verdict: ${describeQuality(report) ?? 'looks clean'}`)
    expect(report.noteCount).toBeGreaterThan(0)
  })
})

describe.skipIf(!enginePath || !pagesEnv)('multi-page OMR (needs a real engine)', () => {
  it('recognizes every page and merges them into one playable song', async () => {
    const { recognizeSheet } = await import('../src/main/omr')
    const { mergeMusicXmlPages } = await import('../src/shared/musicxml/merge')
    const { buildMidiFile } = await import('../src/renderer/src/core/song')
    const { basename, join } = await import('node:path')
    const { mkdirSync, writeFileSync } = await import('node:fs')

    const pagePaths = pagesEnv!
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean)
    const pages: Array<{ name: string; musicXml: string }> = []

    for (const pagePath of pagePaths) {
      const result = await recognizeSheet({
        imagePath: pagePath,
        settings: { engine: 'audiveris', audiverisPath: enginePath!, pythonPath: '' }
      })
      pages.push({ name: basename(pagePath), musicXml: result.musicXml })
      console.log(`[omr] ${basename(pagePath)}: ok in ${(result.elapsedMs / 1000).toFixed(1)}s`)
    }

    const merged = mergeMusicXmlPages(pages, 'City of Stars')
    console.log(
      `[omr] merged ${pages.length} pages: ${merged.song.notes.length} notes, ` +
        `${merged.song.duration.toFixed(1)}s, ${merged.tracks.length} tracks, ` +
        `range ${merged.song.minMidi}-${merged.song.maxMidi}`
    )

    if (outDir) {
      mkdirSync(outDir, { recursive: true })
      writeFileSync(join(outDir, 'score.musicxml'), pages.map((page) => page.musicXml).join('\n'), 'utf8')
      writeFileSync(
        join(outDir, 'score.mid'),
        Buffer.from(buildMidiFile('City of Stars', merged.song.notes))
      )
      console.log(`[omr] wrote score.musicxml and score.mid to ${outDir}`)
    }

    expect(merged.song.notes.length).toBeGreaterThan(200)
  }, 900000)
})

describe.skipIf(!enginePath || !pdfPath)('OMR engine through the app code', () => {
  it('runs the recognizer and returns usable MusicXML', async () => {
    const { recognizeSheet } = await import('../src/main/omr')
    const result = await recognizeSheet({
      imagePath: pdfPath!,
      settings: { engine: 'audiveris', audiverisPath: enginePath!, pythonPath: '' }
    })
    expect(result.musicXml).toContain('score-partwise')
    expect(result.elapsedMs).toBeGreaterThan(0)
    const { song } = musicXmlToSong(result.musicXml, 'via app')
    expect(song.notes.length).toBeGreaterThan(20)
    console.log(`[omr] app code path: ${song.notes.length} notes in ${(result.elapsedMs / 1000).toFixed(1)}s`)
  }, 300000)
})

describe.skipIf(!xmlPath || !refPath)('OMR end-to-end (needs a real engine)', () => {
  it('recognises a printed score close to the reference MIDI', () => {
    const raw = readFileSync(xmlPath!)
    const xml = isZip(raw) ? extractMusicXmlFromMxl(raw) : raw.toString('utf8')
    const { song, tracks, warnings } = musicXmlToSong(xml, 'omr')
    const reference = parseMidi(readFileSync(refPath!), 'reference').song

    expect(song.notes.length).toBeGreaterThan(20)
    expect(tracks.length).toBeGreaterThan(0)

    // note count within 25% of the reference
    const countRatio = song.notes.length / reference.notes.length
    expect(countRatio).toBeGreaterThan(0.75)
    expect(countRatio).toBeLessThan(1.25)

    // pitch distribution should overlap strongly (the melody has to survive)
    const histogram = (notes: Array<{ midi: number }>): Map<number, number> => {
      const map = new Map<number, number>()
      for (const note of notes) map.set(note.midi, (map.get(note.midi) ?? 0) + 1)
      return map
    }
    const a = histogram(song.notes)
    const b = histogram(reference.notes)
    let overlap = 0
    for (const [midi, count] of a) overlap += Math.min(count, b.get(midi) ?? 0)
    const similarity = (2 * overlap) / (song.notes.length + reference.notes.length)
    expect(similarity).toBeGreaterThan(0.7)

    // and the piece should land in the right tempo/ballpark duration
    const durationRatio = song.duration / reference.duration
    expect(durationRatio).toBeGreaterThan(0.75)
    expect(durationRatio).toBeLessThan(1.3)

    console.log(
      `[omr] notes ${song.notes.length}/${reference.notes.length}, ` +
        `similarity ${similarity.toFixed(2)}, duration ${song.duration.toFixed(1)}s vs ${reference.duration.toFixed(1)}s, ` +
        `warnings: ${warnings.join('; ') || 'none'}`
    )
  })
})