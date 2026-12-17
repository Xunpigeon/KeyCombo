import { existsSync, mkdirSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { nativeImage } from 'electron'

export interface SheetImageRef {
  name: string
  url: string
}

export interface SheetPageInfo {
  title: string
  /** Page 1 image URL, used to derive the other pages. */
  firstImageUrl: string
  pageCount: number
  /** 'w' = staff notation, 'j' = numbered notation. */
  notation: 'w' | 'j'
  images: SheetImageRef[]
}

/** Score pages are published as plain <img> tags, absolute or site-relative (`/pianomusic/...`). */
const IMAGE_URL_PATTERN = /["'(]((?:https?:)?\/\/[^"'\s)]+|\/[^"'\s)]+)\.(png|jpe?g)["')]/gi
/** The full-size page images end in `-<notation>-b-<page>`, e.g. `0001500-w-b-3.png`. */
const BIG_PAGE_SUFFIX = /-([wj])-b-(\d+)$/i

function absolute(url: string, base: string): string {
  if (url.startsWith('//')) return `https:${url}`
  if (url.startsWith('http')) return url
  try {
    return new URL(url, base).toString()
  } catch {
    return url
  }
}

/** Song name from the page title, with common boilerplate stripped. */
export function sheetTitleFrom(html: string, fallback: string): string {
  const title = /<title>([^<]*)<\/title>/i.exec(html)?.[1] ?? ''
  const cleaned = title
    .replace(/[-_|]?\s*(钢琴谱|五线谱|简谱|数字谱|双手简谱).*$/u, '')
    .replace(/[-_|]\s*$/u, '')
    .trim()
  return cleaned || fallback
}

/**
 * Reads the score pages out of a sheet page's HTML. Sites of this kind publish the
 * pages as plain images with a running number, and print the page count in the text,
 * so both can be recovered without any login.
 */
export function parseSheetPage(html: string, pageUrl: string): SheetPageInfo | null {
  const scanned: Array<{ notation: 'w' | 'j'; page: number; url: string }> = []
  IMAGE_URL_PATTERN.lastIndex = 0
  let match: RegExpExecArray | null
  while ((match = IMAGE_URL_PATTERN.exec(html))) {
    const suffix = BIG_PAGE_SUFFIX.exec(match[1])
    if (!suffix) continue
    scanned.push({
      notation: suffix[1].toLowerCase() === 'j' ? 'j' : 'w',
      page: Number(suffix[2]),
      url: absolute(`${match[1]}.${match[2]}`, pageUrl)
    })
  }
  if (!scanned.length) return null

  // "Related songs" blocks carry other scores' images as well; a score's own pages share a folder.
  const folders = new Map<string, typeof scanned>()
  for (const item of scanned) {
    const folder = item.url.slice(0, item.url.lastIndexOf('/'))
    const bucket = folders.get(folder)
    if (bucket) bucket.push(item)
    else folders.set(folder, [item])
  }
  const found = [...folders.values()].sort((a, b) => b.length - a.length)[0]
  if (!found?.length) return null

  const notation: 'w' | 'j' = found.some((item) => item.notation === 'w') ? 'w' : 'j'
  const wanted = found.filter((item) => item.notation === notation).sort((a, b) => a.page - b.page)
  const first = wanted[0]
  if (!first) return null

  const countMatch =
    new RegExp(`${notation === 'w' ? '五线谱' : '简谱'}\\s*(\\d+)\\s*(?:张|页)`).exec(html) ??
    /共\s*(\d+)\s*[张页]/.exec(html)
  const pageCount = Math.max(
    countMatch ? Number(countMatch[1]) : 0,
    wanted[wanted.length - 1].page,
    wanted.length
  )

  const images: SheetImageRef[] = []
  for (let page = 1; page <= pageCount; page++) {
    const known = wanted.find((item) => item.page === page)
    images.push({
      name: `第${page}页`,
      url: known ? known.url : first.url.replace(/-b-\d+\.(png|jpe?g)$/i, `-b-${page}.$1`)
    })
  }

  const fallback = decodeURIComponent(pageUrl.split('/').pop() ?? '乐谱').replace(/\.html?$/i, '')
  return {
    title: sheetTitleFrom(html, fallback),
    firstImageUrl: first.url,
    pageCount: images.length,
    notation,
    images
  }
}

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Safari/537.36'

const REQUEST_TIMEOUT_MS = 20000

/** Every request is bounded: a stalled download must not hang the import. */
function fetchWithTimeout(url: string, init: RequestInit = {}): Promise<Response> {
  return fetch(url, { ...init, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) })
}

async function fetchText(url: string, referer?: string): Promise<string> {
  const response = await fetchWithTimeout(url, {
    headers: { 'user-agent': UA, ...(referer ? { referer } : {}) }
  })
  if (!response.ok) throw new Error(`网页打不开（HTTP ${response.status}）`)
  return response.text()
}

/** Loads a sheet page and works out which images make up the score. */
export async function fetchSheetPage(pageUrl: string): Promise<SheetPageInfo> {
  const url = pageUrl.trim()
  if (!/^https?:\/\//i.test(url)) throw new Error('请填完整的网址（以 http:// 或 https:// 开头）')
  const html = await fetchText(url)
  const info = parseSheetPage(html, url)
  if (!info) {
    throw new Error('这个页面里没找到五线谱图片（只支持把谱面作为图片发布的页面：图片文件名形如 -w-b-1.png）')
  }

  // The page often lists only page 1; drop the ones that do not exist.
  const existing: SheetImageRef[] = []
  for (const image of info.images) {
    try {
      const response = await fetchWithTimeout(image.url, {
        method: 'HEAD',
        headers: { 'user-agent': UA, referer: url }
      })
      // Missing page images answer 200 with an empty body here, so the length is what separates them.
      if (response.ok && Number(response.headers.get('content-length') ?? '1') > 0) existing.push(image)
    } catch {
      /* skip pages that do not answer */
    }
  }
  if (!existing.length) throw new Error('谱面图片下载不了（可能需要登录，或者链接已失效）')
  return { ...info, images: existing, pageCount: existing.length }
}

export interface DownloadedSheet {
  title: string
  pageCount: number
  files: Array<{ name: string; path: string }>
}

export async function downloadSheetImages(info: SheetPageInfo, dir: string): Promise<DownloadedSheet> {
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true })
  const safe = info.title.replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60)
  const files: Array<{ name: string; path: string }> = []

  for (let index = 0; index < info.images.length; index++) {
    const image = info.images[index]
    try {
      const response = await fetchWithTimeout(image.url, {
        headers: { 'user-agent': UA, referer: info.firstImageUrl }
      })
      if (!response.ok) continue
      const buffer = Buffer.from(await response.arrayBuffer())
      if (buffer.length < 512) continue
      const extension = /\.jpe?g$/i.test(image.url) ? 'jpg' : 'png'
      const target = join(dir, `${safe || 'sheet'} p${index + 1}.${extension}`)
      await writeFile(target, buffer)
      files.push({ name: `${safe || '乐谱'} 第${index + 1}页.${extension}`, path: target })
    } catch {
      /* one bad page should not lose the rest */
    }
  }

  if (!files.length) throw new Error('一张图片都没下载成功')
  return { title: safe || info.title, pageCount: files.length, files }
}

interface PdfImage {
  jpeg: Buffer
  width: number
  height: number
}

/**
 * Writes a plain PDF with one sheet per page. Deliberately dependency-free: the pages
 * are embedded as JPEG (DCTDecode) streams, which every reader understands.
 */
export function buildImagePdf(images: PdfImage[], title: string): Buffer {
  const pageWidth = 595 // A4 at 72 dpi
  const pageHeight = 842
  const chunks: Buffer[] = []
  let size = 0

  const push = (data: Buffer | string): void => {
    const buffer = typeof data === 'string' ? Buffer.from(data, 'latin1') : data
    chunks.push(buffer)
    size += buffer.length
  }

  const objectCount = 2 + images.length * 3
  const objectOffsets = new Array<number>(objectCount + 1).fill(0)
  const startObject = (id: number): void => {
    objectOffsets[id] = size
    push(`${id} 0 obj\n`)
  }

  push('%PDF-1.4\n%\u00e2\u00e3\u00cf\u00d3\n')

  startObject(1)
  push('<< /Type /Catalog /Pages 2 0 R >>\nendobj\n')

  const pageIds = images.map((_, index) => 3 + index * 3)
  startObject(2)
  push(`<< /Type /Pages /Count ${images.length} /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] >>\nendobj\n`)

  images.forEach((image, index) => {
    const pageId = 3 + index * 3
    const contentId = pageId + 1
    const imageId = pageId + 2

    const scale = Math.min((pageWidth - 24) / image.width, (pageHeight - 24) / image.height)
    const drawWidth = image.width * scale
    const drawHeight = image.height * scale
    const offsetX = (pageWidth - drawWidth) / 2
    const offsetY = (pageHeight - drawHeight) / 2
    const content = `q ${drawWidth.toFixed(2)} 0 0 ${drawHeight.toFixed(2)} ${offsetX.toFixed(2)} ${offsetY.toFixed(2)} cm /Im0 Do Q\n`

    startObject(pageId)
    push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageWidth} ${pageHeight}] ` +
        `/Resources << /XObject << /Im0 ${imageId} 0 R >> >> /Contents ${contentId} 0 R >>\nendobj\n`
    )

    startObject(contentId)
    push(`<< /Length ${Buffer.byteLength(content, 'latin1')} >>\nstream\n${content}endstream\nendobj\n`)

    startObject(imageId)
    push(
      `<< /Type /XObject /Subtype /Image /Width ${image.width} /Height ${image.height} ` +
        `/ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${image.jpeg.length} >>\nstream\n`
    )
    push(image.jpeg)
    push('\nendstream\nendobj\n')
  })

  const xrefOffset = size
  push(`xref\n0 ${objectCount + 1}\n0000000000 65535 f \n`)
  for (let id = 1; id <= objectCount; id++) {
    push(`${String(objectOffsets[id]).padStart(10, '0')} 00000 n \n`)
  }
  push(
    `trailer\n<< /Size ${objectCount + 1} /Root 1 0 R /Info << /Title (${title.replace(/[()\\]/g, '')}) >> >>\n` +
      `startxref\n${xrefOffset}\n%%EOF\n`
  )

  return Buffer.concat(chunks)
}

/** Turns the downloaded pages into one PDF, used both for archiving and for the OMR run. */
export async function saveSheetPdf(
  files: Array<{ name: string; path: string }>,
  outputPath: string,
  title: string
): Promise<string> {
  const images: PdfImage[] = []
  for (const file of files) {
    const image = nativeImage.createFromPath(file.path)
    if (image.isEmpty()) continue
    const size = image.getSize()
    if (!size.width || !size.height) continue
    images.push({ jpeg: image.toJPEG(88), width: size.width, height: size.height })
  }
  if (!images.length) throw new Error('PDF 生成失败：读不到图片')

  const pdf = buildImagePdf(images, title)
  await writeFile(outputPath, pdf)
  return outputPath
}

export function sheetFileName(title: string, extension: string): string {
  const safe = title.replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80)
  return `${safe || '乐谱'}.${extension}`
}
