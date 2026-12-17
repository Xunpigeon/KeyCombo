import type { ReactNode } from 'react'
import { useEffect } from 'react'
import { useStore } from '../core/store'
import { Btn, Row } from './Controls'
import type { AppActions } from './actions'

/** Song library: everything imported or recognized, one click away. */
export function LibraryDialog({
  actions,
  onClose
}: {
  actions: AppActions
  onClose: () => void
}): ReactNode {
  const library = useStore((state) => state.library)
  const libraryPath = useStore((state) => state.libraryPath)
  const currentSongId = useStore((state) => state.settings.session.lastSongId)

  useEffect(() => {
    actions.refreshLibrary()
  }, [actions])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        event.stopPropagation()
        onClose()
      }
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [onClose])

  return (
    <div className="overlay" onClick={onClose}>
      <div className="dialog sheet-dialog" onClick={(event) => event.stopPropagation()}>
        <div className="dialog-head">
          <h2>曲库</h2>
          <button type="button" className="dialog-close" title="关闭（Esc）" onClick={onClose}>
            ✕
          </button>
        </div>

        <div className="dialog-body">
          <div className="library-path" title={libraryPath || undefined}>
            {libraryPath || '（默认：音乐文件夹下的 FallKeys）'}
          </div>
          <Row label="文件夹">
            <Btn variant="primary" onClick={actions.chooseLibraryFolder}>
              选择文件夹
            </Btn>
            <Btn onClick={actions.revealLibrary}>打开文件夹</Btn>
            <Btn onClick={actions.scanLibrary}>重新扫描</Btn>
          </Row>

          <div className="library-list">
            {library.length ? (
              library.map((entry) => (
                <div
                  className={[
                    'library-item',
                    entry.id === currentSongId ? 'active' : '',
                    entry.missing ? 'missing' : ''
                  ]
                    .filter(Boolean)
                    .join(' ')}
                  key={entry.id}
                >
                  <button
                    type="button"
                    className="library-open"
                    onClick={() => {
                      actions.openLibrarySong(entry.id)
                      onClose()
                    }}
                    title={entry.missing ? '文件已不在曲库文件夹里' : '载入这首曲子'}
                  >
                    <span className="library-kind">{entry.kind === 'score' ? '识谱' : 'MIDI'}</span>
                    <span className="library-name">{entry.name}</span>
                    <span className="library-meta">
                      {entry.missing
                        ? '文件缺失'
                        : [
                            entry.noteCount ? `${entry.noteCount} 音符` : null,
                            entry.durationSec ? `${Math.round(entry.durationSec)} 秒` : null,
                            typeof entry.bestScore === 'number'
                              ? `最高 ${entry.bestScore.toLocaleString('en-US')}${
                                  entry.bestRank ? ` · ${entry.bestRank}` : ''
                                }`
                              : null
                          ]
                            .filter(Boolean)
                            .join(' · ')}
                    </span>
                  </button>
                  {!entry.missing ? (
                    <button
                      type="button"
                      className="library-tidy"
                      title="整理：把本该同时触发、却差了几毫秒的音符对齐到同一时刻（直接改写这个 .mid 文件）"
                      onClick={() => actions.tidyLibrarySong(entry.id)}
                    >
                      整理
                    </button>
                  ) : null}
                  <button
                    type="button"
                    className="library-remove"
                    title="移除（同时删掉文件）"
                    onClick={() => actions.removeLibrarySong(entry.id)}
                  >
                    ×
                  </button>
                </div>
              ))
            ) : (
              <div className="meta">还没有曲目。导入 MIDI 或识谱一次，就会出现在这里。</div>
            )}
          </div>
        </div>

        <div className="dialog-foot">
          <span className="meta">导入的 MIDI 和识谱的曲子都存在这个文件夹里</span>
          <div style={{ display: 'flex', gap: 8 }}>
            <Btn onClick={onClose}>关闭</Btn>
            <Btn
              variant="primary"
              onClick={() => {
                onClose()
                actions.openSheetImport()
              }}
            >
              识谱
            </Btn>
          </div>
        </div>
      </div>
    </div>
  )
}
