import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { GameProfileSettings, MidiFilePayload, OverlaySettings, SongData } from '../../../../shared/types'
import { DEFAULT_OVERLAY, gameProfileSettings } from '../../../../shared/settings'
import { GAME_PROFILES, getProfile } from '../../../../shared/game/profiles'
import {
  applyOverrides,
  countBinds,
  keyCodeLabel,
  resolvePlayable,
  triggerLabel,
  type GameProfile
} from '../../../../shared/game/profile'
import {
  adaptSong,
  optimizeFit,
  DEFAULT_ADAPT_OPTIONS,
  type AdaptOptions,
  type AdaptResult
} from '../../../../shared/game/adapt'
import { noteName } from '../../../../shared/keyboard'
import { parseMidi, type ParsedSong } from '../../core/song'
import { buildGameLayout, drawGameScene, type GameLayout } from '../../core/gameRender'
import { store, updateSettings, useStore } from '../../core/store'
import { Btn, Row, Section, Segmented, Slider, Toggle } from '../Controls'

const MODIFIER_CODES = new Set([
  'ShiftLeft',
  'ShiftRight',
  'ControlLeft',
  'ControlRight',
  'AltLeft',
  'AltRight',
  'MetaLeft',
  'MetaRight'
])

const CONFIDENCE_LABEL: Record<GameProfile['confidence'], string> = {
  official: '资料：官方/社区共识',
  community: '资料：社区常用配置',
  unverified: '资料：未经验证，建议校准'
}

interface Clock {
  time: number
  playing: boolean
  speed: number
}

export function GameModeScreen({ onExit }: { onExit: () => void }): ReactNode {
  const settings = useStore((state) => state.settings)
  const playerSong = useStore((state) => state.song)
  const [profileId, setProfileId] = useState<string | null>(settings.game.activeProfileId)

  if (!profileId) {
    return (
      <SelectionView
        onPick={(id) => {
          setProfileId(id)
          updateSettings((s) => ({ ...s, game: { ...s.game, activeProfileId: id } }))
        }}
        onExit={onExit}
      />
    )
  }
  return (
    <PlayView
      profileId={profileId}
      playerSong={playerSong}
      onBack={() => setProfileId(null)}
      onExit={onExit}
    />
  )
}

/* ---------------------------------------------------------------- selection */

function SelectionView({
  onPick,
  onExit
}: {
  onPick: (id: string) => void
  onExit: () => void
}): ReactNode {
  return (
    <div className="game-screen">
      <header className="game-header">
        <div className="game-header-main">
          <div>
            <h2>游戏模式</h2>
            <span className="meta">选一个游戏乐器，导入 MIDI，让它告诉你该按哪个键</span>
          </div>
        </div>
        <Btn onClick={onExit}>返回 MIDI 跟弹</Btn>
      </header>
      <div className="game-select">
        {GAME_PROFILES.map((profile) => (
          <button key={profile.id} type="button" className="game-card" onClick={() => onPick(profile.id)}>
            <div className="game-card-title">
              <strong>{profile.name}</strong>
              <span>{profile.instrument}</span>
            </div>
            <dl>
              <div>
                <dt>音域</dt>
                <dd>
                  {noteName(profile.range.min)} – {noteName(profile.range.max)}
                </dd>
              </div>
              <div>
                <dt>琴键</dt>
                <dd>{countBinds(profile)} 键</dd>
              </div>
              <div>
                <dt>半音</dt>
                <dd>{profile.chromatic ? '有' : '无'}</dd>
              </div>
              <div>
                <dt>复音</dt>
                <dd>{profile.maxPolyphony === null ? '可同时多音' : `单音（一次 ${profile.maxPolyphony} 个）`}</dd>
              </div>
            </dl>
            <p className={profile.confidence === 'unverified' ? 'game-card-note warn' : 'game-card-note'}>
              {CONFIDENCE_LABEL[profile.confidence]}
            </p>
          </button>
        ))}
      </div>
      <div className="game-footnote">
        游戏模式只做视觉提示：<b>不会替你按键</b>，也不读游戏内存。悬浮窗（Windows）可叠在游戏上。
      </div>
    </div>
  )
}

/* ---------------------------------------------------------------- play view */

function PlayView({
  profileId,
  playerSong,
  onBack,
  onExit
}: {
  profileId: string
  playerSong: SongData | null
  onBack: () => void
  onExit: () => void
}): ReactNode {
  const settings = useStore((state) => state.settings)
  const appInfo = useStore((state) => state.appInfo)
  const stored = gameProfileSettings(settings, profileId)
  const baseProfile = useMemo(() => getProfile(profileId), [profileId])
  const profile = useMemo(
    () => applyOverrides(baseProfile, stored.keyOverrides, stored.shiftOverrides),
    [baseProfile, stored.keyOverrides, stored.shiftOverrides]
  )

  const [song, setSong] = useState<ParsedSong | null>(null)
  const [options, setOptions] = useState<AdaptOptions>({
    ...DEFAULT_ADAPT_OPTIONS,
    transpose: stored.transpose,
    octaveFold: stored.octaveFold,
    unsupported: stored.unsupported
  })
  const [notice, setNotice] = useState<string | null>(null)
  const [capturing, setCapturing] = useState<{ kind: 'key'; midi: number } | { kind: 'shift'; index: number } | null>(
    null
  )
  const [transport, setTransport] = useState({ time: 0, playing: false, duration: 0, speed: 1 })
  const [overlayOpen, setOverlayOpen] = useState(false)
  const [overlayReason, setOverlayReason] = useState<string | null>(null)
  const overlaySettings = stored.overlay

  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const stageRef = useRef<HTMLDivElement | null>(null)
  const clock = useRef<Clock>({ time: 0, playing: false, speed: 1 })
  const layoutRef = useRef<GameLayout | null>(null)
  const planRef = useRef<AdaptResult | null>(null)
  const overlayRef = useRef<{ open: boolean; settings: OverlaySettings }>({
    open: false,
    settings: overlaySettings
  })
  const profileRef = useRef(profile)
  const lookaheadRef = useRef(4)

  const plan = useMemo(() => {
    if (!song) return null
    return adaptSong(song.song, profile, options)
  }, [song, profile, options])
  planRef.current = plan
  profileRef.current = profile
  overlayRef.current = { open: overlayOpen, settings: overlaySettings }

  const persistGame = useCallback(
    (patch: Partial<GameProfileSettings>) => {
      updateSettings((s) => {
        const current = gameProfileSettings(s, profileId)
        return {
          ...s,
          game: {
            ...s.game,
            profiles: { ...s.game.profiles, [profileId]: { ...current, ...patch } }
          }
        }
      })
    },
    [profileId]
  )

  const persistOverlay = useCallback(
    (patch: Partial<OverlaySettings>) => {
      persistGame({ overlay: { ...(gameProfileSettings(store.get().settings, profileId).overlay ?? DEFAULT_OVERLAY), ...patch } })
    },
    [persistGame, profileId]
  )

  const loadSong = useCallback(async () => {
    const payload = await window.api.openMidiFile().catch(() => null)
    applyPayload(payload)
  }, [])

  const applyPayload = useCallback((payload: MidiFilePayload | null) => {
    if (!payload) return
    try {
      const parsed = parseMidi(payload.data, payload.name)
      if (!parsed.song.notes.length) {
        setNotice('这个 MIDI 里没有音符')
        return
      }
      setSong(parsed)
      clock.current.time = 0
      clock.current.playing = false
      setNotice(`已载入「${payload.name}」：${parsed.song.notes.length} 个音符`)
    } catch (error) {
      setNotice(`MIDI 解析失败：${(error as Error).message}`)
    }
  }, [])

  /* ------------------------------------------------------------ keyboard */

  useEffect(() => {
    if (!capturing) return
    const onKeyDown = (event: KeyboardEvent) => {
      event.preventDefault()
      event.stopPropagation()
      if (event.code === 'Escape') {
        setCapturing(null)
        return
      }
      if (MODIFIER_CODES.has(event.code)) return
      if (capturing.kind === 'key') {
        const overrides = { ...gameProfileSettings(store.get().settings, profileId).keyOverrides }
        overrides[String(capturing.midi)] = event.code
        persistGame({ keyOverrides: overrides })
      } else {
        const overrides = { ...gameProfileSettings(store.get().settings, profileId).shiftOverrides }
        overrides[String(capturing.index)] = event.code
        persistGame({ shiftOverrides: overrides })
      }
      setCapturing(null)
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [capturing, persistGame, profileId])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (capturing) return
      const target = event.target as HTMLElement | null
      if (target && ['INPUT', 'SELECT', 'TEXTAREA'].includes(target.tagName)) return
      if (event.key === ' ') {
        event.preventDefault()
        clock.current.playing = !clock.current.playing
        return
      }
      if (event.key === 'Escape') {
        onBack()
        return
      }
      if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
        event.preventDefault()
        const delta = event.key === 'ArrowUp' ? 0.05 : -0.05
        clock.current.speed = Math.min(2, Math.max(0.25, clock.current.speed + delta))
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [capturing, onBack])

  /* ------------------------------------------------------------ overlay */

  useEffect(() => {
    const offEvent = window.api.onOverlayEvent((event) => {
      if (event.kind === 'closed') {
        setOverlayOpen(false)
        return
      }
      persistOverlay({ ...event.bounds })
    })
    const offCommand = window.api.onGameCommand((command) => {
      if (command === 'pause-toggle') {
        clock.current.playing = !clock.current.playing
      } else if (command === 'overlay-toggle') {
        void toggleOverlayRef.current()
      }
    })
    return () => {
      offEvent()
      offCommand()
    }
  }, [persistOverlay])

  const openOverlay = useCallback(async () => {
    const current = gameProfileSettings(store.get().settings, profileId).overlay ?? DEFAULT_OVERLAY
    const result = await window.api.overlayOpen({
      visible: true,
      opacity: current.opacity,
      alwaysOnTop: current.alwaysOnTop,
      clickThrough: current.clickThrough,
      showKeyPad: current.showKeyPad,
      bounds: { x: current.x, y: current.y, width: current.width, height: current.height }
    })
    if (!result.ok) {
      setOverlayReason(result.reason ?? '无法打开悬浮窗')
      setOverlayOpen(false)
      return
    }
    setOverlayReason(null)
    setOverlayOpen(true)
    persistOverlay({ visible: true })
  }, [persistOverlay, profileId])

  const closeOverlay = useCallback(async () => {
    await window.api.overlayClose()
    setOverlayOpen(false)
    persistOverlay({ visible: false })
  }, [persistOverlay])

  const toggleOverlayRef = useRef<() => Promise<void>>(async () => undefined)
  toggleOverlayRef.current = async () => {
    if (overlayRef.current.open) await closeOverlay()
    else await openOverlay()
  }

  const updateOverlay = useCallback(
    (patch: Partial<OverlaySettings>) => {
      const next = { ...(gameProfileSettings(store.get().settings, profileId).overlay ?? DEFAULT_OVERLAY), ...patch }
      persistOverlay(patch)
      void window.api.overlayUpdate({
        visible: next.visible,
        opacity: next.opacity,
        alwaysOnTop: next.alwaysOnTop,
        clickThrough: next.clickThrough,
        showKeyPad: next.showKeyPad,
        bounds: { x: next.x, y: next.y, width: next.width, height: next.height }
      })
    },
    [persistOverlay, profileId]
  )

  /* ------------------------------------------------------------ render loop */

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    let raf = 0
    let last = performance.now()
    let lastMirror = 0
    let lastPush = 0
    let dpr = 1

    const measure = (): void => {
      const cssWidth = Math.max(1, stageRef.current?.clientWidth ?? canvas.clientWidth)
      const cssHeight = Math.max(1, stageRef.current?.clientHeight ?? canvas.clientHeight)
      dpr = Math.min(2, Math.max(1, window.devicePixelRatio || 1))
      const width = Math.round(cssWidth * dpr)
      const height = Math.round(cssHeight * dpr)
      if (canvas.width !== width || canvas.height !== height) {
        canvas.width = width
        canvas.height = height
        layoutRef.current = null
      }
      canvas.style.width = `${cssWidth}px`
      canvas.style.height = `${cssHeight}px`
      if (!layoutRef.current) {
        layoutRef.current = buildGameLayout(profileRef.current, {
          width: cssWidth,
          height: cssHeight,
          padHeight: Math.round(Math.min(340, Math.max(150, cssHeight * 0.36))),
          topInset: 0
        })
      }
    }

    const frame = (now: number): void => {
      const dt = Math.min(0.06, (now - last) / 1000)
      last = now
      const state = clock.current
      const result = planRef.current
      const duration = result ? (songDurationRef.current ?? 0) : 0
      if (state.playing) {
        state.time += dt * state.speed
        if (state.time >= duration && duration > 0) {
          state.time = duration
          state.playing = false
        }
      }
      measure()
      const layout = layoutRef.current
      if (layout && result) {
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
        drawGameScene(ctx, layout, {
          time: state.time,
          duration,
          lookahead: lookaheadRef.current,
          notes: result.notes.map((note) => ({
            time: note.time,
            duration: note.duration,
            playable: note.playable,
            baseMidi: note.trigger?.baseMidi ?? note.midi,
            label: note.trigger?.label ?? '',
            shiftLabels: note.trigger?.shiftLabels ?? []
          })),
          transparent: false,
          showKeyPad: true,
          playing: state.playing
        })
      }

      if (now - lastPush > 60 && overlayRef.current.open && layout && result) {
        lastPush = now
        const settingsNow = overlayRef.current.settings
        const from = state.time - 0.6
        const to = state.time + lookaheadRef.current + 0.6
        window.api.overlayPush(
          {
            profile: profileRef.current,
            padHeight: Math.round(Math.min(240, Math.max(90, settingsNow.height * 0.45))),
            lookahead: lookaheadRef.current,
            showKeyPad: settingsNow.showKeyPad,
            clickThrough: settingsNow.clickThrough
          },
          {
            time: state.time,
            duration,
            playing: state.playing,
            notes: result.notes
              .filter((note) => note.time >= from && note.time <= to && note.playable)
              .map((note) => ({
                time: note.time,
                duration: note.duration,
                baseMidi: note.trigger?.baseMidi ?? note.midi,
                label: note.trigger?.label ?? '',
                shiftLabels: note.trigger?.shiftLabels ?? []
              }))
          }
        )
      }

      if (now - lastMirror > 100) {
        lastMirror = now
        setTransport({ time: state.time, playing: state.playing, duration, speed: state.speed })
      }
      raf = requestAnimationFrame(frame)
    }
    raf = requestAnimationFrame(frame)
    return () => cancelAnimationFrame(raf)
  }, [])

  const songDurationRef = useRef(0)
  songDurationRef.current = song?.song.duration ?? 0

  /* ------------------------------------------------------------ actions */

  const applyTranspose = (value: number): void => {
    setOptions((current) => ({ ...current, transpose: value }))
    persistGame({ transpose: value })
  }

  const runOptimize = (): void => {
    if (!song) return
    const before = plan?.stats
    const { best, candidates } = optimizeFit(song.song, profile, options)
    setOptions(best)
    persistGame({ transpose: best.transpose, octaveFold: best.octaveFold })
    const after = candidates[0]
    setNotice(
      before
        ? `自动适配：移调 ${best.transpose >= 0 ? '+' : ''}${best.transpose} 半音后，评分 ${before.score} → ${after.score}，` +
          `半音替换 ${before.approximatedNotes} → ${after.approximatedNotes}，跳过 ${before.droppedNotes} → ${after.droppedNotes}`
        : `自动适配：建议移调 ${best.transpose >= 0 ? '+' : ''}${best.transpose} 半音（评分 ${after.score}）`
    )
  }

  const seekTo = (ratio: number): void => {
    const duration = song?.song.duration ?? 0
    clock.current.time = Math.max(0, Math.min(duration, duration * ratio))
  }

  const usePlayerSong = (): void => {
    if (!playerSong) {
      setNotice('主页还没有载入曲目')
      return
    }
    setSong({ song: playerSong, tracks: [] })
    clock.current.time = 0
    clock.current.playing = false
    setNotice(`已使用主页的曲目「${playerSong.name}」`)
  }

  const resetCalibration = (): void => {
    persistGame({ keyOverrides: {}, shiftOverrides: {} })
    setNotice('已恢复默认键位')
  }

  const playable = resolvePlayable(profile)
  const shortcutStatus = appInfo?.shortcuts ?? []

  return (
    <div
      className="game-screen"
      onDragOver={(event) => event.preventDefault()}
      onDrop={(event) => {
        event.preventDefault()
        const file = event.dataTransfer?.files?.[0]
        if (!file) return
        void file.arrayBuffer().then((buffer) =>
          applyPayload({ name: file.name, path: '', data: new Uint8Array(buffer) })
        )
      }}
    >
      <header className="game-header">
        <div className="game-header-main">
          <Btn onClick={onBack}>← 换游戏</Btn>
          <div>
            <h2>
              {baseProfile.name} · {baseProfile.instrument}
            </h2>
            <span className="meta">
              音域 {noteName(baseProfile.range.min)}–{noteName(baseProfile.range.max)} ·{' '}
              {baseProfile.chromatic ? '半音齐全' : '无半音'} ·{' '}
              {baseProfile.maxPolyphony === null ? '可同时多音' : '单音乐器'} · {CONFIDENCE_LABEL[baseProfile.confidence]}
            </span>
          </div>
        </div>
        <div className="game-header-actions">
          <Btn variant="primary" onClick={loadSong}>
            导入 MIDI
          </Btn>
          <Btn onClick={usePlayerSong} disabled={!playerSong}>
            用主页曲目
          </Btn>
          <Btn onClick={onExit}>退出游戏模式</Btn>
        </div>
      </header>

      <div className="game-body">
        <div className="game-main">
          <div className="game-stage" ref={stageRef}>
            <canvas ref={canvasRef} className="game-canvas" />
            {!song ? (
              <div className="game-empty">
                <strong>还没有载入曲目</strong>
                <span>点右上角「导入 MIDI」，或者把 .mid 文件拖到这里</span>
              </div>
            ) : null}
          </div>
          <div className="game-transport">
            <Btn
              variant="primary"
              onClick={() => {
                clock.current.playing = !clock.current.playing
              }}
            >
              {transport.playing ? '暂停' : '播放'}
            </Btn>
            <Btn
              onClick={() => {
                clock.current.time = 0
                clock.current.playing = false
              }}
            >
              回到开头
            </Btn>
            <div className="speed-slider" title="播放速度（拖动调整，0.25×–2×）">
              <span className="meta">速度</span>
              <Slider
                min={0.25}
                max={2}
                step={0.05}
                value={transport.speed}
                format={(value) => `${value.toFixed(2)}×`}
                onChange={(value) => {
                  clock.current.speed = value
                  setTransport((current) => ({ ...current, speed: value }))
                }}
              />
            </div>
            <div className="game-progress">
              <input
                type="range"
                min={0}
                max={1}
                step={0.001}
                value={transport.duration ? Math.min(1, transport.time / transport.duration) : 0}
                onChange={(event) => seekTo(Number(event.target.value))}
              />
              <span className="clock">
                {formatTime(transport.time)} / {formatTime(transport.duration)}
              </span>
            </div>
          </div>
        </div>

        <aside className="game-panel">
          {plan ? (
            <Section title="适配结果">
              <div className="game-score">
                <span className="score-value">{plan.stats.score}</span>
                <div className="score-breakdown">
                  {plan.stats.scoreParts.map((part) => (
                    <div key={part.label}>
                      <span>
                        {part.label}（权重 {Math.round(part.weight * 100)}%）
                      </span>
                      <b>{Math.round(part.value * 100)}%</b>
                    </div>
                  ))}
                </div>
              </div>
              <div className="stat-grid">
                <div>
                  <span>可演奏音符</span>
                  <b>
                    {plan.stats.playableNotes} / {plan.stats.totalNotes}
                  </b>
                </div>
                <div>
                  <span>按时长覆盖</span>
                  <b>{Math.round(plan.stats.coverageByDuration * 100)}%</b>
                </div>
                <div>
                  <span>半音损失</span>
                  <b>{plan.stats.approximatedNotes}</b>
                </div>
                <div>
                  <span>超出音域</span>
                  <b>{plan.stats.outOfRangeNotes}</b>
                </div>
                <div>
                  <span>八度折叠</span>
                  <b>{plan.stats.foldedNotes}</b>
                </div>
                <div>
                  <span>跳过</span>
                  <b>{plan.stats.droppedNotes}</b>
                </div>
                <div>
                  <span>琶音拆分</span>
                  <b>{plan.stats.polyphonyConflicts}</b>
                </div>
                <div>
                  <span>实际音域</span>
                  <b>
                    {plan.stats.semitoneSpan
                      ? `${noteName(plan.stats.semitoneSpan.min)}–${noteName(plan.stats.semitoneSpan.max)}`
                      : '—'}
                  </b>
                </div>
              </div>
              {plan.stats.warnings.length ? (
                <ul className="game-warnings">
                  {plan.stats.warnings.map((warning) => (
                    <li key={warning}>{warning}</li>
                  ))}
                </ul>
              ) : (
                <div className="note-box">这首曲子这个乐器能原样弹完。</div>
              )}
              <div className="note-box">
                评分 = 可演奏率 50% + 音高准确度 25% + 和弦完整度 25%。
              </div>
            </Section>
          ) : (
            <Section title="适配结果">
              <div className="meta">载入 MIDI 后这里会显示覆盖率、半音损失和评分。</div>
            </Section>
          )}

          <Section title="适配设置">
            <Row stacked label="整体移调">
              <Slider
                min={-12}
                max={12}
                value={options.transpose}
                format={(value) => `${value > 0 ? '+' : ''}${value} 半音`}
                onChange={applyTranspose}
              />
            </Row>
            <Row label="自动寻找最佳移调">
              <Btn onClick={runOptimize} disabled={!song}>
                自动适配
              </Btn>
            </Row>
            <Row label="超出音域时八度折叠">
              <Toggle
                checked={options.octaveFold}
                onChange={(value) => {
                  setOptions((current) => ({ ...current, octaveFold: value }))
                  persistGame({ octaveFold: value })
                }}
              />
            </Row>
            <Row label="弹不出来的半音">
              <Segmented
                value={options.unsupported}
                options={[
                  { value: 'nearest', label: '就近替代' },
                  { value: 'skip', label: '跳过' }
                ]}
                onChange={(value) => {
                  setOptions((current) => ({ ...current, unsupported: value }))
                  persistGame({ unsupported: value })
                }}
              />
            </Row>
            <div className="note-box">
              乐器{' '}
              {baseProfile.maxPolyphony === null
                ? '可同时多音，和弦原样保留。'
                : '单音乐器，和弦会拆成琶音（间隔 90ms）。'}
            </div>
          </Section>

          <Section title="键位表（可校准）">
            <div className="note-box">
              点一格 → 按游戏里对应的键（Esc 取消）。
              {baseProfile.confidence === 'unverified' ? ' 默认键位未验证，请校准。' : ''}
            </div>
            {profile.rows.map((row) => (
              <div className="keytable-row" key={row.id}>
                <span className="keytable-label">{row.label}</span>
                <div className="keytable-keys">
                  {row.binds.map((bind) => {
                    const active = capturing?.kind === 'key' && capturing.midi === bind.midi
                    return (
                      <button
                        key={bind.midi}
                        type="button"
                        className={active ? 'binding-chip active' : 'binding-chip'}
                        onClick={() => setCapturing({ kind: 'key', midi: bind.midi })}
                      >
                        <span className="key">{active ? '按键…' : triggerLabel(bind.trigger)}</span>
                        <span className="note">{noteName(bind.midi)}</span>
                      </button>
                    )
                  })}
                </div>
              </div>
            ))}
            {profile.shifts.length ? (
              <div className="keytable-row">
                <span className="keytable-label">修饰键</span>
                <div className="keytable-keys">
                  {profile.shifts.map((shift, index) => {
                    const active = capturing?.kind === 'shift' && capturing.index === index
                    return (
                      <button
                        key={shift.id}
                        type="button"
                        className={active ? 'binding-chip active' : 'binding-chip'}
                        onClick={() => setCapturing({ kind: 'shift', index })}
                      >
                        <span className="key">{active ? '按键…' : keyCodeLabel(shift.trigger.code)}</span>
                        <span className="note">
                          {shift.label} {shift.offset > 0 ? '+' : ''}
                          {shift.offset}
                        </span>
                      </button>
                    )
                  })}
                </div>
              </div>
            ) : null}
            <Row label="恢复默认键位">
              <Btn onClick={resetCalibration}>恢复默认</Btn>
            </Row>
            <div className="meta">
              当前可演奏 {playable.size} 个音高。
            </div>
          </Section>

          <Section title="悬浮窗（Windows）">
            {overlayReason ? <div className="note-box warn">{overlayReason}</div> : null}
            <Row label="悬浮窗">
              <Btn variant={overlayOpen ? 'toggled' : 'primary'} onClick={() => void toggleOverlayRef.current()}>
                {overlayOpen ? '关闭悬浮窗' : '打开悬浮窗'}
              </Btn>
            </Row>
            <Row stacked label="透明度">
              <Slider
                min={0.2}
                max={1}
                step={0.05}
                value={overlaySettings.opacity}
                format={(value) => `${Math.round(value * 100)}%`}
                onChange={(value) => updateOverlay({ opacity: value })}
              />
            </Row>
            <Row label="始终置顶">
              <Toggle checked={overlaySettings.alwaysOnTop} onChange={(value) => updateOverlay({ alwaysOnTop: value })} />
            </Row>
            <Row label="鼠标穿透" hint="打开后鼠标点到的是游戏，不是悬浮窗；要拖动就先关掉。">
              <Toggle checked={overlaySettings.clickThrough} onChange={(value) => updateOverlay({ clickThrough: value })} />
            </Row>
            <Row label="显示键位板">
              <Toggle checked={overlaySettings.showKeyPad} onChange={(value) => updateOverlay({ showKeyPad: value })} />
            </Row>
            <Row label="尺寸">
              <Slider
                min={320}
                max={1600}
                step={20}
                value={overlaySettings.width}
                format={(value) => `${value} × ${Math.round((value * overlaySettings.height) / overlaySettings.width)}`}
                onChange={(value) =>
                  updateOverlay({ width: value, height: Math.round((value * overlaySettings.height) / overlaySettings.width) })
                }
              />
            </Row>
            <div className="note-box">
              游戏用<b>无边框窗口</b>，独占全屏会盖住悬浮窗。快捷键：
              {shortcutStatus.length
                ? shortcutStatus.map((item) => ` ${item.accelerator}${item.ok ? '' : '(占用)'}`).join(' · ')
                : ' 未注册'}
            </div>
          </Section>
        </aside>
      </div>

      {notice ? <div className="notice">{notice}</div> : null}
    </div>
  )
}

function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) seconds = 0
  const total = Math.floor(seconds)
  const minutes = Math.floor(total / 60)
  return `${minutes}:${(seconds - minutes * 60).toFixed(1).padStart(4, '0')}`
}