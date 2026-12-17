import { Midi } from '@tonejs/midi'

/**
 * 「整理」：把本该同时触发的音符对齐到同一个时刻。
 *
 * 人手弹的 MIDI（尤其是左右手分轨录的）里，一个和弦的各个音常常差几毫秒才落下。
 * 等待模式下这会变成致命的：谱面把一个和弦当成好几个「先后音符」，
 * 得一个音一个音按过去，练起来完全不是人弹琴的样子。
 *
 * 这里做的是纯粹的**时间聚类**：把落点彼此相差不超过 `toleranceSec` 的音符归成一组，
 * 整组对齐到组里最早的那个落点。不改音高、不改时长、不改力度，也不改音轨结构。
 */

/** 默认容差。人手左右手的误差通常在 10–40 ms，这里取 40 ms，仍远小于十六分音符。 */
export const TIDY_TOLERANCE_SEC = 0.04

export interface AlignPlan {
  /** 每个输入下标对齐后的时间；没有变化的项与原值相同。 */
  targets: number[]
  /** 真正被移动过的音符数量。 */
  moved: number
  /** 含两个及以上音符的分组数量（无论是否真的移动过）。 */
  groups: number
}

/**
 * 计算对齐结果，不修改输入。
 *
 * 分组规则是「从组内第一个音符起算，不超过 `toleranceSec`」——**不是**链式的
 * 「和上一个音符比较」。否则一串每两个相隔 39 ms 的音符会连锁合并成一坨，
 * 把一个快速乐句直接压成一个和弦。以组首为锚点可以让合并范围有界。
 *
 * @param times 每个音符的起始时间（秒），不需要事先排序。
 * @param toleranceSec 判定为「同时」的最大时间差；<= 0 表示不对齐。
 */
export function planAlignment(times: readonly number[], toleranceSec: number): AlignPlan {
  const targets = times.slice()
  const count = times.length
  if (!(toleranceSec > 0) || count < 2) return { targets, moved: 0, groups: 0 }

  const order: number[] = []
  for (let i = 0; i < count; i++) {
    if (Number.isFinite(times[i])) order.push(i)
  }
  order.sort((a, b) => times[a] - times[b] || a - b)

  let moved = 0
  let groups = 0
  const epsilon = 1e-9
  let start = 0

  const flush = (endExclusive: number): void => {
    if (endExclusive - start < 2) return
    groups++
    const anchor = times[order[start]]
    for (let k = start + 1; k < endExclusive; k++) {
      const index = order[k]
      if (times[index] === anchor) continue
      targets[index] = anchor
      moved++
    }
  }

  let anchor = times[order[0]]
  for (let k = 1; k < order.length; k++) {
    const t = times[order[k]]
    if (t - anchor <= toleranceSec + epsilon) continue
    flush(k)
    start = k
    anchor = t
  }
  flush(order.length)

  return { targets, moved, groups }
}

export interface TidyResult {
  /** 整理后的完整 MIDI 文件内容。没有需要改动的地方时就等于原始字节。 */
  data: Uint8Array
  moved: number
  groups: number
  total: number
}

/**
 * 读入一份 MIDI，按 `toleranceSec` 对齐所有音轨的音符起点，再原样写回。
 *
 * 刻意在**原始的 Midi 对象上**改音符、再 `toArray()`，而不是从头重建：
 * 这样速度变化、拍号、调号、音轨名、音色、控制器事件全都原封不动地保留下来
 * （`buildMidiFile()` 那种重建会把速度重置成 120，谱面网格就歪了）。
 */
export function tidyMidiBytes(bytes: Uint8Array, toleranceSec = TIDY_TOLERANCE_SEC): TidyResult {
  const midi = new Midi(bytes)
  const notes = midi.tracks.flatMap((track) => track.notes)

  const times = notes.map((note) => note.time)
  const plan = planAlignment(times, toleranceSec)
  if (plan.moved === 0) {
    return { data: bytes, moved: 0, groups: plan.groups, total: notes.length }
  }

  for (let i = 0; i < notes.length; i++) {
    const next = plan.targets[i]
    if (next !== times[i]) notes[i].time = next
  }

  return { data: midi.toArray(), moved: plan.moved, groups: plan.groups, total: notes.length }
}
