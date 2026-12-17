import { spawn } from 'node:child_process'
import { existsSync, mkdirSync } from 'node:fs'
import { mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, extname, join } from 'node:path'
import { app } from 'electron'
import { nativeImage } from 'electron'
import { readImageSize, MIN_RECOGNIZABLE_WIDTH } from './imageSize'
import { extractMusicXmlFromMxl, isZip } from './zip'

export type OmrEngineId = 'audiveris' | 'oemer'

export interface OmrSettings {
  engine: 'auto' | OmrEngineId
  /** Path to the Audiveris launcher (exe/bat) or to `audiveris.jar`. Empty = look on PATH. */
  audiverisPath: string
  /** Python executable that has `oemer` installed. Empty = use `python`. */
  pythonPath: string
}

export interface OmrEngineStatus {
  id: OmrEngineId
  name: string
  available: boolean
  detail: string
}

interface RunResult {
  code: number | null
  stdout: string
  stderr: string
  timedOut: boolean
}

function run(
  command: string,
  args: string[],
  timeoutMs: number,
  onLine?: (line: string) => void,
  env?: NodeJS.ProcessEnv
): Promise<RunResult> {
  return new Promise((resolve) => {
    let stdout = ''
    let stderr = ''
    let timedOut = false
    let settled = false

    const child = spawn(command, args, { windowsHide: true, env: env ? { ...process.env, ...env } : undefined })
    const timer = setTimeout(() => {
      timedOut = true
      child.kill()
    }, timeoutMs)

    const forward = (chunk: Buffer, sink: 'out' | 'err'): void => {
      const text = chunk.toString('utf8')
      if (sink === 'out') stdout += text
      else stderr += text
      if (!onLine) return
      for (const line of text.split(/\r?\n/)) {
        const trimmed = line.trim()
        if (trimmed) onLine(trimmed)
      }
    }

    child.stdout?.on('data', (chunk: Buffer) => forward(chunk, 'out'))
    child.stderr?.on('data', (chunk: Buffer) => forward(chunk, 'err'))
    child.on('error', (error) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolve({ code: null, stdout, stderr: `${stderr}${error.message}`, timedOut })
    })
    child.on('close', (code) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolve({ code, stdout, stderr, timedOut })
    })
  })
}

async function commandWorks(command: string, args: string[], timeoutMs = 8000): Promise<boolean> {
  try {
    const result = await run(command, args, timeoutMs)
    // A command that does not exist resolves with code === null and the spawn error in
    // stderr, which must not be mistaken for "it ran and printed something" — that false
    // positive made the app report oemer as available on machines with no `python` at all.
    if (result.code === null && !result.timedOut) return false
    // Some tools exit non-zero for `-help` while still being perfectly usable.
    return result.code === 0 || result.stdout.length + result.stderr.length > 0
  } catch {
    return false
  }
}

const AUDIVERIS_CANDIDATES = [
  'C:\\Program Files\\Audiveris\\audiveris.bat',
  'C:\\Program Files\\Audiveris\\Audiveris.exe',
  'C:\\Program Files\\Audiveris\\app\\bin\\Audiveris.bat',
  'C:\\Program Files (x86)\\Audiveris\\audiveris.bat'
]

/** Portable copies extracted next to the app (dev checkout or packaged resources). */
function portableCandidates(): string[] {
  const roots: string[] = []
  try {
    const base = app?.getAppPath?.()
    if (base) {
      roots.push(base, join(base, '..'))
    }
  } catch {
    /* not running inside Electron (unit tests) */
  }
  if (typeof process.resourcesPath === 'string' && process.resourcesPath) roots.push(process.resourcesPath)

  const names = [
    'audiveris.bat',
    'audiveris.cmd',
    'Audiveris.exe',
    'audiveris.jar',
    // macOS bundle layout
    join('Audiveris.app', 'Contents', 'MacOS', 'Audiveris'),
    join('Audiveris.app', 'Contents', 'MacOS', 'audiveris')
  ]
  const found: string[] = []
  for (const root of roots) {
    for (const name of names) {
      // bundled: <resources>/audiveris/...   portable dev copy: <root>/tools/audiveris/...
      found.push(join(root, 'audiveris', name))
      found.push(join(root, 'audiveris', 'Audiveris', name))
      found.push(join(root, 'tools', 'audiveris', name))
      found.push(join(root, 'tools', 'audiveris', 'Audiveris', name))
      found.push(join(root, 'tools', 'audiveris', 'app', 'bin', name))
    }
  }
  return found
}

function audiverisCommand(settings: OmrSettings): { command: string; prefix: string[] } | null {
  const configured = settings.audiverisPath.trim()
  if (configured) {
    if (extname(configured).toLowerCase() === '.jar') return { command: 'java', prefix: ['-jar', configured] }
    if (existsSync(configured)) return { command: configured, prefix: [] }
  }
  for (const candidate of [...portableCandidates(), ...AUDIVERIS_CANDIDATES]) {
    if (existsSync(candidate)) {
      if (extname(candidate).toLowerCase() === '.jar') return { command: 'java', prefix: ['-jar', candidate] }
      return { command: candidate, prefix: [] }
    }
  }
  return { command: 'audiveris', prefix: [] }
}

function oemerCommand(settings: OmrSettings): string {
  return settings.pythonPath.trim() || 'python'
}

export async function detectOmrEngines(settings: OmrSettings): Promise<OmrEngineStatus[]> {
  const audiveris = audiverisCommand(settings)
  let audiverisStatus: OmrEngineStatus = {
    id: 'audiveris',
    name: 'Audiveris',
    available: false,
    detail: '未找到（可在下方指定路径）'
  }
  if (audiveris) {
    const ok = await commandWorks(audiveris.command, [...audiveris.prefix, '-help'], 12000)
    audiverisStatus = ok
      ? { id: 'audiveris', name: 'Audiveris', available: true, detail: `可用：${audiveris.command}` }
      : {
          id: 'audiveris',
          name: 'Audiveris',
          available: false,
          detail: `跑不起来：${audiveris.command}（需要 Java 21）`
        }
  }

  const python = oemerCommand(settings)
  const oemerOk = await commandWorks(python, ['-c', 'import oemer; print("ok")'], 20000)
  const oemerStatus: OmrEngineStatus = {
    id: 'oemer',
    name: 'oemer',
    available: oemerOk,
    detail: oemerOk ? `可用：${python}` : `未安装到 ${python}（pip install oemer）`
  }

  return [audiverisStatus, oemerStatus]
}

/**
 * Where OMR jobs run. Deliberately not the system temp dir: some locked-down
 * environments (and this one) refuse writes there for child Java processes, which
 * makes Audiveris die while unpacking its classifier.
 */
/**
 * Environment for the external OMR engines.
 *
 * Every engine gets pointed at a writable work dir, because Audiveris unpacks its
 * classifier into the temp dir and refuses to run when that fails.
 *
 * `JAVA_TOOL_OPTIONS` is the delicate one: the JVM splits it on whitespace (quotes are
 * honoured, which is why the value is quoted here). Left unquoted, a work dir containing
 * a space — `~/Library/Application Support/...` on macOS, or any Windows profile like
 * `C:\Users\John Doe\...` — gets torn in half and the JVM exits with
 * `Unrecognized option: Support/fallkeys/omr-tmp/job-XXXX` before Audiveris ever starts.
 */
export function omrEngineEnv(workDir: string): NodeJS.ProcessEnv {
  return {
    TEMP: workDir,
    TMP: workDir,
    TMPDIR: workDir,
    JAVA_TOOL_OPTIONS: `-Djava.io.tmpdir="${workDir}"`
  }
}

export function workRoot(): string {
  const override = process.env.FALLKEYS_OMR_TMP
  if (override) {
    mkdirSync(override, { recursive: true })
    return override
  }
  try {
    const root = join(app.getPath('userData'), 'omr-tmp')
    mkdirSync(root, { recursive: true })
    return root
  } catch {
    return tmpdir()
  }
}

async function findScoreFiles(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true })
  const files = entries
    .filter((entry) => entry.isFile())
    .map((entry) => join(dir, entry.name))
    .filter((file) => /\.(mxl|musicxml|xml)$/i.test(file))
  if (files.length) {
    // A book (multi-page PDF) comes out as several scores; natural sort keeps page order.
    return files.sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
  }
  const found: string[] = []
  for (const entry of entries) {
    if (!entry.isDirectory()) continue
    found.push(...(await findScoreFiles(join(dir, entry.name))))
  }
  return found
}

const IMAGE_EXTENSIONS = ['.png', '.jpg', '.jpeg', '.bmp', '.tif', '.tiff', '.webp', '.pdf']

/** Sniffs the real format, because a pasted image often arrives without a useful name. */
function extensionFromBytes(data: Buffer): string {
  if (data.length > 8 && data[0] === 0x89 && data[1] === 0x50) return '.png'
  if (data.length > 3 && data[0] === 0xff && data[1] === 0xd8) return '.jpg'
  if (data.length > 4 && data.toString('ascii', 0, 4) === '%PDF') return '.pdf'
  if (data.length > 2 && data[0] === 0x42 && data[1] === 0x4d) return '.bmp'
  if (data.length > 4 && data.toString('ascii', 0, 4) === 'RIFF') return '.webp'
  if (data.length > 4 && (data[0] === 0x49 || data[0] === 0x4d)) return '.tiff'
  return '.png'
}

function safeSheetName(name: string, extension: string): string {
  const base = basename(name || '')
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ')
    .trim()
  if (!base) return `粘贴的乐谱${extension}`
  return IMAGE_EXTENSIONS.includes(extname(base).toLowerCase()) ? base : `${base}${extension}`
}

/**
 * Pages the user dropped or pasted have no file on disk (a clipboard image certainly
 * does not), while the recognizer needs a path — so write them into a staging folder.
 */
export async function stageSheetImages(
  inputs: Array<{ name: string; path?: string; data?: Uint8Array }>
): Promise<Array<{ name: string; path: string }>> {
  const staged: Array<{ name: string; path: string }> = []
  if (!Array.isArray(inputs) || !inputs.length) return staged

  for (const input of inputs) {
    if (!input || typeof input !== 'object') continue
    if (typeof input.path === 'string' && input.path && existsSync(input.path)) {
      staged.push({ name: safeSheetName(input.name || input.path, extname(input.path)), path: input.path })
      continue
    }
    if (!input.data || !input.data.length) continue

    const buffer = Buffer.from(input.data)
    const extension = extensionFromBytes(buffer)
    const dir = join(workRoot(), 'inputs')
    mkdirSync(dir, { recursive: true })
    const target = join(dir, `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}${extension}`)
    await writeFile(target, buffer)
    staged.push({ name: safeSheetName(input.name, extension), path: target })
  }

  return staged
}

/**
 * Audiveris needs the staff lines to be a handful of pixels apart. Screenshots, site
 * previews and phone photos are often far too small for that, which is the most common
 * reason a sheet "recognizes completely wrong" — so scale such inputs up first.
 */
async function prepareImage(imagePath: string, workDir: string): Promise<{ path: string; scale: number; width: number }> {
  if (/\.pdf$/i.test(imagePath)) return { path: imagePath, scale: 1, width: 0 }

  let width = 0
  try {
    width = readImageSize(await readFile(imagePath))?.width ?? 0
  } catch {
    width = 0
  }

  let scale = 1
  if (width > 0 && width < 1500) scale = Math.min(4, Math.ceil(1500 / width))
  else if (width > 6000) scale = 1 / Math.ceil(width / 6000)
  if (scale === 1) return { path: imagePath, scale: 1, width }

  try {
    const image = nativeImage.createFromPath(imagePath)
    if (image.isEmpty()) return { path: imagePath, scale: 1, width }
    const size = image.getSize()
    const resized = image.resize({
      width: Math.round(size.width * scale),
      height: Math.round(size.height * scale),
      quality: 'best'
    })
    const out = join(workDir, `prepared-${Math.random().toString(36).slice(2, 7)}.png`)
    await writeFile(out, resized.toPNG())
    return { path: out, scale, width }
  } catch {
    // No Electron image API (unit tests): pass the original through and let the caller
    // explain a likely resolution problem if recognition fails.
    return { path: imagePath, scale: 1, width }
  }
}

/** A low-resolution page is by far the most common reason recognition fails outright. */
function lowResolutionHint(width: number): string | null {
  if (!width || width >= MIN_RECOGNIZABLE_WIDTH) return null
  return `这张图只有 ${width}px 宽，谱线太密，识谱引擎读不出来。请换更清楚的图（建议 1500px 宽以上），或者找原始图片/PDF 再试。`
}

export interface RecognizeResult {
  /** The first recognized score (kept for simple callers). */
  musicXml: string
  /** Every score the engine produced, in page order (a multi-page PDF yields several). */
  musicXmls: string[]
  engine: OmrEngineId
  elapsedMs: number
  log: string[]
  /** How much the input had to be scaled up before recognition (1 = untouched). */
  scale: number
}

/**
 * Runs an OMR engine on one image and returns the sheet as MusicXML text.
 * Both engines are treated as external tools (never bundled): we only execute what
 * the user has installed and read the file it produces.
 */
export async function recognizeSheet(input: {
  imagePath: string
  settings: OmrSettings
  onLog?: (line: string) => void
}): Promise<RecognizeResult> {
  const { imagePath, settings } = input
  if (!existsSync(imagePath)) throw new Error(`图片不存在：${imagePath}`)
  const info = await stat(imagePath)
  if (!info.isFile()) throw new Error('只能识别单个图片文件')

  const engines = await detectOmrEngines(settings)
  const order: OmrEngineId[] =
    settings.engine === 'auto' ? ['audiveris', 'oemer'] : [settings.engine]
  const engine = order.find((id) => engines.find((item) => item.id === id)?.available)
  if (!engine) {
    throw new Error(
      '没有可用的识谱引擎。请安装 Audiveris（推荐，需要 Java 21）或 oemer（pip install oemer），然后在设置里指定路径。'
    )
  }

  const workDir = await mkdtemp(join(workRoot(), 'job-'))
  const log: string[] = []
  const onLine = (line: string): void => {
    if (log.length < 400) log.push(line)
    input.onLog?.(line)
  }
  const started = Date.now()
  const prepared = await prepareImage(imagePath, workDir)
  if (prepared.scale !== 1) {
    onLine(
      prepared.scale > 1
        ? `图片只有 ${Math.round(1 / prepared.scale)}x，已放大 ${prepared.scale} 倍再识别`
        : `图片过大，已缩小到 ${Math.round(prepared.scale * 100)}% 再识别`
    )
  }
  // Audiveris unpacks its classifier into the temp dir and refuses to run when that
  // fails, so point every engine at a directory we know is writable and clean it up.
  const engineEnv = omrEngineEnv(workDir)

  try {
    if (engine === 'audiveris') {
      const audiveris = audiverisCommand(settings)
      if (!audiveris) throw new Error('找不到 Audiveris')
      const result = await run(
        audiveris.command,
        [...audiveris.prefix, '-batch', '-export', '-output', workDir, prepared.path],
        240000,
        onLine,
        engineEnv
      )
      if (result.timedOut) throw new Error('识谱超时（4 分钟），这张图可能太大或是手写谱')
      if (result.code !== 0 && !(await findScoreFiles(workDir)).length) {
        throw new Error(lowResolutionHint(prepared.width) ?? `Audiveris 失败（退出码 ${result.code}）：${result.stderr.slice(-400)}`)
      }
    } else {
      const python = oemerCommand(settings)
      const result = await run(python, ['-m', 'oemer', prepared.path, '-o', workDir], 300000, onLine, engineEnv)
      if (result.timedOut) throw new Error('识谱超时（5 分钟）')
      if (result.code !== 0 && !(await findScoreFiles(workDir)).length) {
        throw new Error(lowResolutionHint(prepared.width) ?? `oemer 失败（退出码 ${result.code}）：${result.stderr.slice(-400)}`)
      }
    }

    const scoreFiles = await findScoreFiles(workDir)
    if (!scoreFiles.length) {
      throw new Error(`${engine} 没有输出 MusicXML（日志见下方）`)
    }

    const scores: string[] = []
    for (const scoreFile of scoreFiles) {
      const buffer = await readFile(scoreFile)
      const xml = isZip(buffer) ? extractMusicXmlFromMxl(buffer) : buffer.toString('utf8')
      if (xml.includes('score-partwise') || xml.includes('score-timewise')) scores.push(xml)
    }
    if (!scores.length) throw new Error('引擎输出的文件不是 MusicXML')

    return {
      musicXml: scores[0],
      musicXmls: scores,
      engine,
      elapsedMs: Date.now() - started,
      log,
      scale: prepared.scale
    }
  } finally {
    void rm(workDir, { recursive: true, force: true }).catch(() => undefined)
  }
}