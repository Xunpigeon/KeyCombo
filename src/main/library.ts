import { app } from 'electron'
import { existsSync, mkdirSync } from 'node:fs'
import { copyFile, mkdtemp, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { basename, join } from 'node:path'

export interface LibraryEntry {
  id: string
  /** Display name (no extension). */
  name: string
  kind: 'midi' | 'score'
  /** File name inside the library folder. */
  fileName: string
  /** Where it came from originally (a path that may no longer exist). */
  sourcePath?: string
  createdAt: number
  noteCount?: number
  durationSec?: number
  tracks?: number
  /** Best rhythm-mode score for this song (0 – 100,000), if ever completed. */
  bestScore?: number
  /** Rank of that best score: AP / FC / V / S / A / B / C / F. */
  bestRank?: string
  /** Computed on read: the file is not in the folder any more. */
  missing?: boolean
}

export interface LibraryAddInput {
  name: string
  kind: 'midi' | 'score'
  data: Uint8Array
  sourcePath?: string
  noteCount?: number
  durationSec?: number
  tracks?: number
}

interface LibraryIndex {
  version: 1
  entries: LibraryEntry[]
}

/**
 * The song library is just a folder the user picks: plain `.mid` files plus a small
 * `library.json` next to them. Copy the folder to another machine (Windows → Mac) and
 * point the app at it there; unknown .mid files found in the folder are imported.
 */
let configuredDir = ''

export function setLibraryDir(dir: string): void {
  configuredDir = typeof dir === 'string' ? dir : ''
}

export function libraryDir(): string {
  const dir = configuredDir.trim() || defaultLibraryDir()
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true })
  return dir
}

/** Somewhere the user can actually find and copy to another machine. */
export function defaultLibraryDir(): string {
  try {
    return join(app.getPath('music'), 'FallKeys')
  } catch {
    return join(app.getPath('userData'), 'songs')
  }
}

/** Moves a library created by an older version (kept under userData) to the new home. */
export async function migrateLegacyLibrary(): Promise<void> {
  try {
    const target = libraryDir()
    const legacy = join(app.getPath('userData'), 'songs')
    if (target === legacy) return
    if (existsSync(join(target, 'library.json'))) return
    if (!existsSync(join(legacy, 'library.json'))) return

    const index = JSON.parse(await readFile(join(legacy, 'library.json'), 'utf8')) as LibraryIndex
    for (const entry of index.entries ?? []) {
      const from = join(legacy, entry.fileName)
      const to = join(target, entry.fileName)
      if (!existsSync(from) || existsSync(to)) continue
      await copyFile(from, to)
    }
    await writeFile(join(target, 'library.json'), JSON.stringify(index, null, 2), 'utf8')
  } catch {
    /* nothing to migrate */
  }
}

function indexPath(): string {
  return join(libraryDir(), 'library.json')
}

async function readIndex(): Promise<LibraryIndex> {
  try {
    const raw = await readFile(indexPath(), 'utf8')
    const parsed = JSON.parse(raw) as LibraryIndex
    if (!parsed || !Array.isArray(parsed.entries)) return { version: 1, entries: [] }
    return {
      version: 1,
      entries: parsed.entries.filter(
        (entry): entry is LibraryEntry =>
          !!entry &&
          typeof entry.id === 'string' &&
          typeof entry.name === 'string' &&
          typeof entry.fileName === 'string' &&
          (entry.kind === 'midi' || entry.kind === 'score')
      )
    }
  } catch {
    return { version: 1, entries: [] }
  }
}

async function writeIndex(index: LibraryIndex): Promise<void> {
  await writeFile(indexPath(), JSON.stringify(index, null, 2), 'utf8')
}

function sanitize(name: string): string {
  const cleaned = name
    .replace(/\.[a-z0-9]{2,5}$/i, '')
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  return cleaned.slice(0, 80) || '未命名'
}

async function uniqueFileName(base: string): Promise<string> {
  const dir = libraryDir()
  const existing = new Set((await readdir(dir)).map((item) => item.toLowerCase()))
  let candidate = `${base}.mid`
  let counter = 2
  while (existing.has(candidate.toLowerCase())) {
    candidate = `${base} (${counter}).mid`
    counter++
  }
  return candidate
}

export async function listLibrary(): Promise<LibraryEntry[]> {
  const index = await readIndex()
  const dir = libraryDir()
  // A missing file is reported, never silently dropped: the user may just have moved the
  // folder, and losing their song list would be worse than showing a broken row.
  return index.entries
    .map((entry) => ({ ...entry, missing: !existsSync(join(dir, entry.fileName)) }))
    .sort((a, b) => b.createdAt - a.createdAt)
}

export async function addToLibrary(input: LibraryAddInput): Promise<LibraryEntry | null> {
  try {
    const index = await readIndex()
    const dir = libraryDir()
    const name = sanitize(input.name)

    // Re-importing the same file updates the existing entry instead of piling up copies.
    const duplicate = input.sourcePath
      ? index.entries.find((entry) => entry.sourcePath === input.sourcePath && entry.name === name)
      : undefined

    if (duplicate) {
      await writeFile(join(dir, duplicate.fileName), Buffer.from(input.data))
      duplicate.createdAt = Date.now()
      duplicate.noteCount = input.noteCount ?? duplicate.noteCount
      duplicate.durationSec = input.durationSec ?? duplicate.durationSec
      duplicate.tracks = input.tracks ?? duplicate.tracks
      await writeIndex(index)
      return duplicate
    }

    const fileName = await uniqueFileName(name)
    await writeFile(join(dir, fileName), Buffer.from(input.data))
    const entry: LibraryEntry = {
      id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
      name,
      kind: input.kind,
      fileName,
      sourcePath: input.sourcePath,
      createdAt: Date.now(),
      noteCount: input.noteCount,
      durationSec: input.durationSec,
      tracks: input.tracks
    }
    index.entries.push(entry)
    await writeIndex(index)
    return entry
  } catch {
    return null
  }
}

export async function readLibrarySong(id: string): Promise<{ entry: LibraryEntry; data: Uint8Array } | null> {
  const index = await readIndex()
  const entry = index.entries.find((item) => item.id === id)
  if (!entry) return null
  try {
    const data = await readFile(join(libraryDir(), entry.fileName))
    return { entry, data: new Uint8Array(data) }
  } catch {
    return null
  }
}

/**
 * Overwrites the bytes of an existing library entry (「整理」 rewrites the .mid in place).
 *
 * Written through a temporary file and renamed over the original, so a crash or a full
 * disk cannot leave the user with a half-written song. The index metadata is refreshed
 * because aligning onsets can change the duration slightly.
 */
export async function writeLibrarySong(
  id: string,
  data: Uint8Array,
  meta?: { noteCount?: number; durationSec?: number }
): Promise<LibraryEntry | null> {
  const index = await readIndex()
  const entry = index.entries.find((item) => item.id === id)
  if (!entry) return null
  const dir = libraryDir()
  const target = join(dir, entry.fileName)
  const temp = join(dir, `.${entry.id}.tmp`)
  try {
    await writeFile(temp, Buffer.from(data))
    await rename(temp, target)
  } catch {
    try {
      await rm(temp, { force: true })
    } catch {
      /* best effort */
    }
    return null
  }
  if (typeof meta?.noteCount === 'number') entry.noteCount = meta.noteCount
  if (typeof meta?.durationSec === 'number') entry.durationSec = meta.durationSec
  await writeIndex(index)
  return entry
}

/**
 * Stores a completed rhythm-mode result. Only a higher score (or a better rank at the
 * same score) replaces the stored best; everything else leaves the entry untouched.
 */
export async function recordLibraryScore(
  id: string,
  score: number,
  rank: string
): Promise<LibraryEntry | null> {
  if (!Number.isFinite(score)) return null
  const clamped = Math.max(0, Math.min(100_000, Math.round(score)))
  const index = await readIndex()
  const entry = index.entries.find((item) => item.id === id)
  if (!entry) return null
  const previous = typeof entry.bestScore === 'number' ? entry.bestScore : -1
  const weights: Record<string, number> = { AP: 8, FC: 7, V: 6, S: 5, A: 4, B: 3, C: 2, F: 1 }
  const betterRank = clamped === previous && (weights[rank] ?? 0) > (weights[entry.bestRank ?? ''] ?? 0)
  if (clamped > previous || betterRank) {
    entry.bestScore = clamped
    entry.bestRank = rank
    await writeIndex(index)
  }
  return entry
}

export async function removeFromLibrary(id: string): Promise<void> {
  const index = await readIndex()
  const entry = index.entries.find((item) => item.id === id)
  if (!entry) return
  index.entries = index.entries.filter((item) => item.id !== id)
  await writeIndex(index)
  try {
    await rm(join(libraryDir(), entry.fileName), { force: true })
  } catch {
    /* already gone */
  }
}

/**
 * Registers every `.mid` in the folder that the index does not know yet. This is what
 * makes "copy my library folder from the PC to the Mac" work without re-importing.
 */
export async function scanLibraryFolder(): Promise<LibraryEntry[]> {
  const index = await readIndex()
  const dir = libraryDir()
  let changed = false
  try {
    const files = await readdir(dir)
    const known = new Set(index.entries.map((entry) => entry.fileName.toLowerCase()))
    for (const file of files.sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))) {
      if (!/\.(mid|midi|kar|rmi)$/i.test(file)) continue
      if (known.has(file.toLowerCase())) continue
      index.entries.push({
        id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
        name: file.replace(/\.[a-z0-9]{2,5}$/i, ''),
        kind: 'midi',
        fileName: file,
        createdAt: Date.now()
      })
      known.add(file.toLowerCase())
      changed = true
    }
  } catch {
    /* unreadable folder: keep whatever we had */
  }
  if (changed) await writeIndex(index)
  return listLibrary()
}

export async function renameLibraryEntry(id: string, name: string): Promise<LibraryEntry | null> {
  const index = await readIndex()
  const entry = index.entries.find((item) => item.id === id)
  if (!entry) return null
  const nextName = sanitize(name)
  if (nextName === entry.name) return entry
  const dir = libraryDir()
  const from = join(dir, entry.fileName)
  const to = join(dir, await uniqueFileName(nextName))
  try {
    await rename(from, to)
  } catch {
    return null
  }
  entry.name = nextName
  entry.fileName = basename(to)
  await writeIndex(index)
  return entry
}

export function libraryPathOf(entry: LibraryEntry): string {
  return join(libraryDir(), entry.fileName)
}
