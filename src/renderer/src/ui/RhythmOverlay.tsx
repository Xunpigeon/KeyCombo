import { useEffect, type CSSProperties, type ReactNode } from 'react'
import { store } from '../core/store'
import type { RhythmPopup, RhythmUiState } from '../core/store'
import type { RhythmResult } from '../core/rhythm'
import { Btn } from './Controls'

/** Large, animated judgement word that pops over the keyboard and floats away. */
function JudgmentPopupView({ popup }: { popup: RhythmPopup }): ReactNode {
  useEffect(() => {
    const timer = window.setTimeout(() => {
      store.set((state) => ({
        rhythm: {
          ...state.rhythm,
          popups: state.rhythm.popups.filter((item) => item.id !== popup.id)
        }
      }))
    }, 1050)
    return () => window.clearTimeout(timer)
  }, [popup.id])

  return (
    <div
      className={`judgment-popup judgment-${popup.kind}`}
      style={
        {
          left: `calc(50% + ${popup.dx}px)`,
          '--tilt': `${popup.tilt}deg`
        } as CSSProperties
      }
    >
      {popup.label}
    </div>
  )
}

/**
 * HUD + judgement popups for 音游模式. Purely presentational: the App owns the
 * RhythmSession and pushes snapshots/popups into the store.
 */
export function RhythmOverlay({ rhythm }: { rhythm: RhythmUiState }): ReactNode {
  if (!rhythm.active) return null
  const score = String(Math.max(0, Math.min(100_000, rhythm.score))).padStart(6, '0')
  const accuracy = `${(rhythm.accuracy * 100).toFixed(2)}%`
  return (
    <div className="rhythm-layer" aria-hidden="true">
      <div className="rhythm-score">
        <div className="rhythm-score-label">SCORE</div>
        <div className="rhythm-score-value">{score}</div>
        <div className="rhythm-score-acc">ACC {accuracy}</div>
      </div>
      <div
        className={`rhythm-combo ${rhythm.combo === 0 ? 'is-zero' : ''}`}
        key={`${rhythm.combo}:${rhythm.breakPulse}`}
      >
        <div className="rhythm-combo-number">{rhythm.combo}</div>
        <div className="rhythm-combo-label">COMBO</div>
      </div>
      {rhythm.popups.map((popup) => (
        <JudgmentPopupView key={popup.id} popup={popup} />
      ))}
    </div>
  )
}

const RANK_LABEL: Record<string, string> = {
  AP: 'All Perfect',
  FC: 'Full Combo',
  V: 'V',
  S: 'S',
  A: 'A',
  B: 'B',
  C: 'C',
  F: 'F'
}

/**
 * Results screen shown when a song ends in 音游模式. Mirrors Phigros: score,
 * accuracy, judgement counts, max combo and a rank.
 */
export function RhythmResultDialog({
  result,
  onClose,
  onRetry
}: {
  result: RhythmResult & { newRecord?: boolean }
  onClose: () => void
  onRetry: () => void
}): ReactNode {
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
      <div className="dialog rhythm-result-dialog" onClick={(event) => event.stopPropagation()}>
        <div className="dialog-head">
          <h2>演奏结算</h2>
          <button type="button" className="dialog-close" title="关闭（Esc）" onClick={onClose}>
            ✕
          </button>
        </div>
        <div className="dialog-body rhythm-result-body">
          <div className={`rhythm-rank rhythm-rank-${result.rank}`}>{result.rank}</div>
          <div className="rhythm-rank-label">{RANK_LABEL[result.rank] ?? result.rank}</div>
          {result.newRecord ? <div className="rhythm-new-record">NEW RECORD</div> : null}
          <div className="rhythm-final-score">{result.score.toLocaleString('en-US')}</div>
          <div className="rhythm-final-acc">准确率 {(result.accuracy * 100).toFixed(2)}%</div>
          <div className="rhythm-result-grid">
            <div>
              <span>Excellent</span>
              <b className="judge-excellent">{result.counts.excellent}</b>
            </div>
            <div>
              <span>Great</span>
              <b className="judge-great">{result.counts.great}</b>
            </div>
            <div>
              <span>Good</span>
              <b className="judge-good">{result.counts.good}</b>
            </div>
            <div>
              <span>Miss</span>
              <b className="judge-miss">{result.counts.miss}</b>
            </div>
            <div>
              <span>最大连击</span>
              <b>
                {result.maxCombo} / {result.total}
              </b>
            </div>
          </div>
        </div>
        <div className="dialog-foot">
          <span className="meta">满分 100,000 · Phigros 式计分（音符 90% + 连击 10%）</span>
          <div style={{ display: 'flex', gap: 8 }}>
            <Btn onClick={onClose}>关闭</Btn>
            <Btn variant="primary" onClick={onRetry}>
              再来一次
            </Btn>
          </div>
        </div>
      </div>
    </div>
  )
}
