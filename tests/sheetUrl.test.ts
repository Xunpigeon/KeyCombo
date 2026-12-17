import { describe, expect, it } from 'vitest'
import { buildImagePdf, parseSheetPage, sheetTitleFrom, sheetFileName } from '../src/main/sheetUrl'

/** Mirrors the shape of a score page on a site that publishes sheets as images. */
const PAGE = `<!DOCTYPE html><html><head>
<title>测试曲-简易版-钢琴谱文件（五线谱、双手简谱、数字谱、Midi、PDF）免费下载</title>
</head><body>
  <div>五线谱 4张 &nbsp; 简谱 3张</div>
  <img src="/music/015/0014998/0014998-small.jpg" />
  <img data-original="https://sheets.example/music/015/0014998/0014998-w-b-1.png" />
  <img data-original="https://sheets.example/music/015/0014998/0014998-j-b-1.png" />
</body></html>`

const URL_UNDER_TEST = 'https://sheets.example/score-14998.html'

/**
 * A staff-notation preview page: the full-size image is site-relative, the page count sits in the
 * heading as "共N张", and the related-songs strip carries a different score's page image.
 */
const STAVE_PAGE = `<!DOCTYPE html><html><head>
<title>测试谱-很熟悉的旋律五线谱预览1-钢琴谱文件（五线谱、双手简谱、数字谱、Midi、PDF）免费下载</title>
</head><body>
  <h1 class="stave-h1">测试谱-很熟悉的旋律五线谱预览1</h1>
  <img src="/music/002/0001500/0001500-w-b-1.png" width="980" class="img-responsive DownMusicPNG" />
  <div class="stave-h2"><h2>测试谱-很熟悉的旋律五线谱预览 (共3张)</h2></div>
  <a href="/score-1500-2.html"><img src="/music/002/0001500/0001500-w-s-2.jpg" width="182" /></a>
  <img src="/music/014/0013602/0013602-w-b-1.png" />
  <img src="/music/021/0020051/0020051-small.jpg" />
</body></html>`

describe('sheet page parsing', () => {
  it('finds every staff-notation page and expands the page numbers', () => {
    const info = parseSheetPage(PAGE, URL_UNDER_TEST)
    expect(info).not.toBeNull()
    expect(info!.notation).toBe('w')
    expect(info!.pageCount).toBe(4)
    expect(info!.images).toHaveLength(4)
    expect(info!.images[0].url).toBe('https://sheets.example/music/015/0014998/0014998-w-b-1.png')
    expect(info!.images[3].url).toBe('https://sheets.example/music/015/0014998/0014998-w-b-4.png')
  })

  it('reads a usable song name out of the page title', () => {
    const info = parseSheetPage(PAGE, URL_UNDER_TEST)
    expect(info!.title).toBe('测试曲-简易版')
    expect(sheetTitleFrom('<title>小星星 - 钢琴谱</title>', 'x')).toBe('小星星')
  })

  it('handles a preview page whose images are site-relative', () => {
    const info = parseSheetPage(STAVE_PAGE, 'https://sheets.example/score-1500-1.html')
    expect(info).not.toBeNull()
    expect(info!.notation).toBe('w')
    expect(info!.pageCount).toBe(3)
    expect(info!.images[0].url).toBe('https://sheets.example/music/002/0001500/0001500-w-b-1.png')
    expect(info!.images[2].url).toBe('https://sheets.example/music/002/0001500/0001500-w-b-3.png')
    expect(info!.title).toBe('测试谱-很熟悉的旋律')
  })

  it('falls back to the numbered notation when there is no staff notation', () => {
    const onlyNumbers = PAGE.replace(/-w-b-1\.png/, '-j-b-2.png')
    const info = parseSheetPage(onlyNumbers, URL_UNDER_TEST)
    expect(info!.notation).toBe('j')
    expect(info!.pageCount).toBe(3)
  })

  it('gives up cleanly on pages without sheet images', () => {
    expect(parseSheetPage('<html><body>nothing here</body></html>', URL_UNDER_TEST)).toBeNull()
  })

  it('builds safe file names', () => {
    expect(sheetFileName('Test: of *Score*', 'pdf')).toBe('Test of Score.pdf')
    expect(sheetFileName('   ', 'pdf')).toBe('乐谱.pdf')
  })
})

describe('images to pdf', () => {
  const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xd9])

  it('writes a readable pdf structure', () => {
    const pdf = buildImagePdf(
      [
        { jpeg, width: 1000, height: 1400 },
        { jpeg, width: 1000, height: 1400 }
      ],
      '测试乐谱'
    )
    const text = pdf.toString('latin1')
    expect(text.startsWith('%PDF-1.4')).toBe(true)
    expect(text).toContain('/Type /Catalog')
    expect(text).toContain('/Count 2')
    expect(text).toContain('/Filter /DCTDecode')
    expect(text.trimEnd().endsWith('%%EOF')).toBe(true)
  })

  it('records an xref table that really points at the xref keyword', () => {
    const pdf = buildImagePdf([{ jpeg, width: 800, height: 600 }], 'xref')
    const text = pdf.toString('latin1')
    const startxref = Number(/startxref\s+(\d+)/.exec(text)?.[1])
    expect(startxref).toBeGreaterThan(0)
    expect(text.slice(startxref, startxref + 4)).toBe('xref')
    // every object listed in the table must resolve to "N 0 obj"
    const entries = [...text.slice(startxref).matchAll(/^(\d{10}) 00000 n $/gm)].map((m) => Number(m[1]))
    expect(entries.length).toBe(5) // catalog, pages, page, contents, image
    for (const offset of entries) {
      expect(text.slice(offset)).toMatch(/^\d+ 0 obj/)
    }
  })

  it('centres the image on an A4 page', () => {
    const pdf = buildImagePdf([{ jpeg, width: 2000, height: 1000 }], 'wide').toString('latin1')
    expect(pdf).toContain('/MediaBox [0 0 595 842]')
    const content = /q ([\d.]+) 0 0 ([\d.]+) ([\d.]+) ([\d.]+) cm/.exec(pdf)
    expect(content).not.toBeNull()
    const [width, height, x, y] = content!.slice(1).map(Number)
    expect(width / height).toBeCloseTo(2, 1)
    expect(x).toBeCloseTo((595 - width) / 2, 0)
    expect(y).toBeCloseTo((842 - height) / 2, 0)
  })
})