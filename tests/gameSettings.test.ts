import { describe, expect, it } from 'vitest'
import { DEFAULT_SETTINGS, gameProfileSettings, normalizeSettings } from '../src/shared/settings'
import type { Settings } from '../src/shared/types'

function withGame(game: unknown): Settings {
  return { ...DEFAULT_SETTINGS, game } as Settings
}

describe('game settings', () => {
  it('fills in defaults for a settings file that has no game section', () => {
    const settings = normalizeSettings({ ...DEFAULT_SETTINGS, game: undefined } as unknown as Settings)
    expect(settings.game.schemaVersion).toBe(1)
    expect(settings.game.profiles).toEqual({})
    expect(settings.game.overlayShortcuts).toEqual({ toggle: 'Control+Alt+O', pause: 'Control+Alt+P' })
  })

  it('returns shared defaults for a profile the user never opened', () => {
    const settings = normalizeSettings(DEFAULT_SETTINGS)
    const profile = gameProfileSettings(settings, 'genshin')
    expect(profile.transpose).toBe(0)
    expect(profile.octaveFold).toBe(true)
    expect(profile.unsupported).toBe('nearest')
    expect(profile.overlay.opacity).toBe(0.85)
  })

  it('clamps everything the UI can push out of range', () => {
    const settings = normalizeSettings(
      withGame({
        profiles: {
          genshin: {
            transpose: 99,
            octaveFold: false,
            unsupported: 'weird',
            keyOverrides: { 48: 'KeyT', bad: 5, '': 'KeyY' },
            shiftOverrides: { 0: 'KeyK' },
            overlay: {
              width: 10,
              height: 99999,
              opacity: 0.01,
              alwaysOnTop: false,
              clickThrough: true,
              visible: true,
              showKeyPad: false,
              x: 1.7,
              y: 'nope'
            }
          }
        }
      })
    )
    const profile = settings.game.profiles.genshin
    expect(profile.transpose).toBe(24)
    expect(profile.octaveFold).toBe(false)
    expect(profile.unsupported).toBe('nearest')
    expect(profile.keyOverrides).toEqual({ '48': 'KeyT' })
    expect(profile.shiftOverrides).toEqual({ '0': 'KeyK' })
    expect(profile.overlay.width).toBe(160)
    expect(profile.overlay.height).toBe(3000)
    expect(profile.overlay.opacity).toBe(0.2)
    expect(profile.overlay.alwaysOnTop).toBe(false)
    expect(profile.overlay.clickThrough).toBe(true)
    expect(profile.overlay.showKeyPad).toBe(false)
    expect(profile.overlay.x).toBe(2)
    expect(profile.overlay.y).toBeUndefined()
  })

  it('keeps each game separate so switching never mixes overrides', () => {
    const settings = normalizeSettings(
      withGame({
        profiles: {
          genshin: { keyOverrides: { '48': 'KeyT' } },
          sky: { keyOverrides: { '60': 'KeyG' } }
        }
      })
    )
    expect(gameProfileSettings(settings, 'genshin').keyOverrides).toEqual({ '48': 'KeyT' })
    expect(gameProfileSettings(settings, 'sky').keyOverrides).toEqual({ '60': 'KeyG' })
    expect(gameProfileSettings(settings, 'ffxiv').keyOverrides).toEqual({})
  })

  it('survives a corrupt profiles field', () => {
    const settings = normalizeSettings(withGame({ profiles: 'nope' }))
    expect(settings.game.profiles).toEqual({})
    const settings2 = normalizeSettings(withGame({ profiles: { genshin: null, sky: 42 } }))
    expect(settings2.game.profiles).toEqual({})
  })

  it('keeps the user palette overrides when a profile ships an update', () => {
    // profileVersion lives in code; user settings only store their edits, so bumping
    // the shipped profile cannot wipe them.
    const settings = normalizeSettings(withGame({ profiles: { genshin: { keyOverrides: { '48': 'KeyT' } } } }))
    const stored = gameProfileSettings(settings, 'genshin')
    expect(stored.keyOverrides['48']).toBe('KeyT')
    expect(stored.transpose).toBe(0)
  })
})