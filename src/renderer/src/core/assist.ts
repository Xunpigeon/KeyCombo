import { isBlackKey } from '../../../shared/keyboard'

/**
 * 智能辅助演奏模式的核心规则（纯逻辑，不依赖 Electron / 音频 / 时钟）。
 *
 * 理念：**用户负责节奏，软件负责音高。** 它解决的只有一个问题——**按键准度**。
 *
 * 你不需要精准按到谱面上那个键：按下一个「够得着」它的键就行。
 *
 *   按下 K 的可触发范围 = K 自己 + 前后各一个白键 + 夹在中间的黑键
 *
 * 例如谱面目标是 C#4、用户按下 D4：范围是 C4, C#4, D4, D#4, E4，目标 C#4 落在范围内，
 * 于是发出的是 **C#4**（谱面音高），而不是用户按下的 D4。
 *
 * **和弦规则没有任何特殊之处**：和弦里有几个音，就得把那几个键都按下去才能继续。
 * 每个按键各自覆盖自己那一片区域，互不相干。双手跨八度的和弦（例如 C3 + C5）就按两个键，
 * C3 那个键够到 C3、C5 那个键够到 C5，凑齐即可——不需要任何键同时够到两者。
 *
 * 输出音高永远是谱面音高，绝不使用输入音高，所以 `AssistSession` 把两者分得很开：
 *
 *   - 输入事件（实体琴键）只用来「选择」目标，从不直接发声
 *   - 输出音符（谱面音高）才交给音频模块，并按音高维护引用计数
 */

/**
 * 按下 `midi` 能触发的音高范围，闭区间。
 *
 * 规则是「前后各一个**白键**，以及夹在中间的黑键」。注意这不能用固定的半音数来表达：
 * 白键间距有 2（C→D）也有 2 和 1（E→F、B→C 相邻只差 1 个半音），所以固定 ±4 会在
 * F 附近越过前面的白键、又够不到后面的白键。这里直接沿白键序列数两个白键。
 *
 * 例：按下 D4 → C4..E4，覆盖 C4, C#4, D4, D#4, E4。
 */
export function assistWindow(midi: number): { lo: number; hi: number } {
  // One white key on each side: step outward until we have crossed one white key, and stop
  // right there — the black keys passed on the way are already inside the interval.
  let lo = midi
  while (lo > 0) {
    lo--
    if (!isBlackKey(lo)) break
  }
  let hi = midi
  while (hi < 127) {
    hi++
    if (!isBlackKey(hi)) break
  }
  return { lo, hi }
}

/** `target` 是否落在按下 `midi` 的可触发范围内。 */
export function assistCovers(midi: number, target: number): boolean {
  const { lo, hi } = assistWindow(midi)
  return target >= lo && target <= hi
}

/**
 * 当按下 `midi` 时应该发出的音高。
 *
 * @param midi    用户实际按下的键
 * @param targets 当前需要演奏的音高（通常来自 `Engine.gateNotes`）
 * @returns 命中的音高列表：没有任何目标落在范围内时为空；多个目标同时在范围内时，
 *          只返回**离按下的键最近**的那一个。
 */
export function assistTargets(midi: number, targets: readonly number[]): number[] {
  const unique = [...new Set(targets)]
  let best: number | null = null
  let bestDistance = Number.POSITIVE_INFINITY

  for (const target of unique) {
    if (!assistCovers(midi, target)) continue
    const distance = Math.abs(target - midi)
    // Ties go to the lower pitch so the choice is deterministic rather than order-dependent.
    const better =
      best === null || distance < bestDistance || (distance === bestDistance && target < best)
    if (better) {
      best = target
      bestDistance = distance
    }
  }
  return best === null ? [] : [best]
}

export interface AssistPressResult {
  /** 这次按下真正发出的音高（可能为空：按得太远）。 */
  sounded: number[]
  /**
   * 这次按下之后，当前和弦里**已被覆盖**的目标音高（含之前按键已经覆盖的）。
   * 调用方用它与整组目标比较，决定是否让等待模式往下走。
   */
  covered: number[]
}

/**
 * 决定一次按下要做什么。
 *
 * 发声：只发范围内离按下的键最近的那个目标音（用户按一个键，就听见一个音）。
 * 覆盖：把这次能覆盖到的目标音并入 `alreadyCovered`，返回累计结果。
 *
 * 为什么不是「这一个键必须覆盖整个和弦」：双手和弦常常跨八度（例如 C3 + C5），
 * 48 的可触发范围是 47..50、60 的是 59..62，**没有任何一个键能同时覆盖两者**。
 * 所以推进必须靠「多个按键累计覆盖」来判定，否则那种和弦永远过不去。
 */
export function assistPress(
  midi: number,
  targets: readonly number[],
  alreadyCovered: readonly number[] = []
): AssistPressResult {
  const unique = [...new Set(targets)].filter((value) => Number.isFinite(value))
  if (unique.length === 0) return { sounded: [], covered: [...alreadyCovered] }

  const sounded = assistTargets(midi, unique)
  const covered = new Set(alreadyCovered)
  for (const target of unique) {
    if (assistCovers(midi, target)) covered.add(target)
  }
  return { sounded, covered: [...covered] }
}

/** 当前和弦是否已经被按齐（用于决定等待模式能否往下走）。 */
export function assistChordComplete(targets: readonly number[], covered: readonly number[]): boolean {
  const unique = [...new Set(targets)]
  if (unique.length === 0) return true
  const have = new Set(covered)
  return unique.every((target) => have.has(target))
}

/**
 * 输入事件 ↔ 输出音符的对应关系。
 *
 * 一个按下的键可能同时发出多个音高（同一时刻的多轨），而两个不同的输入键也可能发出同一个
 * 音高；音频层是按音高释放的，所以必须按音高记引用数，否则先松手的那一下会把还在响的音掐断。
 */
export class AssistSession {
  /** 输入音高（实体按键）-> 这次按下发出的输出音高 */
  private outputs = new Map<number, number[]>()
  /** 输出音高 -> 还有几个输入键在维持它 */
  private refs = new Map<number, number>()
  /** 当前这一组和弦里，已经被某个按键覆盖到的目标音高。 */
  private covered = new Set<number>()

  /** 这个输入键当前是否按着（同一个键重复按下不重复发声）。 */
  isDown(midi: number): boolean {
    return this.outputs.has(midi)
  }

  /** 当前和弦已被覆盖到的目标音高。 */
  get coveredTargets(): number[] {
    return [...this.covered]
  }

  /**
   * 记录一次按下。
   * @returns 需要开始发声的音高；重复按下同一个键时为空（必须先松开）。
   */
  press(
    midi: number,
    targets: readonly number[]
  ): { start: number[]; advanced: boolean } {
    if (this.outputs.has(midi)) return { start: [], advanced: false }
    const result = assistPress(midi, targets, [...this.covered])

    for (const target of result.covered) this.covered.add(target)
    const advanced = assistChordComplete(targets, result.covered)

    if (result.sounded.length === 0) return { start: [], advanced }
    this.outputs.set(midi, result.sounded)
    const start: number[] = []
    for (const pitch of result.sounded) {
      const count = this.refs.get(pitch) ?? 0
      this.refs.set(pitch, count + 1)
      if (count === 0) start.push(pitch)
    }
    return { start, advanced }
  }

  /** 换到新的一组和弦时清掉覆盖记录（否则上一组的进度会带过来）。 */
  newChord(): void {
    this.covered.clear()
  }

  /**
   * 记录一次松开。
   * @returns 需要释放的音高（只有最后一个引用也松开了才会返回）。
   */
  release(midi: number): number[] {
    const pitches = this.outputs.get(midi)
    if (!pitches) return []
    this.outputs.delete(midi)

    const stop: number[] = []
    for (const pitch of pitches) {
      const count = (this.refs.get(pitch) ?? 1) - 1
      if (count <= 0) {
        this.refs.delete(pitch)
        stop.push(pitch)
      } else {
        this.refs.set(pitch, count)
      }
    }
    return stop
  }

  /** 当前仍在发声的音高。 */
  get sounding(): number[] {
    return [...this.refs.keys()]
  }

  /** 当前按着的输入键。 */
  get heldInputs(): number[] {
    return [...this.outputs.keys()]
  }

  /**
   * 清空全部状态，返回需要释放的音高。
   * 切换模式、换曲、暂停时调用，避免留下发不出去的哑音。
   */
  reset(): number[] {
    const stop = [...this.refs.keys()]
    this.outputs.clear()
    this.refs.clear()
    this.covered.clear()
    return stop
  }
}
