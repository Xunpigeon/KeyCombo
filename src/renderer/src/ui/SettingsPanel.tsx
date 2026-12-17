import type { ReactNode } from 'react'
import { useEffect, useState } from 'react'
import { KEYBOARD_PRESETS, noteName, spanWidthMm, whiteKeyCount } from '../../../shared/keyboard'
import { keyLabel, midiForKey } from '../../../shared/keymap'
import { TIMBRES } from '../core/audio'
import { store, useStore } from '../core/store'
import type { SoundfontEntry } from '../../../shared/api'
import { Btn, NumberField, Row, Section, Segmented, Select, Slider, Toggle } from './Controls'
import type { AppActions } from './actions'

type SettingsTab =
  | 'keys'
  | 'view'
  | 'practice'
  | 'input'
  | 'assist'
  | 'lights'
  | 'sound'
  | 'soundfont'
  | 'about'

function formatSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '—'
  if (bytes < 1048576) return `${Math.round(bytes / 1024)} KB`
  return `${(bytes / 1048576).toFixed(1)} MB`
}

const TABS: Array<{ id: SettingsTab; label: string }> = [  { id: 'keys', label: '琴键' },
  { id: 'view', label: '显示' },
  { id: 'practice', label: '练习' },
  { id: 'input', label: '输入' },
  { id: 'assist', label: '辅助演奏' },
  { id: 'lights', label: '琴键灯光' },
  { id: 'sound', label: '声音' },
  { id: 'soundfont', label: '音源' },
  { id: 'about', label: '关于' }
]

export function SettingsPanel({ actions }: { actions: AppActions }): ReactNode {
  const [tab, setTab] = useState<SettingsTab>('keys')
  const settings = useStore((state) => state.settings)
  const song = useStore((state) => state.song)
  const trackInfos = useStore((state) => state.trackInfos)
  const tracks = useStore((state) => state.tracks)
  const input = useStore((state) => state.input)
  const display = useStore((state) => state.display)
  const appInfo = useStore((state) => state.appInfo)
  const ruler = useStore((state) => state.ui.ruler)
  const learningMidi = useStore((state) => state.ui.learningMidi)
  const mapping = useStore((state) => state.ui.mapping)
  const captureShortcut = useStore((state) => state.ui.captureShortcut)

  const kb = settings.keyboard
  const physical = settings.physical
  const view = settings.view
  const practice = settings.practice
  const inputSettings = settings.input
  const audio = settings.audio
  const lights = settings.lights
  const assist = settings.assist
  const rhythm = settings.rhythm
  const soundfont = useStore((state) => state.soundfont)
  const [fonts, setFonts] = useState<SoundfontEntry[]>([])
  const [fontBusy, setFontBusy] = useState(false)

  const refreshFonts = async (): Promise<void> => {
    const list = await window.api.soundfontList().catch(() => [])
    setFonts(list)
  }

  useEffect(() => {
    void refreshFonts()
  }, [tab])

  const importFont = async (): Promise<void> => {
    setFontBusy(true)
    try {
      const path = await window.api.soundfontPick()
      if (path) {
        const entry = await window.api.soundfontImport(path)
        await refreshFonts()
        if (entry) actions.patch('audio', { soundfontId: entry.id })
        else actions.notify('这个文件不是有效的 .sf2 音源')
      }
    } finally {
      setFontBusy(false)
    }
  }

  const lastMidi = kb.firstMidi + kb.keyCount - 1
  const shortcutConflicts = [inputSettings.shortcuts.octaveDown, inputSettings.shortcuts.octaveUp]
    .map((code) => ({ code, midi: midiForKey(inputSettings.keyMap, code) }))
    .filter((item): item is { code: string; midi: number } => item.midi !== null)

  const whites = whiteKeyCount(kb.firstMidi, kb.keyCount)
  const spanMm = whites * physical.whiteKeyMm
  const totalPx = whites * kb.whiteWidthPx
  const pxPerMm = display
    ? Math.hypot(display.width, display.height) / (physical.monitorDiagonalIn * 25.4)
    : 0
  const suggestedWhitePx = pxPerMm > 0 ? pxPerMm * physical.whiteKeyMm : kb.whiteWidthPx
  const outOfRangeCount = song
    ? song.notes.filter((note) => note.midi < kb.firstMidi || note.midi > kb.firstMidi + kb.keyCount - 1).length
    : 0

  return (
    <div className="panel">
      <div className="panel-header">
        <h2>设置</h2>
        <Btn variant="icon" onClick={actions.toggleSettings} title="关闭（Esc）">
          ✕
        </Btn>
      </div>
      <div className="panel-tabs">
        {TABS.map((item) => (
          <button
            key={item.id}
            type="button"
            className={item.id === tab ? 'panel-tab active' : 'panel-tab'}
            onClick={() => setTab(item.id)}
          >
            {item.label}
          </button>
        ))}
      </div>
      <div className="panel-body">
        {tab === 'keys' ? (
          <>
        <Section title="琴键与音域">
          <Row label="键盘型号">
            <Select
              value={kb.presetId}
              width={230}
              options={KEYBOARD_PRESETS.map((preset) => ({ value: preset.id, label: preset.label }))}
              onChange={(value) => actions.setKeyboardPreset(value)}
            />
          </Row>
          <Row
            stacked
            label="最低音"
            hint="键位型号不确定时，用这里的两个滑块把屏幕上的琴键数量调成和真琴一致。"
          >
            <Slider
              min={21}
              max={108}
              value={kb.firstMidi}
              format={(value) => noteName(value)}
              onChange={(value) => actions.patch('keyboard', { firstMidi: value, presetId: 'custom' })}
            />
          </Row>
          <Row stacked label="键数（白键 + 黑键）">
            <Slider
              min={12}
              max={Math.min(88, 128 - kb.firstMidi)}
              value={kb.keyCount}
              format={(value) => `${value} 键 · ${whiteKeyCount(kb.firstMidi, value)} 白键`}
              onChange={(value) => actions.patch('keyboard', { keyCount: value, presetId: 'custom' })}
            />
          </Row>
          <Row label="屏幕上的琴键总宽">
            <span className="meta">
              {Math.round(totalPx)} px ≈ {Math.round(spanMm)} mm
            </span>
          </Row>
          <Row label="琴键宽度">
            <Segmented
              value={kb.fitToWindow ? 'fit' : 'manual'}
              options={[
                { value: 'fit', label: '跟随窗口' },
                { value: 'manual', label: '手动' }
              ]}
              onChange={(value) =>
                value === 'fit' ? actions.fitKeyboardToWindow() : actions.setKeyWidth(Math.round(kb.whiteWidthPx))
              }
            />
          </Row>
          {kb.fitToWindow ? (
            <div className="note-box">
              {whites} 个白键自动铺满窗口。想和真琴一样大，用下面的「对齐」。
            </div>
          ) : (
            <>
              <Row stacked label="白键宽度">
                <Slider
                  min={8}
                  max={260}
                  value={Math.round(kb.whiteWidthPx)}
                  format={(value) => `${value} px`}
                  onChange={actions.setKeyWidth}
                />
              </Row>
              <Row label="恢复跟随窗口">
                <Btn onClick={actions.fitKeyboardToWindow}>铺满窗口宽度</Btn>
              </Row>
            </>
          )}
          <Row stacked label="琴键高度（屏幕下方键盘条）">
            <Slider
              min={30}
              max={600}
              value={Math.round(kb.keybedHeightPx)}
              format={(value) => `${value} px`}
              onChange={(value) => actions.patch('keyboard', { keybedHeightPx: value })}
            />
          </Row>
          <Row stacked label="黑键宽度比例">
            <Slider
              min={0.4}
              max={0.8}
              step={0.01}
              value={kb.blackRatio}
              format={(value) => `${Math.round(value * 100)}%`}
              onChange={(value) => actions.patch('keyboard', { blackRatio: value })}
            />
          </Row>
          <Row label="键名显示">
            <Segmented
              value={kb.keyLabels}
              options={[
                { value: 'none', label: '无' },
                { value: 'c', label: '仅 C' },
                { value: 'all', label: '全部' }
              ]}
              onChange={(value) => actions.patch('keyboard', { keyLabels: value })}
            />
          </Row>
          {song ? (
            <div className={outOfRangeCount ? 'note-box warn' : 'note-box'}>
              本曲音域 {noteName(song.minMidi)} – {noteName(song.maxMidi)}；
              {outOfRangeCount
                ? `有 ${outOfRangeCount} 个音符超出当前琴键范围，可以在下面的「音域外音符」里选择折叠或忽略。`
                : '全部音符都在当前琴键范围内。'}
            </div>
          ) : null}
        </Section>

        <Section title="和真实琴键对齐">
          <div className="note-box">
            用直尺量一下钢琴白键的总宽度填到下面，屏幕琴键就和真琴一样大。
          </div>
          <Row label="显示器对角线">
            <NumberField
              value={physical.monitorDiagonalIn}
              min={5}
              max={120}
              step={0.1}
              suffix="英寸"
              onChange={(value) => actions.patch('physical', { monitorDiagonalIn: value })}
            />
          </Row>
          <Row label="白键物理宽度">
            <NumberField
              value={physical.whiteKeyMm}
              min={8}
              max={40}
              step={0.1}
              suffix="mm"
              onChange={(value) => actions.patch('physical', { whiteKeyMm: value })}
            />
          </Row>
          <Row label="按显示器推算并应用">
            <Btn variant="primary" onClick={actions.applyMonitorCalibration}>
              应用
            </Btn>
          </Row>
          <div className="note-box">
            当前屏幕 {display ? `${display.width}×${display.height} @${display.scaleFactor}x` : '未知'} ·
            推算 {pxPerMm.toFixed(3)} px/mm · 应用后白键 {Math.round(suggestedWhitePx)} px
          </div>
          <Row stacked label="整体水平偏移" hint="让屏幕上的某个 C 键正对着真琴的同一个 C 键。">
            <Slider
              min={-3000}
              max={3000}
              value={Math.round(kb.originOffsetPx)}
              format={(value) => `${value} px`}
              onChange={(value) => actions.patch('keyboard', { originOffsetPx: value })}
            />
          </Row>
          <Row label="微调偏移">
            <Btn onClick={() => actions.nudgeOffset(-10)}>−10px</Btn>
            <Btn onClick={() => actions.nudgeOffset(10)}>+10px</Btn>
          </Row>
          <Row label="屏幕标尺 + 对齐参考线">
            <Toggle checked={ruler} onChange={() => actions.toggleRuler()} />
          </Row>
          <div className="note-box">
            用真尺子贴着屏幕核对：10cm 刻度应该一样长。
          </div>
        </Section>

          </>
        ) : null}

        {tab === 'view' ? (
          <>
        <Section title="下落视图">
          <Row stacked label="可视时间窗" hint="屏幕最上方能看到多少秒之后的音符。窗口越高，这个值越有用。">
            <Slider
              min={1}
              max={12}
              step={0.1}
              value={view.lookaheadSec}
              format={(value) => `${value.toFixed(1)} 秒`}
              onChange={(value) => actions.patch('view', { lookaheadSec: value })}
            />
          </Row>
          <Row stacked label="最短音符高度">
            <Slider
              min={4}
              max={60}
              value={Math.round(view.minNoteHeightPx)}
              format={(value) => `${value} px`}
              onChange={(value) => actions.patch('view', { minNoteHeightPx: value })}
            />
          </Row>
          <Row stacked label="判定线偏移" hint="正数把判定线往琴键里推一点，负数往上提。">
            <Slider
              min={-300}
              max={300}
              value={Math.round(view.judgmentOffsetPx)}
              format={(value) => `${value} px`}
              onChange={(value) => actions.patch('view', { judgmentOffsetPx: value })}
            />
          </Row>
          <Row label="颜色依据">
            <Segmented
              value={view.colorBy}
              options={[
                { value: 'hand', label: '左右手' },
                { value: 'track', label: '音轨' },
                { value: 'pitch', label: '音高' }
              ]}
              onChange={(value) => actions.patch('view', { colorBy: value })}
            />
          </Row>
          <Row label="音符上显示音名">
            <Toggle checked={view.showNoteNames} onChange={(value) => actions.patch('view', { showNoteNames: value })} />
          </Row>
          <Row
            label="音符上显示电脑键盘按键"
            hint="自动 = 打开「用电脑键盘弹」时显示，接 MIDI 键盘时隐藏。"
          >
            <Segmented
              value={view.keyHints}
              options={[
                { value: 'auto', label: '自动' },
                { value: 'on', label: '始终' },
                { value: 'off', label: '关闭' }
              ]}
              onChange={(value) => actions.patch('view', { keyHints: value })}
            />
          </Row>
          <Row label="显示节拍线">
            <Toggle checked={view.showBeatLines} onChange={(value) => actions.patch('view', { showBeatLines: value })} />
          </Row>
          <Row label="已经过去的音符变暗">
            <Toggle checked={view.dimPastNotes} onChange={(value) => actions.patch('view', { dimPastNotes: value })} />
          </Row>
          <Row label="音域外音符">
            <Select
              value={view.outOfRange}
              width={150}
              options={[
                { value: 'ghost', label: '幽灵显示' },
                { value: 'fold', label: '八度折叠' },
                { value: 'hide', label: '直接隐藏' }
              ]}
              onChange={(value) => actions.patch('view', { outOfRange: value })}
            />
          </Row>
        </Section>

          </>
        ) : null}

        {tab === 'practice' ? (
          <>
        <Section title="等待模式与练习">
          <Row label="等待模式" hint="音符落到判定线后停住，按下对应的琴键才继续。">
            <Toggle
              checked={practice.waitMode}
              onChange={(value) => actions.patch('practice', { waitMode: value })}
            />
          </Row>
          <Row
            label="音游模式"
            hint="仅在等待模式关闭时生效：Good / Great / Excellent 判定、连击、满分 100,000 的 Phigros 式计分与曲终评级。"
          >
            <Toggle
              checked={rhythm.enabled}
              onChange={(value) => actions.patch('rhythm', { enabled: value })}
            />
          </Row>
          {rhythm.enabled && practice.waitMode ? (
            <div className="note-box warn">
              等待模式下不计分：请关掉等待模式，音游模式才会开始判定与记分。
            </div>
          ) : null}
          {rhythm.enabled && !practice.waitMode ? (
            <div className="note-box">
              判定窗：Excellent ±80ms、Great ±120ms、Good ±160ms。连击在按早、漏按、多按或按错时断掉。
              满分 100,000 = 音符 90,000（Excellent 100%、Great 80%、Good 65%）+ 连击 10,000。
            </div>
          ) : null}
          <div className="note-box">
            弹不出来就按 <span className="kbd">Tab</span> 跳过这一组。
          </div>
          <Row stacked label="提前判定窗口" hint="音符到达判定线前后这段时间内按下的键都算命中。">
            <Slider
              min={0}
              max={1.5}
              step={0.05}
              value={practice.earlyWindowSec}
              format={(value) => `${value.toFixed(2)} 秒`}
              onChange={(value) => actions.patch('practice', { earlyWindowSec: value })}
            />
          </Row>
          <Row label="和弦要求">
            <Segmented
              value={practice.chordMode}
              options={[
                { value: 'all', label: '全部按下' },
                { value: 'any', label: '任一即可' }
              ]}
              onChange={(value) => actions.patch('practice', { chordMode: value })}
            />
          </Row>
          <Row
            label="一直按住也算命中"
            hint="默认关闭：每个音符都必须重新按一次，按住不会把叠在一起的音符带走。打开后恢复“持续按住也算”的旧行为（适合颤音，但会掩盖漏掉的重复触键）。"
          >
            <Toggle
              checked={practice.holdAdvances}
              onChange={(value) => actions.patch('practice', { holdAdvances: value })}
            />
          </Row>
          <Row stacked label="预备拍">
            <Slider
              min={0}
              max={8}
              step={1}
              value={practice.countInSec}
              format={(value) => (value ? `${value} 秒` : '关闭')}
              onChange={(value) => actions.patch('practice', { countInSec: value })}
            />
          </Row>
          <Row stacked label="播放速度" hint="慢练用 0.5–0.75 倍速，等待模式下尤其好用。">
            <Slider
              min={0.25}
              max={2}
              step={0.05}
              value={practice.speed}
              format={(value) => `${value.toFixed(2)}×`}
              onChange={(value) => actions.patch('practice', { speed: value })}
            />
          </Row>
          <Row label="A-B 循环">
            <Toggle
              checked={practice.loopEnabled}
              onChange={(value) => actions.patch('practice', { loopEnabled: value })}
            />
          </Row>
        </Section>

          </>
        ) : null}

        {tab === 'input' ? (
          <>
        <Section title="输入设备">
          <div className={input.devices.length ? 'note-box' : 'note-box warn'}>{input.status}</div>
          <Row label="监听设备">
            <Select
              value={input.selectedId ?? 'all'}
              width={200}
              options={[
                { value: 'all', label: '所有 MIDI 输入' },
                ...input.devices.map((device) => ({ value: device.id, label: device.name }))
              ]}
              onChange={(value) => actions.selectMidiDevice(value === 'all' ? null : value)}
            />
          </Row>
          <Row label="重新扫描设备">
            <Btn onClick={actions.refreshMidi}>重新扫描</Btn>
          </Row>
          <Row label="用电脑键盘弹" hint="打开后，绑定的键就是琴键；没绑定的键仍然是快捷键。">
            <Toggle
              checked={inputSettings.computerKeyboard}
              onChange={(value) => actions.patch('input', { computerKeyboard: value })}
            />
          </Row>
          <Row label="显示 MIDI 事件日志">
            <Toggle checked={settings.showMidiLog} onChange={(value) => actions.patchTop({ showMidiLog: value })} />
          </Row>
          {settings.showMidiLog ? (
            <div className="midi-log">{input.log.length ? input.log.join('\n') : '（还没有收到 MIDI 事件）'}</div>
          ) : null}
          {input.lastEvent ? <div className="meta">最近：{input.lastEvent}</div> : null}
        </Section>

        <Section title="电脑键盘键位映射">
          <div className="note-box">
            点琴键选中 → 按电脑上的键即绑定（当前音域 {noteName(kb.firstMidi)}–{noteName(lastMidi)}）。
          </div>
          <Row label="键盘映射">
            <Btn variant={mapping ? 'toggled' : 'primary'} onClick={actions.toggleMapping}>
              {mapping ? '结束映射' : '开始映射'}
            </Btn>
          </Row>
          <div className="bindings">
            {inputSettings.keyMap.map((binding) => (
              <span className="binding-row" key={binding.code}>
                <button
                  type="button"
                  className={learningMidi === binding.midi ? 'binding-chip active' : 'binding-chip'}
                  title="点击后按一个新的键即可改绑"
                  onClick={() => actions.selectMappingKey(binding.midi)}
                >
                  <span className="key">{keyLabel(binding.code)}</span>
                  <span className="note">{noteName(binding.midi)}</span>
                </button>
                <button
                  type="button"
                  className="binding-remove"
                  title="解除这个绑定"
                  onClick={() => actions.unbindMidi(binding.midi)}
                >
                  ×
                </button>
              </span>
            ))}
            {inputSettings.keyMap.length ? null : (
              <span className="meta">（还没有绑定任何键，点上面的「开始映射」）</span>
            )}
          </div>
          <Row label="整体移调一个八度">
            <Btn onClick={() => actions.shiftKeyMapOctave(-1)}>降八度</Btn>
            <Btn onClick={() => actions.shiftKeyMapOctave(1)}>升八度</Btn>
          </Row>
          <Row label="恢复默认 / 清空">
            <Btn onClick={actions.resetKeyMap}>恢复默认</Btn>
            <Btn onClick={actions.clearKeyMap}>清空</Btn>
          </Row>
          <div className="note-box">
            记录物理键位，换输入法/布局不错位；一键一音，冲突时旧的让位。
          </div>
        </Section>

        <Section title="快捷键（可自定义）">
          <div className="note-box">
            默认 <b>Ctrl</b> 降八度、<b>Shift</b> 升八度。点按钮再按键即可改。
          </div>
          <Row label="整排键位降八度">
            <Btn
              variant={captureShortcut === 'octaveDown' ? 'toggled' : undefined}
              onClick={() => actions.captureShortcut('octaveDown')}
            >
              {captureShortcut === 'octaveDown' ? '请按键…' : keyLabel(inputSettings.shortcuts.octaveDown)}
            </Btn>
          </Row>
          <Row label="整排键位升八度">
            <Btn
              variant={captureShortcut === 'octaveUp' ? 'toggled' : undefined}
              onClick={() => actions.captureShortcut('octaveUp')}
            >
              {captureShortcut === 'octaveUp' ? '请按键…' : keyLabel(inputSettings.shortcuts.octaveUp)}
            </Btn>
          </Row>
          {shortcutConflicts.length ? (
            <div className="note-box warn">
              {shortcutConflicts
                .map((item) => `${keyLabel(item.code)} 已经绑到 ${noteName(item.midi)}`)
                .join('、')}
              ：琴键绑定优先，这两个快捷键暂时失效。
            </div>
          ) : null}
          <div className="note-box">
            固定快捷键：<span className="kbd">空格</span> 播放 ·
            <span className="kbd">←</span> <span className="kbd">→</span> 前后 2 秒 ·
            <span className="kbd">Tab</span> 跳过音符 · <span className="kbd">W</span> 等待模式 ·
            <span className="kbd">I</span> 沉浸 · <span className="kbd">H</span> 工具栏 ·
            <span className="kbd">B</span> 小节 · <span className="kbd">[</span>{' '}
            <span className="kbd">]</span> 循环点
          </div>
        </Section>

          </>
        ) : null}

        {tab === 'assist' ? (
          <>
        <Section title="智能辅助演奏">
          <div className="note-box">
            <b>你负责节奏，软件负责音高。</b>开启后，你不需要按下谱面上那个键：
            只要按下一个「够得着」它的琴键，软件就发出谱面该弹的音高。
            <br />
            可触发的范围是：按下的键<b>前后各一个白键，以及夹在中间的黑键</b>。
            例如谱面要 C#4，你按 D4 —— 范围正好是 C4, C#4, D4, D#4, E4，于是发出 C#4。
          </div>
          <Row label="启用辅助演奏" hint="可以用工具栏的按钮或 M 键随时开关。">
            <Toggle
              checked={assist.enabled}
              onChange={(value) => actions.patch('assist', { enabled: value })}
            />
          </Row>
          {assist.enabled && !audio.enabled ? (
            <div className="note-box warn">
              辅助演奏需要电脑发声才有意义：现在「声音 → 启用声音」是关的，
              按下琴键不会有声音（等待模式下还会让曲目往下走）。去「声音」里打开，或按工具栏的喇叭按钮。
            </div>
          ) : null}
          <Row
            label="关闭电子琴自带的发声"
            hint="通过标准 MIDI 指令（Local Control，CC122）把琴内音源关掉，只让电脑发声。琴若不支持这条指令，就手动把琴的音量调小。"
          >
            <Toggle
              checked={assist.muteLocal}
              onChange={(value) => actions.patch('assist', { muteLocal: value })}
            />
          </Row>
          {assist.enabled && assist.muteLocal ? (
            <>
              <Row
                label="琴的输出设备"
                hint="CC122 发到哪个 MIDI 输出。电脑上常有多个输出（IAC 驱动、灯光控制器…），发错了琴就不会被静音——下面会显示实际发到了哪个设备。"
              >
                <Select
                  value={assist.outputId || 'auto'}
                  width={200}
                  options={[
                    { value: 'auto', label: '自动（第一个输出）' },
                    ...input.localOutputs.map((device) => ({ value: device.id, label: device.name }))
                  ]}
                  onChange={(value) => actions.selectLocalOutput(value === 'auto' ? null : value)}
                />
              </Row>
              <Row label="重新扫描输出">
                <Btn onClick={actions.refreshLocalOutputs}>重新扫描</Btn>
              </Row>
              <div className={input.localOutputs.length ? 'meta' : 'note-box warn'}>{input.localStatus}</div>
              <Row label="发送日志" hint="这里是真的发给琴的 CC122，用来确认是「没发出去」「发错设备」还是「琴不支持」。">
                <Btn onClick={() => store.set((state) => ({ input: { ...state.input, localLog: [] } }))}>
                  清空
                </Btn>
              </Row>
              <div className="midi-log">
                {input.localLog.length ? input.localLog.join('\n') : '（还没有发送过琴内发声指令）'}
              </div>
            </>
          ) : null}
        </Section>

        <Section title="演奏与判定规则">
          <div className="note-box">
            <b>等待模式开着</b>：当前这一组必须按齐，谱面才会继续往下走。
            <br />
            <b>等待模式关着（自由模式）</b>：谱面按原速滚动、不会停下等你；你在判定窗口内
            按下琴键，仍然发出谱面该弹的音高，漏按就直接过去。两种模式都可以用工具栏的
            「等待模式」按钮随时切换。
            <br />
            <b>先后音符</b>：每次按键发出当前那个音。自由模式下不会推进曲目，只负责发声。
            <br />
            <b>同时和弦</b>：你按一个键只发出离它最近的那一个音；等待模式下和弦没按齐时
            听得见声音，但曲目不会往前走。
            <br />
            目标音不在你按键的范围内时，不发声。
          </div>
        </Section>
          </>
        ) : null}

        {tab === 'lights' ? (
          <>
        <Section title="琴键灯光">
          <div className="note-box">
            让会发光的智能钢琴把「紧接着要弹的那个音」直接亮在琴键上：任何时刻只点亮下一个和弦，
            弹过去就自动换成下一个，琴键本身就是你的指路牌。只对能弹的音符点灯
            （隐藏音轨、被过滤的手、音域外的音符都不点），所以它和等待模式永远不会互相卡住。
          </div>
          <div className={lights.enabled && !input.lightOutputs.length ? 'note-box warn' : 'note-box'}>
            协议逆向自配套 App「简谱学钢琴」（虫虫钢琴）的原生 MIDI 库，已在特伦斯 TS04 上实测通过。
            标准 Note On 不会点亮这类琴，只有下面这条 SysEx 才会：
            <code> F0 03 11 1x &lt;音符&gt; F7</code>
          </div>
          <Row label="启用琴键灯光" hint="关闭时不会申请 SysEx 权限，也不占用 MIDI 输出。">
            <Toggle
              checked={lights.enabled}
              onChange={(value) => actions.patch('lights', { enabled: value })}
            />
          </Row>
          <Row label="输出设备">
            <Select
              value={lights.outputId || 'auto'}
              width={200}
              options={[
                { value: 'auto', label: '自动（第一个输出）' },
                ...input.lightOutputs.map((device) => ({ value: device.id, label: device.name }))
              ]}
              onChange={(value) => actions.selectLightOutput(value === 'auto' ? null : value)}
            />
          </Row>
          <Row label="重新扫描输出">
            <Btn onClick={actions.refreshLightOutputs}>重新扫描</Btn>
          </Row>
          <Row label="测试灯光" hint="在琴上点亮 C-E-G-C 四个键约 2 秒，用来确认灯真的受电脑控制。">
            <Btn onClick={actions.testLights} disabled={!lights.enabled}>
              点亮测试
            </Btn>
          </Row>
          {lights.enabled ? <div className="meta">{input.lightStatus}</div> : null}
          {lights.enabled ? (
            <>
              <Row label="发送日志" hint="这里是真正发给琴的每一条 SysEx，用来确认灯到底是「没发出去」还是「琴没反应」。">
                <Btn onClick={() => store.set((state) => ({ input: { ...state.input, lightLog: [] } }))}>
                  清空
                </Btn>
              </Row>
              <div className="midi-log">
                {input.lightLog.length ? input.lightLog.join('\n') : '（还没有发送过灯光消息）'}
              </div>
            </>
          ) : null}
        </Section>

        <Section title="点灯方式">
          <Row
            label="同时点亮容差"
            hint="实录的 MIDI 里左右手常常差几毫秒。相差在这个范围内的音符，灯会当成同一个和弦一起亮——但谱面、瀑布流和判定完全不变。"
          >
            <Slider
              value={lights.chordToleranceMs}
              min={0}
              max={120}
              step={5}
              onChange={(value) => actions.patch('lights', { chordToleranceMs: Math.round(value) })}
              format={(value) => `${Math.round(value)} ms`}
            />
          </Row>
          <Row label="和弦点亮上限" hint="一个和弦最多点亮几个键，防止和弦很密时亮成一片。">
            <Slider
              value={lights.maxLights}
              min={1}
              max={24}
              step={1}
              onChange={(value) => actions.patch('lights', { maxLights: Math.round(value) })}
              format={(value) => `${Math.round(value)} 个键`}
            />
          </Row>
        </Section>
          </>
        ) : null}

        {tab === 'sound' ? (
          <>
        <Section title="声音（可选）">
          <div className="note-box">
            内置合成器，不需要音源。接真钢琴练琴时建议关掉「按下琴键发声」。
          </div>
          <Row label="启用声音">
            <Toggle checked={audio.enabled} onChange={(value) => actions.patch('audio', { enabled: value })} />
          </Row>
          <Row stacked label="音量">
            <Slider
              min={0}
              max={1}
              step={0.02}
              value={audio.volume}
              format={(value) => `${Math.round(value * 100)}%`}
              onChange={(value) => actions.patch('audio', { volume: value })}
            />
          </Row>
          <Row label="音色">
            <Select
              value={audio.timbre}
              width={160}
              options={TIMBRES.map((timbre) => ({ value: timbre.id, label: timbre.label }))}
              onChange={(value) => actions.patch('audio', { timbre: value })}
            />
          </Row>
          <Row label="试听">
            <Btn onClick={actions.previewSound} disabled={!audio.enabled}>
              弹一个和弦
            </Btn>
          </Row>
          <Row label="播放曲目音符" hint="时间轴走到音符就发声，相当于软件跟着你弹伴奏。隐藏的音轨不发声，被过滤掉的那只手照样发声。">
            <Toggle checked={audio.playSong} onChange={(value) => actions.patch('audio', { playSong: value })} />
          </Row>
          <Row label="按下琴键发声" hint="电钢琴输入、电脑键盘、点屏幕琴键都算。">
            <Toggle checked={audio.playInput} onChange={(value) => actions.patch('audio', { playInput: value })} />
          </Row>
        </Section>

          </>
        ) : null}

        {tab === 'practice' ? (
          <>
        <Section title="音轨与左右手">
          {trackInfos.length ? (
            trackInfos.map((info) => {
              const setting = tracks.find((track) => track.index === info.index)
              return (
                <div className="track-item" key={info.index}>
                  <span className="swatch" style={{ background: setting?.color ?? '#888' }} />
                  <div className="info">
                    <div className="name">{info.name}</div>
                    <div className="sub">
                      {info.instrument} · {info.noteCount} 音符 · 平均音高 {noteName(Math.round(info.meanPitch))}
                    </div>
                  </div>
                  <Toggle
                    checked={setting?.visible ?? true}
                    onChange={(value) =>
                      actions.setTracks(
                        tracks.map((track) => (track.index === info.index ? { ...track, visible: value } : track))
                      )
                    }
                  />
                  <Select
                    value={setting?.handOverride ?? 'auto'}
                    width={82}
                    options={[
                      { value: 'auto', label: '自动' },
                      { value: 'L', label: '左手' },
                      { value: 'R', label: '右手' }
                    ]}
                    onChange={(value) =>
                      actions.setTracks(
                        tracks.map((track) =>
                          track.index === info.index
                            ? { ...track, handOverride: value === 'auto' ? null : (value as 'L' | 'R') }
                            : track
                        )
                      )
                    }
                  />
                </div>
              )
            })
          ) : (
            <div className="meta">尚未载入曲目。</div>
          )}
        </Section>

          </>
        ) : null}


        {tab === 'soundfont' ? (
          <>
        <Section title="采样音源（SoundFont）">
          <div className="note-box">
            内置合成器够用，但采样音源是真实钢琴录音，音色好得多。
            <b>本应用不附带任何音源</b>——音源文件很大、许可证也各不相同，
            所以请自己下载后在这里导入。
            <br />
            推荐的免费音源：<b>YDP Grand Piano</b>（约 36 MB，CC-BY 3.0）——
            在 FreePats 的 Piano 页面下载 SF2 版，解压后把里面的 <code>.sf2</code> 导入即可。
          </div>
          <Row label="当前音源" hint="选中后会立刻加载；加载失败会自动退回内置合成器，不会没声音。">
            <Select
              value={settings.audio.soundfontId || ''}
              width={240}
              options={[
                { value: '', label: '内置合成器（不用音源）' },
                ...fonts.map((item) => ({ value: item.id, label: `${item.name}（${formatSize(item.sizeBytes)}）` }))
              ]}
              onChange={(value) => actions.patch('audio', { soundfontId: value })}
            />
          </Row>
          <Row label="导入音源" hint="会拷贝一份到应用数据目录，原文件可以删。">
            <Btn onClick={() => void importFont()} disabled={fontBusy}>
              {fontBusy ? '导入中…' : '选择 .sf2 文件'}
            </Btn>
            <Btn onClick={() => void window.api.soundfontReveal()}>打开音源文件夹</Btn>
          </Row>
          <div className={soundfont.loading ? 'note-box' : 'note-box'}>{soundfont.status}</div>
          {fonts.length ? (
            <div className="bindings">
              {fonts.map((item) => (
                <span className="binding-row" key={item.id}>
                  <button
                    type="button"
                    className={settings.audio.soundfontId === item.id ? 'binding-chip active' : 'binding-chip'}
                    title="点击切换到这个音源"
                    onClick={() => actions.patch('audio', { soundfontId: item.id })}
                  >
                    <span className="key">{item.name}</span>
                    <span className="note">{formatSize(item.sizeBytes)}</span>
                  </button>
                  <button
                    type="button"
                    className="binding-remove"
                    title="从音源目录里删除"
                    onClick={() => {
                      void (async () => {
                        await window.api.soundfontRemove(item.id)
                        if (store.get().settings.audio.soundfontId === item.id) {
                          actions.patch('audio', { soundfontId: '' })
                        }
                        await refreshFonts()
                      })()
                    }}
                  >
                    ×
                  </button>
                </span>
              ))}
            </div>
          ) : (
            <div className="meta">还没有导入任何音源。</div>
          )}
        </Section>

        <Section title="音源版权署名">
          <div className="note-box">
            音源由你自行下载，请遵守各自的许可证。以推荐的 YDP Grand Piano 为例，它要求署名如下：
            <br />
            Grand piano soundfont built from the <b>Zenph Studios Yamaha Disklavier Pro</b> piano
            multisamples for OLPC（录音：Dr. Mikhail Krishtal），收录于 OLPC sound sample library
            （Dr. Richard Boulanger / cSounds.com）；SoundFont 由 roberto@zenvoid.org 为 FreePats
            项目制作，采用 <b>Creative Commons Attribution 3.0</b> 许可。
            <br />
            如果你要分发带有这个音源的版本，这段署名必须保留。
          </div>
        </Section>
          </>
        ) : null}

        {tab === 'about' ? (
          <>
        <Section title="关于">
          <Row label="版本">
            <span className="meta">
              FallKeys {appInfo?.version ?? '—'} · Electron {appInfo?.electron ?? '—'} · {appInfo?.platform ?? ''}
            </span>
          </Row>
          <Row label="识谱引擎">
            <span className="meta">在上面的「识谱」里检测和设置</span>
          </Row>
          <Row label="使用说明">
            <Btn onClick={() => actions.showHelp(true)}>打开快捷键与说明</Btn>
          </Row>
        </Section>
          </>
        ) : null}
      </div>
    </div>
  )
}
