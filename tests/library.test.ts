import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeAll, describe, expect, it, vi } from 'vitest'

// A fake user-data folder, so the real library code can run outside Electron.
const appData = mkdtempSync(join(tmpdir(), 'fallkeys-appdata-'))
process.env.FALLKEYS_TEST_APPDATA = appData
vi.mock('electron', () => ({
  app: {
    getPath: (key?: string) =>
      key === 'music'
        ? join(process.env.FALLKEYS_TEST_APPDATA ?? '', 'Music')
        : (process.env.FALLKEYS_TEST_APPDATA ?? '')
  }
}))

const library = await import('../src/main/library')
const { buildMidiFile } = await import('../src/renderer/src/core/song')

function midiBytes(): Uint8Array {
  return buildMidiFile('test', [
    { index: 0, midi: 60, time: 0, duration: 0.5, track: 0, hand: 'R', velocity: 0.8 },
    { index: 1, midi: 64, time: 0.5, duration: 0.5, track: 0, hand: 'R', velocity: 0.8 }
  ])
}

describe('song library', () => {
  beforeAll(() => {
    library.setLibraryDir('')
  })

  it('adds a song, lists it and reads it back', async () => {
    const entry = await library.addToLibrary({ name: '第一首', kind: 'midi', data: midiBytes() })
    expect(entry?.name).toBe('第一首')
    expect(existsSync(join(library.libraryDir(), entry!.fileName))).toBe(true)

    const list = await library.listLibrary()
    expect(list.some((item) => item.id === entry!.id)).toBe(true)

    const found = await library.readLibrarySong(entry!.id)
    expect(found?.data.length).toBeGreaterThan(20)
    expect(library.libraryPathOf(found!.entry)).toContain('第一首.mid')
  })

  it('keeps the index inside the library folder so it can be copied wholesale', async () => {
    await library.addToLibrary({ name: '第二首', kind: 'score', data: midiBytes() })
    expect(existsSync(join(library.libraryDir(), 'library.json'))).toBe(true)
  })

  it('does not create duplicate copies of the same source file', async () => {
    const first = await library.addToLibrary({
      name: '同一首',
      kind: 'midi',
      data: midiBytes(),
      sourcePath: 'C:/music/same.mid'
    })
    const again = await library.addToLibrary({
      name: '同一首',
      kind: 'midi',
      data: midiBytes(),
      sourcePath: 'C:/music/same.mid'
    })
    expect(again!.id).toBe(first!.id)
    const list = await library.listLibrary()
    expect(list.filter((item) => item.name === '同一首')).toHaveLength(1)
  })

  it('switches folders and imports the .mid files already in the new one', async () => {
    const custom = mkdtempSync(join(tmpdir(), 'fallkeys-custom-'))
    writeFileSync(join(custom, 'Bach Minuet.mid'), midiBytes())
    mkdirSync(join(custom, 'subfolder'), { recursive: true })
    writeFileSync(join(custom, 'notes.txt'), 'ignore me')

    library.setLibraryDir(custom)
    const entries = await library.scanLibraryFolder()

    expect(library.libraryDir()).toBe(custom)
    expect(entries).toHaveLength(1)
    expect(entries[0].name).toBe('Bach Minuet')
    expect(existsSync(join(custom, 'library.json'))).toBe(true)
    // scanning twice must not duplicate the entry
    expect(await library.scanLibraryFolder()).toHaveLength(1)
  })

  it('marks an entry whose file disappeared instead of dropping it', async () => {
    const custom = mkdtempSync(join(tmpdir(), 'fallkeys-lost-'))
    library.setLibraryDir(custom)
    const entry = await library.addToLibrary({ name: '会丢的', kind: 'midi', data: midiBytes() })
    writeFileSync(join(custom, entry!.fileName), '') // keep the file but empty it
    const list = await library.listLibrary()
    expect(list[0].missing).toBe(false)

    const { rmSync } = await import('node:fs')
    rmSync(join(custom, entry!.fileName))
    const after = await library.listLibrary()
    expect(after[0].missing).toBe(true)
    expect(await library.readLibrarySong(entry!.id)).toBeNull()
  })

  it('renames and removes entries', async () => {
    const custom = mkdtempSync(join(tmpdir(), 'fallkeys-rename-'))
    library.setLibraryDir(custom)
    const entry = await library.addToLibrary({ name: '旧名字', kind: 'midi', data: midiBytes() })

    const renamed = await library.renameLibraryEntry(entry!.id, '新名字')
    expect(renamed?.fileName).toBe('新名字.mid')
    expect(existsSync(join(custom, '新名字.mid'))).toBe(true)
    expect(existsSync(join(custom, '旧名字.mid'))).toBe(false)

    await library.removeFromLibrary(entry!.id)
    expect(await library.listLibrary()).toHaveLength(0)
    expect(existsSync(join(custom, '新名字.mid'))).toBe(false)
  })

  it('writes the same bytes it was given', async () => {
    const custom = mkdtempSync(join(tmpdir(), 'fallkeys-bytes-'))
    library.setLibraryDir(custom)
    const data = midiBytes()
    const entry = await library.addToLibrary({ name: '字节校验', kind: 'score', data, noteCount: 2 })
    const onDisk = readFileSync(join(custom, entry!.fileName))
    expect(Buffer.compare(onDisk, Buffer.from(data))).toBe(0)
    expect(entry!.noteCount).toBe(2)
  })

  it('overwrites a song in place (used by 整理) and refreshes its numbers', async () => {
    const custom = mkdtempSync(join(tmpdir(), 'fallkeys-write-'))
    library.setLibraryDir(custom)
    const entry = await library.addToLibrary({ name: '整理我', kind: 'midi', data: midiBytes(), noteCount: 2 })
    const replacement = midiBytes()
    replacement[replacement.length - 1] = (replacement[replacement.length - 1] + 1) & 0xff

    const saved = await library.writeLibrarySong(entry!.id, replacement, { noteCount: 7, durationSec: 12.5 })

    expect(saved?.noteCount).toBe(7)
    expect(saved?.durationSec).toBe(12.5)
    const onDisk = readFileSync(join(custom, entry!.fileName))
    expect(Buffer.compare(onDisk, Buffer.from(replacement))).toBe(0)
    // the temporary file used for the atomic rename must not linger
    const leftovers = (await import('node:fs')).readdirSync(custom).filter((name) => name.endsWith('.tmp'))
    expect(leftovers).toHaveLength(0)
    expect(await library.writeLibrarySong('missing-id', replacement)).toBeNull()
  })

  it('records the best rhythm score, and only replaces it with a higher score (or a better rank at the same score)', async () => {
    const custom = mkdtempSync(join(tmpdir(), 'fallkeys-score-'))
    library.setLibraryDir(custom)
    const entry = await library.addToLibrary({ name: '音游分数', kind: 'midi', data: midiBytes(), noteCount: 2 })

    expect((await library.recordLibraryScore(entry!.id, 80_000, 'B'))!.bestScore).toBe(80_000)
    expect((await library.recordLibraryScore(entry!.id, 70_000, 'C'))!.bestScore).toBe(80_000)
    expect((await library.recordLibraryScore(entry!.id, 80_000, 'FC'))!.bestRank).toBe('FC')
    expect((await library.recordLibraryScore(entry!.id, 90_000, 'A'))!.bestScore).toBe(90_000)
    expect((await library.recordLibraryScore('missing', 90_000, 'A'))).toBeNull()

    const list = await library.listLibrary()
    expect(list.find((item) => item.id === entry!.id)?.bestScore).toBe(90_000)
    expect(list.find((item) => item.id === entry!.id)?.bestRank).toBe('A')
  })

  it('defaults to a Findable folder under Music when nothing is configured', async () => {
    library.setLibraryDir('')
    expect(library.libraryDir()).toBe(join(appData, 'Music', 'FallKeys'))
  })

  it('moves an older library out of the app-data folder', async () => {
    const { rmSync } = await import('node:fs')
    // start from a clean default folder: earlier tests already wrote one there
    rmSync(join(appData, 'Music', 'FallKeys'), { recursive: true, force: true })
    const legacy = join(appData, 'songs')
    mkdirSync(legacy, { recursive: true })
    writeFileSync(join(legacy, 'old.mid'), midiBytes())
    writeFileSync(
      join(legacy, 'library.json'),
      JSON.stringify({
        version: 1,
        entries: [{ id: 'old', name: '旧曲库', kind: 'score', fileName: 'old.mid', createdAt: 1 }]
      })
    )
    library.setLibraryDir('')
    await library.migrateLegacyLibrary()
    const list = await library.listLibrary()
    expect(list.some((entry) => entry.name === '旧曲库' && entry.kind === 'score')).toBe(true)
    expect(existsSync(join(library.libraryDir(), 'old.mid'))).toBe(true)
  })
})