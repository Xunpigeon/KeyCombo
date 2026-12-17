import { app } from 'electron'
import { existsSync, mkdirSync } from 'node:fs'
import { copyFile, readdir, readFile, rm, stat } from 'node:fs/promises'
import { basename, join } from 'node:path'
import type { SoundfontEntry } from '../shared/api'

/**
 * 音源（SoundFont）管理。
 *
 * 只做一件事：把用户自己下载的 `.sf2` 文件收进应用数据目录，让渲染进程按需读取。
 * 刻意不内置任何音源、也不做应用内下载——音源体积大、许可证各异，
 * 让用户自己决定装什么，我们只负责放好和读出来。
 *
 * 目录：<userData>/soundfonts/
 */

const EXTENSION = '.sf2'

export function soundfontsDir(): string {
  const dir = join(app.getPath('userData'), 'soundfonts')
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true })
  return dir
}

function isSoundfont(file: string): boolean {
  return file.toLowerCase().endsWith(EXTENSION)
}

function entryId(fileName: string): string {
  return basename(fileName, EXTENSION)
}

export async function listSoundfonts(): Promise<SoundfontEntry[]> {
  const dir = soundfontsDir()
  try {
    const files = (await readdir(dir)).filter(isSoundfont).sort((a, b) => a.localeCompare(b, 'zh'))
    const entries: SoundfontEntry[] = []
    for (const file of files) {
      const path = join(dir, file)
      let sizeBytes = 0
      let missing = false
      try {
        sizeBytes = (await stat(path)).size
      } catch {
        missing = true
      }
      entries.push({ id: entryId(file), name: entryId(file), fileName: file, sizeBytes, missing })
    }
    return entries
  } catch {
    return []
  }
}

/** 把外部 `.sf2` 拷进音源目录；重名时覆盖同名音源而不是堆副本。 */
export async function importSoundfont(sourcePath: string): Promise<SoundfontEntry | null> {
  try {
    if (!isSoundfont(sourcePath)) return null
    const info = await stat(sourcePath)
    if (!info.isFile() || info.size === 0) return null

    const fileName = basename(sourcePath)
    const target = join(soundfontsDir(), fileName)
    if (target !== sourcePath) await copyFile(sourcePath, target)
    return { id: entryId(fileName), name: entryId(fileName), fileName, sizeBytes: info.size }
  } catch {
    return null
  }
}

export async function removeSoundfont(id: string): Promise<void> {
  try {
    await rm(join(soundfontsDir(), `${id}${EXTENSION}`), { force: true })
  } catch {
    /* already gone */
  }
}

/**
 * 读出一个音源的全部字节，交给渲染进程解析。
 *
 * 音源可以到几十上百 MB，所以这里刻意只在渲染进程明确要求时才读，
 * 而且不做缓存——缓存一份就等于在内存里多留一份。
 */
export async function readSoundfont(id: string): Promise<Uint8Array | null> {
  try {
    const buffer = await readFile(join(soundfontsDir(), `${id}${EXTENSION}`))
    return new Uint8Array(buffer)
  } catch {
    return null
  }
}

export function soundfontPathOf(id: string): string {
  return join(soundfontsDir(), `${id}${EXTENSION}`)
}
