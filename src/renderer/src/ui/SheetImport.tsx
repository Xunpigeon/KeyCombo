import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { musicXmlToSong, type MusicXmlParseResult } from '../../../shared/musicxml/parse'
import { mergeMusicXmlPages } from '../../../shared/musicxml/merge'
import { analyseRecognition, describeQuality } from '../../../shared/musicxml/quality'
import { noteName } from '../../../shared/keyboard'
import { buildMidiFile } from '../core/song'
import type { OmrEngineStatus, SheetImageInput, SheetImagePayload } from '../../../shared/api'
import { useStore, updateSettings, store } from '../core/store'
import { Btn, Row, Section, Select } from './Controls'
import type { AppActions } from './actions'

interface LoadedScore {
  name: string
  engine: string
  elapsedMs: number
  parsed: MusicXmlParseResult
  /** Something concrete about what may be misread, or null when it looks clean. */
  quality: string | null
  /** Notes about the input handling (image was scaled up, PDF split into pages…). */
  notes: string[]
}

/**
 * Sheet image -> MIDI. The recognizers (Audiveris / oemer) are external tools; this
 * dialog detects them, runs them through the main process and turns the MusicXML they
 * produce into the app's own song model. Pages can be dropped, pasted or picked.
 */
export function SheetImport({
  actions,
  onClose
}: {
  actions: AppActions
  onClose: () => void
}): ReactNode {
  const settings = useStore((state) => state.settings)
  const inbox = useStore((state) => state.ui.sheetInbox)
  const [engines, setEngines] = useState<OmrEngineStatus[] | null>(null)
  const [images, setImages] = useState<SheetImagePayload[]>([])
  const [busy, setBusy] = useState(false)
  const [progress, setProgress] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [score, setScore] = useState<LoadedScore | null>(null)
  const [dragging, setDragging] = useState(false)
  const [sheetUrl, setSheetUrl] = useState('')
  const [importing, setImporting] = useState(false)
  const [pdfPath, setPdfPath] = useState<string | null>(null)
  const [pdfError, setPdfError] = useState<string | null>(null)
  const cancelledRef = useRef(false)

  const omr = settings.omr
  // The design preview cannot run an engine: it must not look like a real recognition.
  const isPreview =
    typeof window !== 'undefined' &&
    (window as unknown as { __FALLKEYS_PREVIEW__?: boolean }).__FALLKEYS_PREVIEW__ === true

  const close = useCallback(() => {
    cancelledRef.current = true
    onClose()
  }, [onClose])

  // Esc always gets the user out, recognition running or not.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        event.stopPropagation()
        close()
      }
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [close])

  const refresh = useCallback(async () => {
    try {
      setEngines(await window.api.omrStatus())
    } catch (problem) {
      setError((problem as Error).message)
    }
  }, [])

  useEffect(() => {
    void refresh()
  }, [refresh])

  // Pages dropped on the window turn up here — also while this dialog is already open.
  useEffect(() => {
    if (!inbox.length) return
    store.set((state) => ({ ui: { ...state.ui, sheetInbox: [] } }))
    setScore(null)
    setImages((current) => {
      const known = new Set(current.map((image) => image.path))
      return [...current, ...inbox.filter((image) => !known.has(image.path))]
    })
  }, [inbox])

  const patchOmr = (patch: Partial<typeof omr>): void => {
    updateSettings((state) => ({ ...state, omr: { ...state.omr, ...patch } }))
  }

  const available = useMemo(() => engines?.filter((engine) => engine.available) ?? [], [engines])

  const describe = useCallback(
    (name: string, parsed: MusicXmlParseResult, engine: string, elapsedMs: number, notes: string[] = []) => {
      setScore({
        name,
        parsed,
        engine,
        elapsedMs,
        notes,
        quality: describeQuality(analyseRecognition(parsed.song))
      })
    },
    []
  )

  /** Dropped or pasted pages: real files keep their path, blobs get written to disk. */
  const addFiles = useCallback(async (files: File[]): Promise<void> => {
    if (!files.length) return
    setError(null)
    try {
      const inputs: SheetImageInput[] = []
      for (const file of files) {
        const path = window.api.pathForFile(file)
        if (path) {
          inputs.push({ name: file.name, path })
        } else {
          inputs.push({
            name: file.name || `粘贴的乐谱-${new Date().toLocaleTimeString('zh-CN').replace(/:/g, '')}`,
            data: new Uint8Array(await file.arrayBuffer())
          })
        }
      }
      const staged = await window.api.omrStageImages(inputs)
      if (!staged.length) {
        setError('这些文件不是能识别的图片（支持 png / jpg / bmp / tif / webp / pdf）')
        return
      }
      setScore(null)
      setImages((current) => [...current, ...staged])
    } catch (problem) {
      setError((problem as Error).message)
    }
  }, [])

  // Ctrl+V with an image on the clipboard is the fastest path from "found the sheet" to "playing it".
  useEffect(() => {
    const onPaste = (event: ClipboardEvent): void => {
      const items = event.clipboardData?.items
      if (!items) return
      const files: File[] = []
      for (let index = 0; index < items.length; index++) {
        const item = items[index]
        if (item.kind !== 'file') continue
        const file = item.getAsFile()
        if (file && (file.type.startsWith('image/') || /\.(png|jpe?g|bmp|tiff?|webp|pdf)$/i.test(file.name))) {
          files.push(file)
        }
      }
      if (!files.length) return
      event.preventDefault()
      void addFiles(files)
    }
    window.addEventListener('paste', onPaste)
    return () => window.removeEventListener('paste', onPaste)
  }, [addFiles])

  /** Pulls every page off a sheet page and stages them for recognition. */
  const importFromUrl = async (raw?: string): Promise<void> => {
    const target = (raw ?? sheetUrl).trim()
    if (!target || importing) return
    setSheetUrl(target)
    setImporting(true)
    setError(null)
    try {
      const result = await window.api.sheetImportFromUrl(target)
      setScore(null)
      setImages((current) => [...current, ...result.pages])
      actions.notify(
        `已导入《${result.title}》${result.pages.length} 页` + (result.pdfPath ? '，PDF 已存到曲库文件夹' : '')
      )
      setPdfPath(result.pdfPath ?? null)
      setPdfError(result.pdfError ?? null)
    } catch (problem) {
      setError((problem as Error).message)
    } finally {
      setImporting(false)
    }
  }

  // Reads the address out of the clipboard in the main process: no typing, no Ctrl+V, so it works
  // even when an IME or a permissions boundary stops keystrokes from reaching a focused field.
  const importFromClipboard = async (): Promise<void> => {
    if (importing) return
    const text = (await window.api.clipboardText().catch(() => '')).trim()
    if (!text) {
      setError('剪贴板里没有文字。先在浏览器里复制谱子页面的网址，再点这个按钮。')
      return
    }
    const url = text.split(/\s+/).find((part) => /^https?:\/\//i.test(part)) ?? text
    if (!/^https?:\/\//i.test(url)) {
      setSheetUrl(text)
      setError('剪贴板里的内容不像网址，已经填进上面的输入框，你确认一下再点「导入」。')
      return
    }
    await importFromUrl(url)
  }

  const pickImage = async (): Promise<void> => {    setError(null)
    const picked = await window.api.omrPickImage().catch(() => null)
    if (!picked || !picked.length) return
    setScore(null)
    setImages((current) => [...current, ...picked])
  }

  const recognize = async (): Promise<void> => {
    if (!images.length) return
    cancelledRef.current = false
    setBusy(true)
    setError(null)
    setScore(null)
    const started = Date.now()
    try {
      const pages: Array<{ name: string; musicXml: string }> = []
      const notes: string[] = []
      let engine = 'audiveris'
      for (let index = 0; index < images.length; index++) {
        if (cancelledRef.current) return
        setProgress(
          images.length > 1
            ? `正在识别第 ${index + 1}/${images.length} 页：${images[index].name}`
            : `正在识别：${images[index].name}`
        )
        const result = await window.api.omrRecognize(images[index].path)
        if (cancelledRef.current) return
        engine = result.engine
        // A PDF (or any multi-sheet input) comes back as several scores: keep them all,
        // in page order, instead of silently dropping everything after the first.
        const scores = result.musicXmls?.length ? result.musicXmls : [result.musicXml]
        scores.forEach((musicXml, partIndex) => {
          pages.push({
            name: scores.length > 1 ? `${images[index].name} · 第 ${partIndex + 1} 段` : images[index].name,
            musicXml
          })
        })
        if (scores.length > 1) notes.push(`${images[index].name} 里有 ${scores.length} 页谱，已按顺序接上`)
        if (result.scale && Math.abs(result.scale - 1) > 0.01) {
          notes.push(
            result.scale > 1
              ? `${images[index].name} 分辨率偏低，已放大 ${result.scale} 倍再识别`
              : `${images[index].name} 过大，已缩小到 ${Math.round(result.scale * 100)}% 再识别`
          )
        }
      }
      setProgress('正在合并各页…')
      const merged =
        pages.length === 1
          ? musicXmlToSong(pages[0].musicXml, images[0].name)
          : mergeMusicXmlPages(pages, images[0].name)
      describe(images[0].name, merged, engine, Date.now() - started, notes)
      actions.notify(`识谱完成：${pages.length} 页 · ${merged.song.notes.length} 个音符`)
    } catch (problem) {
      setError((problem as Error).message)
    } finally {
      setProgress('')
      setBusy(false)
    }
  }

  const openScoreFile = async (): Promise<void> => {
    setError(null)
    const picked = await window.api.omrPickScoreFile().catch(() => null)
    if (!picked) return
    try {
      describe(picked.name, musicXmlToSong(picked.musicXml, picked.name), '文件', 0)
    } catch (problem) {
      setError((problem as Error).message)
    }
  }

  const sheetName = (): string =>
    (score?.name ?? images[0]?.name ?? '识谱结果').replace(
      /\.(mxl|musicxml|xml|png|jpe?g|bmp|tiff?|webp|pdf)$/i,
      ''
    )

  const loadToPlayer = async (): Promise<void> => {
    if (!score) return
    const name = sheetName()
    // The library stores it as a plain .mid, so one file covers a multi-page piece too
    // and the next launch can reopen it from the song list.
    const midi = buildMidiFile(name, score.parsed.song.notes)
    const entry = await window.api
      .libraryAdd({
        name,
        kind: 'score',
        data: midi,
        noteCount: score.parsed.song.notes.length,
        durationSec: score.parsed.song.duration,
        tracks: score.parsed.tracks.length
      })
      .catch(() => null)
    actions.loadParsedSong(name, score.parsed, entry?.id)
    close()
  }

  return (
    <div className="overlay" onClick={close}>
      <div className="dialog sheet-dialog" onClick={(event) => event.stopPropagation()}>
        <div className="dialog-head">
          <h2>图片识谱 → MIDI</h2>
          <button type="button" className="dialog-close" title="关闭（Esc）" onClick={close}>
            ✕
          </button>
        </div>

        <div className="dialog-body">
          <p className="dialog-intro">
            图片、截图或 PDF 可转成 MIDI。首次使用请在下方配置本机识谱引擎。
          </p>
          {isPreview ? (
            <div className="note-box warn">
              这是<b>设计预览页</b>：结果是模拟数据。真识谱请用 <b>npm run dev</b> 打开应用。
            </div>
          ) : null}

          <Section title="1 · 把乐谱给它">
            <div
              className={dragging ? 'dropzone dragging' : 'dropzone'}
              onClick={() => void pickImage()}
              onDragOver={(event) => {
                event.preventDefault()
                event.stopPropagation()
                setDragging(true)
              }}
              onDragLeave={(event) => {
                event.stopPropagation()
                setDragging(false)
              }}
              onDrop={(event) => {
                event.preventDefault()
                event.stopPropagation()
                setDragging(false)
                const link = (
                  event.dataTransfer.getData('text/uri-list') || event.dataTransfer.getData('text/plain')
                ).trim()
                // Dragging the address bar in is the other no-typing way to get a link here.
                if (!event.dataTransfer.files.length && /^https?:\/\//i.test(link)) {
                  void importFromUrl(link)
                  return
                }
                void addFiles(Array.from(event.dataTransfer.files))
              }}
            >
              <div className="dropzone-plus">＋</div>
              <div className="dropzone-title">把五线谱图片拖到这里</div>
              <div className="dropzone-hint">
                点这里选文件 · 或 <b>Ctrl + V</b> 粘贴 · 也支持 PDF · 多页会拼成一首
              </div>
            </div>

            <Row label="从网页链接导入">
              <input
                type="text"
                className="url-input"
                value={sheetUrl}
                placeholder="粘贴你有权使用的乐谱页面网址"
                onChange={(event) => setSheetUrl(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') void importFromUrl()
                }}
              />
              <Btn onClick={() => void importFromClipboard()} disabled={importing} title="直接读剪贴板里的网址，不用打字">
                读剪贴板
              </Btn>
              <Btn variant="primary" onClick={() => void importFromUrl()} disabled={!sheetUrl.trim() || importing}>
                {importing ? '下载中…' : '导入'}
              </Btn>
            </Row>
            <div className="meta">
              会下载那一页的所有谱面图，并在曲库文件夹里存一份 PDF。不想打字就点「读剪贴板」。
            </div>

            {images.length ? (
              <div className="page-list">
                {images.map((image, index) => (
                  <span className="page-chip" key={`${image.path}-${index}`}>
                    第 {index + 1} 页 · {image.name}
                    <button
                      type="button"
                      className="page-chip-remove"
                      title="移除这一页"
                      onClick={() => setImages((current) => current.filter((_, i) => i !== index))}
                    >
                      ×
                    </button>
                  </span>
                ))}
              </div>
            ) : null}

            {pdfPath ? <div className="meta path-line">PDF 已存到：{pdfPath}</div> : null}
            {pdfError ? <div className="meta path-line">PDF 没写出来：{pdfError}</div> : null}

            <Row label="开始识别">
              <Btn
                variant="primary"
                onClick={() => void recognize()}
                disabled={!images.length || busy || !available.length}
              >
                {busy ? '识别中…' : images.length > 1 ? `识别这 ${images.length} 页` : '开始识别'}
              </Btn>
              {busy ? (
                <Btn onClick={close}>取消</Btn>
              ) : images.length ? (
                <Btn onClick={() => setImages([])}>清空</Btn>
              ) : null}
              <Btn onClick={() => void openScoreFile()}>打开 MusicXML</Btn>
            </Row>
            {!available.length && engines ? (
              <div className="note-box warn">没有检测到可用的识谱引擎，先按下面的办法装一个。</div>
            ) : null}
            {busy ? (
              <div className="note-box">{progress || '处理中…'}</div>
            ) : null}
            {error ? <div className="note-box warn">{error}</div> : null}
          </Section>

          {score ? (
            <Section title="2 · 识别结果">
              <div className="stat-grid">
                <div>
                  <span>音符</span>
                  <b>{score.parsed.song.notes.length}</b>
                </div>
                <div>
                  <span>时长</span>
                  <b>{score.parsed.song.duration.toFixed(1)} 秒</b>
                </div>
                <div>
                  <span>音域</span>
                  <b>
                    {noteName(score.parsed.song.minMidi)}–{noteName(score.parsed.song.maxMidi)}
                  </b>
                </div>
                <div>
                  <span>声部</span>
                  <b>{score.parsed.tracks.length}</b>
                </div>
              </div>
              {score.engine !== '文件' ? (
                <div className="meta">
                  引擎 {score.engine} · 用时 {(score.elapsedMs / 1000).toFixed(1)} 秒
                </div>
              ) : null}
              {score.notes.length ? (
                <ul className="game-warnings">
                  {score.notes.map((note) => (
                    <li key={note}>{note}</li>
                  ))}
                </ul>
              ) : null}
              {score.quality ? (
                <div className="note-box warn">
                  可能读错的地方：{score.quality}。
                  <br />
                  载入后开着「等待模式」过一遍这几处，对着原谱改一下就好。
                </div>
              ) : (
                <div className="note-box">没发现明显的八度误读。</div>
              )}
              {score.parsed.warnings.length ? (
                <ul className="game-warnings">
                  {score.parsed.warnings.map((warning) => (
                    <li key={warning}>{warning}</li>
                  ))}
                </ul>
              ) : null}
              <div className="note-box">识别难免有错音，载入后开「等待模式」核对一遍。</div>
            </Section>
          ) : null}

          <Section title="识谱引擎">
            {engines === null ? (
              <div className="meta">正在检测…</div>
            ) : (
              <div className="engine-list">
                {engines.map((engine) => (
                  <div className={engine.available ? 'engine-row ok' : 'engine-row'} key={engine.id}>
                    <b>{engine.name}</b>
                    <span>{engine.detail}</span>
                  </div>
                ))}
              </div>
            )}
            <Row label="使用哪个引擎">
              <Select
                value={omr.engine}
                width={170}
                options={[
                  { value: 'auto', label: '自动（Audiveris 优先）' },
                  { value: 'audiveris', label: '只用 Audiveris' },
                  { value: 'oemer', label: '只用 oemer' }
                ]}
                onChange={(value) => patchOmr({ engine: value })}
              />
            </Row>
            <Row label="Audiveris 路径">
              <Btn
                onClick={async () => {
                  const picked = await window.api.omrPickEngine().catch(() => null)
                  if (picked) {
                    patchOmr({ audiverisPath: picked })
                    void refresh()
                  }
                }}
              >
                选择程序 / jar
              </Btn>
            </Row>
            {omr.audiverisPath ? <div className="meta">当前：{omr.audiverisPath}</div> : null}
            <Row label="Python 路径（oemer）">
              <input
                type="text"
                value={omr.pythonPath}
                placeholder="python"
                style={{ width: 220 }}
                onChange={(event) => patchOmr({ pythonPath: event.target.value })}
              />
            </Row>
            <div className="note-box">
              没引擎？装 <b>Audiveris</b>（推荐）或 <code>pip install oemer</code>。
            </div>
            <Row label="重新检测">
              <Btn onClick={() => void refresh()}>刷新状态</Btn>
            </Row>
          </Section>
        </div>

        <div className="dialog-foot">
          <span className="meta">
            {score ? `已识别 ${score.parsed.song.notes.length} 个音符，可以直接载入` : '拖入 / 粘贴 / 选择乐谱后开始识别'}
          </span>
          <div style={{ display: 'flex', gap: 8 }}>
            <Btn onClick={close}>关闭</Btn>
            <Btn variant="primary" onClick={() => void loadToPlayer()} disabled={!score}>
              载入到播放器
            </Btn>
          </div>
        </div>
      </div>
    </div>
  )
}
