import type { ReactNode } from 'react'
import { Btn } from './Controls'
import type { AppActions } from './actions'

export function HelpOverlay({ actions }: { actions: AppActions }): ReactNode {
  return (
    <div className="overlay" onClick={() => actions.showHelp(false)}>
      <div className="dialog" onClick={(event) => event.stopPropagation()}>
        <h2>KeyCombo · 琴键连击</h2>
        <p>
          MIDI 变成落在琴键上的方块。显示器架在钢琴上方，把屏幕琴键调成和真琴一样大，方块就对准你要按的键。
        </p>

        <h3>四步上手</h3>
        <ol>
          <li>
            <b>量琴键</b>：量白键总宽，填到 设置 →「琴键」。
          </li>
          <li>
            <b>核对标尺</b>：点「标尺」，用真尺子比一下 10cm。
          </li>
          <li>
            <b>对齐左右</b>：调水平偏移，让中央 C 对上。
          </li>
          <li>
            <b>连钢琴</b>：USB 接电钢琴，右下角 MIDI 标记变绿即可。
          </li>
        </ol>

        <h3>等待模式</h3>
        <p>
          音符落到判定线会<b>停住</b>，按对对应的键才继续。过不去按 <span className="kbd">Tab</span> 跳过。
        </p>

        <h3>电脑键盘与键位映射</h3>
        <p>
          默认 <span className="kbd">A S D F G H J K L ;</span> 白键、
          <span className="kbd">W E T Y U O P</span> 黑键。点「键盘映射」→ 点琴键 → 按电脑键即可改，
          方块上会标出该按的键。
        </p>
        <p>
          整排升降八度：默认 <span className="kbd">Ctrl</span> 降、<span className="kbd">Shift</span> 升，可在设置里改。
        </p>

        <h3>声音</h3>
        <p>设置 →「声音」打开内置合成器，不需要音源。接真钢琴练琴时建议关掉「按下琴键发声」。</p>

        <h3>快捷键</h3>
        <ul>
          <li>
            <span className="kbd">空格</span> 播放 · <span className="kbd">R</span> 开头 ·{' '}
            <span className="kbd">←</span> <span className="kbd">→</span> 前后 2 秒
          </li>
          <li>
            <span className="kbd">Tab</span> 跳过 · <span className="kbd">W</span> 等待 ·{' '}
            <span className="kbd">↑</span> <span className="kbd">↓</span> 速度
          </li>
          <li>
            <span className="kbd">F11</span> 全屏 · <span className="kbd">I</span> 沉浸 ·{' '}
            <span className="kbd">Ctrl</span>+<span className="kbd">,</span> 设置 · <span className="kbd">Ctrl</span>+
            <span className="kbd">O</span> 打开文件
          </li>
        </ul>

        <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 16 }}>
          <Btn variant="primary" onClick={() => actions.showHelp(false)}>
            开始使用
          </Btn>
        </div>
      </div>
    </div>
  )
}
