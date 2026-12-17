import type { GameProfile } from './profile'

const k = (code: string) => ({ kind: 'key' as const, code })

/**
 * Shipped default profiles. Every field is data: users can remap any key, and the
 * UI shows the confidence label so nobody is misled about an unverified layout.
 *
 * `confidence`:
 *   official  – documented by the game's own wiki / official material
 *   community – widely reproduced by players, may differ from your game version
 *   unverified – no reliable public source; must be calibrated by the user
 */
export const GENSHIN_PROFILE: GameProfile = {
  id: 'genshin',
  name: '原神',
  instrument: '风物之诗琴',
  platform: 'PC',
  profileVersion: 1,
  confidence: 'official',
  source: 'Genshin Impact Wiki: Windsong Lyre (C3–B5, no sharps)',
  range: { min: 48, max: 83 },
  chromatic: false,
  maxPolyphony: null,
  sustain: false,
  rows: [
    {
      id: 'low',
      label: '低音',
      binds: [
        { midi: 48, trigger: k('KeyZ') },
        { midi: 50, trigger: k('KeyX') },
        { midi: 52, trigger: k('KeyC') },
        { midi: 53, trigger: k('KeyV') },
        { midi: 55, trigger: k('KeyB') },
        { midi: 57, trigger: k('KeyN') },
        { midi: 59, trigger: k('KeyM') }
      ]
    },
    {
      id: 'mid',
      label: '中音',
      binds: [
        { midi: 60, trigger: k('KeyA') },
        { midi: 62, trigger: k('KeyS') },
        { midi: 64, trigger: k('KeyD') },
        { midi: 65, trigger: k('KeyF') },
        { midi: 67, trigger: k('KeyG') },
        { midi: 69, trigger: k('KeyH') },
        { midi: 71, trigger: k('KeyJ') }
      ]
    },
    {
      id: 'high',
      label: '高音',
      binds: [
        { midi: 72, trigger: k('KeyQ') },
        { midi: 74, trigger: k('KeyW') },
        { midi: 76, trigger: k('KeyE') },
        { midi: 77, trigger: k('KeyR') },
        { midi: 79, trigger: k('KeyT') },
        { midi: 81, trigger: k('KeyY') },
        { midi: 83, trigger: k('KeyU') }
      ]
    }
  ],
  shifts: [],
  notes: ['21 个自然音，没有半音键。', '可以同时按多个键（和弦），但音符不能按长（拨弦类）。']
}

export const SKY_PROFILE: GameProfile = {
  id: 'sky',
  name: '光遇',
  instrument: '15 键乐器',
  platform: 'PC',
  profileVersion: 1,
  confidence: 'official',
  source: 'Sky: Children of the Light Wiki (15 keys, C4–C6)',
  range: { min: 60, max: 84 },
  chromatic: false,
  maxPolyphony: null,
  sustain: false,
  rows: [
    {
      id: 'row1',
      label: '第 1 排',
      binds: [
        { midi: 60, trigger: k('KeyY') },
        { midi: 62, trigger: k('KeyU') },
        { midi: 64, trigger: k('KeyI') },
        { midi: 65, trigger: k('KeyO') },
        { midi: 67, trigger: k('KeyP') }
      ]
    },
    {
      id: 'row2',
      label: '第 2 排',
      binds: [
        { midi: 69, trigger: k('KeyH') },
        { midi: 71, trigger: k('KeyJ') },
        { midi: 72, trigger: k('KeyK') },
        { midi: 74, trigger: k('KeyL') },
        { midi: 76, trigger: k('Semicolon') }
      ]
    },
    {
      id: 'row3',
      label: '第 3 排',
      binds: [
        { midi: 77, trigger: k('KeyN') },
        { midi: 79, trigger: k('KeyM') },
        { midi: 81, trigger: k('Comma') },
        { midi: 83, trigger: k('Period') },
        { midi: 84, trigger: k('Slash') }
      ]
    }
  ],
  shifts: [],
  notes: ['15 个自然音，没有半音键。', 'PC 版可以在游戏内改键，改了之后用「校准」同步过来。']
}

export const DELTA_PROFILE: GameProfile = {
  id: 'deltaforce',
  name: '三角洲行动',
  instrument: '守夜人口琴',
  platform: 'PC',
  profileVersion: 1,
  confidence: 'unverified',
  source: '无可靠公开键位资料，仅按「8 音键 + 音区/半音切换」建模',
  range: { min: 48, max: 84 },
  chromatic: true,
  maxPolyphony: 1,
  sustain: false,
  rows: [
    {
      id: 'base',
      label: '音键',
      binds: [
        { midi: 60, trigger: k('KeyZ') },
        { midi: 62, trigger: k('KeyX') },
        { midi: 64, trigger: k('KeyC') },
        { midi: 65, trigger: k('KeyV') },
        { midi: 67, trigger: k('KeyB') },
        { midi: 69, trigger: k('KeyN') },
        { midi: 71, trigger: k('KeyM') },
        { midi: 72, trigger: k('Comma') }
      ]
    }
  ],
  shifts: [
    { id: 'octDown', label: '降八度', trigger: { kind: 'mouse', code: 'MouseLeft' }, offset: -12 },
    { id: 'octUp', label: '升八度', trigger: { kind: 'mouse', code: 'MouseRight' }, offset: 12 },
    { id: 'sharp', label: '升半音', trigger: { kind: 'mouse', code: 'MouseMiddle' }, offset: 1 }
  ],
  notes: [
    '守夜人口琴没有可靠公开的 PC 键位，默认值仅供参考 —— 请用「校准」按你的实际键位改。',
    '音区与半音靠修饰键（默认 左键降八度 / 右键升八度 / 中键升半音），音符上会标出要按住哪个键。',
    '同一时刻只能发一个音，和弦会被拆成琶音。'
  ]
}

export const FFXIV_PROFILE: GameProfile = {
  id: 'ffxiv',
  name: '最终幻想 14',
  instrument: '吟游诗人 · 乐器演奏',
  platform: 'PC',
  profileVersion: 1,
  confidence: 'community',
  source: 'NGA 诗人演奏攻略：中央八度 12 键 + Ctrl/Shift 换八度',
  range: { min: 48, max: 83 },
  chromatic: true,
  maxPolyphony: 1,
  sustain: false,
  rows: [
    {
      id: 'octave',
      label: '中央八度（半音齐全）',
      binds: [
        { midi: 60, trigger: k('KeyZ') },
        { midi: 61, trigger: k('KeyS') },
        { midi: 62, trigger: k('KeyX') },
        { midi: 63, trigger: k('KeyD') },
        { midi: 64, trigger: k('KeyC') },
        { midi: 65, trigger: k('KeyV') },
        { midi: 66, trigger: k('KeyG') },
        { midi: 67, trigger: k('KeyB') },
        { midi: 68, trigger: k('KeyH') },
        { midi: 69, trigger: k('KeyN') },
        { midi: 70, trigger: k('KeyJ') },
        { midi: 71, trigger: k('KeyM') }
      ]
    }
  ],
  shifts: [
    { id: 'octDown', label: '降八度', trigger: k('ControlLeft'), offset: -12 },
    { id: 'octUp', label: '升八度', trigger: k('ShiftLeft'), offset: 12 }
  ],
  notes: [
    '游戏原生只有 3 个八度、半音齐全，但同一时刻只能发一个音 —— 和弦会被拆成琶音。',
    '默认是「中央八度 12 键 + Ctrl 降八度 / Shift 升八度」，和游戏内的单八度配置一致；在游戏里改了键就在这里校准。'
  ]
}

export const GAME_PROFILES: GameProfile[] = [GENSHIN_PROFILE, SKY_PROFILE, DELTA_PROFILE, FFXIV_PROFILE]

export function getProfile(id: string): GameProfile {
  return GAME_PROFILES.find((profile) => profile.id === id) ?? GENSHIN_PROFILE
}