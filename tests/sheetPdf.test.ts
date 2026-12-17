import { readFileSync, mkdirSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it, vi } from 'vitest'

const fixture = fileURLToPath(new URL('./fixtures/sample-photo.jpg', import.meta.url))

// nativeImage is only used to decode/re-encode the pages; the PDF writer itself is what
// this checks, so a faithful stand-in keeps the test runnable outside Electron.
vi.mock('electron', () => ({
  nativeImage: {
    createFromPath: (path: string) => {
      const data = readFileSync(path)
      return {
        isEmpty: () => data.length === 0,
        getSize: () => ({ width: 800, height: 1000 }),
        toJPEG: () => data
      }
    }
  }
}))

const { saveSheetPdf, buildImagePdf } = await import('../src/main/sheetUrl')

describe('sheet pdf output', () => {
  it('writes a pdf that an outside reader can open', async () => {
    const outDir = join(tmpdir(), 'fallkeys-pdf-check')
    mkdirSync(outDir, { recursive: true })
    const target = join(outDir, 'sheet.pdf')

    await saveSheetPdf([{ name: 'page 1', path: fixture }], target, 'Fixture')
    expect(existsSync(target)).toBe(true)

    const pdf = readFileSync(target)
    expect(pdf.subarray(0, 8).toString('latin1')).toBe('%PDF-1.4')
    expect(pdf.toString('latin1').trimEnd().endsWith('%%EOF')).toBe(true)

    // the image must be embedded as a real JPEG (SOI marker) inside a DCTDecode stream
    const text = pdf.toString('latin1')
    const streamStart = text.indexOf('stream\n', text.indexOf('/DCTDecode')) + 'stream\n'.length
    expect(pdf.subarray(streamStart, streamStart + 2)).toEqual(Buffer.from([0xff, 0xd8]))

    // A copy next to the repo artefacts, so the same file can be handed to the OCR engine
    // for an outside sanity check (see docs/SHEET-IMPORT.md).
    const handoff = fileURLToPath(new URL('../.cache/pdf-check/sheet.pdf', import.meta.url))
    mkdirSync(dirname(handoff), { recursive: true })
    const { writeFileSync } = await import('node:fs')
    writeFileSync(handoff, pdf)

    const pages = buildImagePdf(
      [
        { jpeg: pdf.subarray(streamStart, streamStart + 100), width: 100, height: 100 },
        { jpeg: pdf.subarray(streamStart, streamStart + 100), width: 100, height: 100 }
      ],
      'two'
    )
    expect(pages.toString('latin1')).toContain('/Count 2')
  })
})