import { describe, expect, it } from 'vitest'
import { DEFAULT_SETTINGS, normalizeSettings } from '../src/shared/settings'
import type { Settings } from '../src/shared/types'

/** Mimics what main's loadState() does with the JSON file on disk. */
function load(rawSettings: unknown): Settings {
  return normalizeSettings({ ...DEFAULT_SETTINGS, ...(rawSettings as Settings) })
}

describe('session persistence', () => {
  it('restores the last opened file from a partial state file', () => {
    const settings = load({
      session: { lastFile: { path: 'C:\\Users\\me\\songs\\city.mid', name: 'city.mid', kind: 'midi' } }
    })
    expect(settings.session.lastFile).toEqual({
      path: 'C:\\Users\\me\\songs\\city.mid',
      name: 'city.mid',
      kind: 'midi'
    })
  })

  it('keeps every other setting at its default when only the session was stored', () => {
    const settings = load({ session: { lastFile: { path: 'a.mid', name: 'a.mid', kind: 'midi' } } })
    expect(settings.keyboard.presetId).toBe(DEFAULT_SETTINGS.keyboard.presetId)
    expect(settings.practice.waitMode).toBe(DEFAULT_SETTINGS.practice.waitMode)
    expect(settings.audio.enabled).toBe(false)
    expect(settings.game.overlayShortcuts.toggle).toBe('Control+Alt+O')
    expect(settings.input.keyMap.length).toBeGreaterThan(0)
  })

  it('does not lose user settings that were saved alongside the session', () => {
    const settings = load({
      session: { lastFile: { path: 'a.mid', name: 'a.mid', kind: 'midi' } },
      keyboard: { whiteWidthPx: 77, keybedHeightPx: 222 },
      practice: { waitMode: true, speed: 0.75 },
      omr: { engine: 'oemer', pythonPath: 'C:\\py\\python.exe' },
      game: { profiles: { genshin: { keyOverrides: { '48': 'KeyT' } } } }
    })
    expect(settings.keyboard.whiteWidthPx).toBe(77)
    expect(settings.keyboard.keybedHeightPx).toBe(222)
    expect(settings.keyboard.firstMidi).toBe(DEFAULT_SETTINGS.keyboard.firstMidi)
    expect(settings.practice.waitMode).toBe(true)
    expect(settings.practice.speed).toBe(0.75)
    expect(settings.omr.engine).toBe('oemer')
    expect(settings.omr.pythonPath).toBe('C:\\py\\python.exe')
    expect(settings.session.lastFile?.name).toBe('a.mid')
    expect(settings.game.profiles.genshin.keyOverrides['48']).toBe('KeyT')
  })

  it('drops a malformed last file instead of failing to start', () => {
    expect(load({ session: { lastFile: { path: '', name: 'x', kind: 'midi' } } }).session.lastFile).toBeNull()
    expect(load({ session: { lastFile: { path: 'a', name: 'b', kind: 'weird' } } }).session.lastFile).toBeNull()
    expect(load({ session: { lastFile: 'nope' } }).session.lastFile).toBeNull()
    expect(load({ session: null }).session.lastFile).toBeNull()
  })

  it('remembers the chosen library folder and keeps it across saves', () => {
    const chosen = load({ library: { dir: 'D:\\Music\\FallKeys' }, session: { lastSongId: 'abc' } })
    expect(chosen.library.dir).toBe('D:\\Music\\FallKeys')
    expect(chosen.session.lastSongId).toBe('abc')
    // a settings save that does not mention the library must not reset it
    const roundTrip = normalizeSettings({ ...chosen })
    expect(roundTrip.library.dir).toBe('D:\\Music\\FallKeys')
  })
})