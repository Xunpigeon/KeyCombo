import type { ReactNode } from 'react'
import { noteName } from '../../../shared/keyboard'
import { useStore } from '../core/store'
import { Btn, Segmented, Select, Slider } from './Controls'
import type { AppActions } from './actions'

function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) seconds = 0
  const total = Math.floor(seconds)
  const minutes = Math.floor(total / 60)
  const rest = seconds - minutes * 60
  return `${minutes}:${rest.toFixed(1).padStart(4, '0')}`
}

export function Toolbar({
  actions,
  height,
  hidden,
  panelOpen
}: {
  actions: AppActions
  height: number
  hidden: boolean
  panelOpen: boolean
}): ReactNode {
  const song = useStore((state) => state.song)
  const settings = useStore((state) => state.settings)
  const playback = useStore((state) => state.playback)
  const input = useStore((state) => state.input)
  const immersive = useStore((state) => state.ui.immersive)
  const ruler = useStore((state) => state.ui.ruler)
  const mapping = useStore((state) => state.ui.mapping)

  const loop = settings.practice
  const hasLoop = loop.loopEnd > loop.loopStart

  return (
    <div
      className={hidden ? 'toolbar hidden' : 'toolbar'}
      style={{ minHeight: height, right: panelOpen ? 392 : 0 }}
      onPointerDown={(event) => event.stopPropagation()}
    >
      <Btn onClick={actions.openFile} variant="primary" title="打开 MIDI 文件（Ctrl+O）">
        打开 MIDI
      </Btn>
      <Btn onClick={actions.openSheetImport} title="上传五线谱图片，识别成 MIDI（需要本机装识谱引擎）">
        识谱
      </Btn>
      <Btn onClick={actions.openLibrary} title="曲库：导入过的 MIDI 和识谱出来的曲子">
        曲库
      </Btn>
      <Btn onClick={actions.loadDemo} title="载入内置示例曲目">
        示例曲目
      </Btn>

      <div className="file-chip" title={song?.name ?? '尚未载入曲目'}>
        <span className="name">{song ? song.name : '尚未载入曲目'}</span>
      </div>
      {song ? (
        <span className="meta">
          {song.notes.length} 音符 · {noteName(song.minMidi)}–{noteName(song.maxMidi)} · {Math.round(song.bpm)} BPM
        </span>
      ) : null}

      <div className="divider" />

      <Btn onClick={actions.restart} title="回到开头（R）">
        开头
      </Btn>
      <Btn onClick={actions.togglePlay} variant={playback.playing ? 'toggled' : 'primary'} title="播放 / 暂停（空格）">
        {playback.playing ? '暂停' : '播放'}
      </Btn>
      <Btn onClick={actions.skipGate} title="等待模式下跳过当前卡住的音符（Tab）">
        跳过当前
      </Btn>

      <div className="progress">
        <input
          type="range"
          min={0}
          max={Math.max(0.1, playback.duration)}
          step={0.01}
          value={Math.min(playback.time, playback.duration)}
          onChange={(event) => actions.seek(Number(event.target.value))}
        />
        <span className="clock">
          <b>{formatTime(playback.time)}</b> / {formatTime(playback.duration)}
        </span>
      </div>

      <div className="divider" />

      <div className="speed-slider" title="播放速度（拖动调整，0.25×–2×）">
        <span className="meta">速度</span>
        <Slider
          min={0.25}
          max={2}
          step={0.05}
          value={settings.practice.speed}
          format={(value) => `${value.toFixed(2)}×`}
          onChange={(value) => actions.patch('practice', { speed: value })}
        />
      </div>

      <Btn
        onClick={() => actions.patch('practice', { waitMode: !loop.waitMode })}
        variant={loop.waitMode ? 'warn' : undefined}
        title="等待模式：音符落到判定线后必须按下对应的琴键才继续（W）。关掉后辅助演奏会以自由模式运行"
      >
        {loop.waitMode ? '等待模式：开' : '等待模式：关'}
      </Btn>

      <Btn
        onClick={actions.toggleAssist}
        variant={settings.assist.enabled ? 'warn' : undefined}
        title="智能辅助演奏：你只管按琴键和掌握节奏，音高由软件按谱面决定（谱面该弹哪个音就发哪个音）。等待模式开=按齐才继续，关=自由模式"
      >
        {settings.assist.enabled ? '辅助演奏：开' : '辅助演奏：关'}
      </Btn>

      <Btn
        onClick={() => actions.patch('rhythm', { enabled: !settings.rhythm.enabled })}
        variant={settings.rhythm.enabled ? 'warn' : undefined}
        title="音游模式：Good / Great / Excellent 判定、连击、满分 100,000 的 Phigros 式计分与评级（仅在等待模式关闭时生效）"
      >
        {settings.rhythm.enabled ? '音游：开' : '音游：关'}
      </Btn>

      <Segmented
        value={loop.handFilter}
        options={[
          { value: 'L', label: '左手' },
          { value: 'both', label: '双手' },
          { value: 'R', label: '右手' }
        ]}
        onChange={(value) => actions.patch('practice', { handFilter: value })}
      />

      <Btn onClick={() => actions.setLoopPoint('A')} title="把当前位置设为循环起点 A">
        A
      </Btn>
      <Btn onClick={() => actions.setLoopPoint('B')} title="把当前位置设为循环终点 B">
        B
      </Btn>
      <Btn
        onClick={() => actions.patch('practice', { loopEnabled: !loop.loopEnabled })}
        variant={loop.loopEnabled ? 'toggled' : undefined}
        disabled={!hasLoop}
        title="开启 / 关闭 A-B 循环"
      >
        循环
      </Btn>
      {hasLoop ? (
        <span className="meta">
          {formatTime(loop.loopStart)}–{formatTime(loop.loopEnd)}
        </span>
      ) : null}
      {hasLoop || loop.loopEnabled ? (
        <Btn onClick={actions.clearLoop} title="清除循环区间">
          清除
        </Btn>
      ) : null}

      <div className="divider" />

      <span className="meta">键宽</span>
      <Btn variant="icon" onClick={() => actions.nudgeKeyWidth(-2)} title="琴键变窄">
        −
      </Btn>
      <span className="clock">{Math.round(settings.keyboard.whiteWidthPx)}px</span>
      <Btn variant="icon" onClick={() => actions.nudgeKeyWidth(2)} title="琴键变宽">
        +
      </Btn>
      <span className="meta">键高</span>
      <Btn variant="icon" onClick={() => actions.nudgeKeybedHeight(-12)} title="琴键变矮">
        −
      </Btn>
      <span className="clock">{Math.round(settings.keyboard.keybedHeightPx)}px</span>
      <Btn variant="icon" onClick={() => actions.nudgeKeybedHeight(12)} title="琴键变高">
        +
      </Btn>

      <div className="spacer" />

      <Btn
        onClick={actions.openGameMode}
        title="游戏模式：把 MIDI 适配成某款游戏乐器的键位，支持悬浮窗"
      >
        游戏模式
      </Btn>
      <Btn
        onClick={actions.toggleMapping}
        variant={mapping ? 'toggled' : undefined}
        title="键盘映射：点一下，然后点屏幕上的琴键、再按电脑键盘上的键"
      >
        键盘映射
      </Btn>
      <Btn onClick={actions.toggleRuler} variant={ruler ? 'toggled' : undefined} title="屏幕标尺：用直尺量屏幕来校准琴键尺寸">
        标尺
      </Btn>
      <Btn onClick={actions.toggleFullscreen} title="全屏（F11）">
        全屏
      </Btn>
      <Btn onClick={actions.toggleImmersive} variant={immersive ? 'toggled' : undefined} title="沉浸模式：隐藏所有界面（I）">
        沉浸
      </Btn>
      <Btn onClick={actions.toggleSettings} title="设置面板（Ctrl+,）">
        设置
      </Btn>
      <span className={input.devices.length ? 'badge live' : 'badge warn'} title={input.status}>
        {input.devices.length ? `MIDI ✓ ${input.devices.length}` : 'MIDI ✗'}
      </span>
    </div>
  )
}
