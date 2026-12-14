import { useEffect, useMemo, useState } from 'react'
import { Download, X } from 'lucide-react'
import { useProjectStore } from '@/entities/project/model/store'
import { useExportUiStore } from '@/features/workspace/model/export-ui'
import {
  EXPORT_CONTENT_OPTIONS,
  EXPORT_FORMAT_OPTIONS,
  type ExportContentKind,
  type ExportFileFormat,
} from '@/features/workspace/lib/export-types'
import { runExport } from '@/features/workspace/lib/run-export'
import { cn } from '@/shared/lib/cn'
import type { ScriptFormat } from '@/shared/types/screenplay'

export function ExportModal() {
  const open = useExportUiStore((s) => s.open)
  const setOpen = useExportUiStore((s) => s.setOpen)
  const episodes = useProjectStore((s) => s.episodes)
  const projectFormat = useProjectStore((s) => s.project.format)
  const activeEpisodeId = useProjectStore((s) => s.activeEpisodeId)

  const [selectedEps, setSelectedEps] = useState<string[]>([])
  const [content, setContent] = useState<ExportContentKind>('script')
  const [format, setFormat] = useState<ExportFileFormat>('pdf')
  const [scriptFormat, setScriptFormat] = useState<ScriptFormat>(projectFormat)
  const [paperTexture, setPaperTexture] = useState(true)
  const [pageNumbers, setPageNumbers] = useState(false)
  const [sceneNumbers, setSceneNumbers] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!open) return
    setSelectedEps(episodes.map((e) => e.id))
    setScriptFormat(projectFormat)
    setContent('script')
    setFormat('pdf')
    setError(null)
  }, [open, episodes, projectFormat, activeEpisodeId])

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, setOpen])

  const epSummary = useMemo(() => {
    const n = selectedEps.length
    if (n === 0) return '未选择剧集'
    if (n === episodes.length) return `已选择 ${n} 集，全部剧集`
    return `已选择 ${n} 集`
  }, [selectedEps, episodes.length])

  if (!open) return null

  const toggleEp = (id: string) => {
    setSelectedEps((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    )
  }

  const handleExport = async () => {
    setBusy(true)
    setError(null)
    try {
      await runExport({
        episodeIds: selectedEps,
        content,
        format,
        scriptFormat,
        paperTexture,
        pageNumbers,
        sceneNumbers,
      })
      setOpen(false)
    } catch (e) {
      setError(e instanceof Error ? e.message : '导出失败')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="export-overlay" role="presentation" onClick={() => setOpen(false)}>
      <div
        className="export-modal"
        role="dialog"
        aria-modal="true"
        aria-label="导出"
        onClick={(e) => e.stopPropagation()}
      >
        <header className="export-modal-head">
          <h2>导出</h2>
          <button
            type="button"
            className="export-close"
            title="关闭"
            aria-label="关闭"
            onClick={() => setOpen(false)}
          >
            <X size={16} />
          </button>
        </header>

        <div className="export-grid">
          <section className="export-col">
            <div className="export-col-head">
              <span>{epSummary}</span>
              <button
                type="button"
                className="export-text-btn"
                onClick={() => setSelectedEps([])}
              >
                清空
              </button>
            </div>
            <div className="export-ep-list">
              {episodes.map((ep) => {
                const on = selectedEps.includes(ep.id)
                return (
                  <button
                    key={ep.id}
                    type="button"
                    className={cn('export-ep-card', on && 'is-selected')}
                    onClick={() => toggleEp(ep.id)}
                  >
                    <div>
                      <strong>{ep.title}</strong>
                      <span className="muted tiny">第 {ep.order} 集</span>
                    </div>
                    <span className={cn('export-radio', on && 'is-on')} aria-hidden />
                  </button>
                )
              })}
            </div>
          </section>

          <section className="export-col">
            <div className="export-col-head">
              <span>导出内容</span>
            </div>
            <div className="export-content-grid">
              {EXPORT_CONTENT_OPTIONS.map((opt) => {
                const on = content === opt.id
                return (
                  <button
                    key={opt.id}
                    type="button"
                    className={cn('export-chip', on && 'is-selected')}
                    onClick={() => setContent(opt.id)}
                  >
                    <span className={cn('export-radio', on && 'is-on')} aria-hidden />
                    {opt.label}
                  </button>
                )
              })}
            </div>
          </section>

          <section className="export-col export-col--format">
            <div className="export-col-head">
              <span>文件格式</span>
            </div>
            <div className="export-format-list">
              {EXPORT_FORMAT_OPTIONS.map((opt) => {
                const on = format === opt.id
                return (
                  <button
                    key={opt.id}
                    type="button"
                    className={cn('export-format-card', on && 'is-selected')}
                    onClick={() => setFormat(opt.id)}
                  >
                    <div>
                      <strong>{opt.label}</strong>
                      <span className="muted tiny">{opt.hint}</span>
                    </div>
                    <span className={cn('export-radio', on && 'is-on')} aria-hidden />
                  </button>
                )
              })}
            </div>

            <div className="export-settings">
              <div className="export-setting-row">
                <span>剧本格式</span>
                <div className="export-seg">
                  <button
                    type="button"
                    className={scriptFormat === 'hollywood' ? 'is-active' : undefined}
                    onClick={() => setScriptFormat('hollywood')}
                  >
                    好莱坞
                  </button>
                  <button
                    type="button"
                    className={scriptFormat === 'asian' ? 'is-active' : undefined}
                    onClick={() => setScriptFormat('asian')}
                  >
                    亚洲格式
                  </button>
                </div>
              </div>
              <ToggleRow
                label="信纸纹理"
                checked={paperTexture}
                onChange={setPaperTexture}
              />
              <ToggleRow label="页码" checked={pageNumbers} onChange={setPageNumbers} />
              <ToggleRow label="场号" checked={sceneNumbers} onChange={setSceneNumbers} />
            </div>
          </section>
        </div>

        <footer className="export-modal-foot">
          {error ? <p className="export-error">{error}</p> : <span />}
          <button
            type="button"
            className="btn-accent export-submit"
            disabled={busy}
            onClick={() => void handleExport()}
          >
            <Download size={15} />
            {busy ? '导出中…' : '导出'}
          </button>
        </footer>
      </div>
    </div>
  )
}

function ToggleRow({
  label,
  checked,
  onChange,
}: {
  label: string
  checked: boolean
  onChange: (v: boolean) => void
}) {
  return (
    <div className="export-setting-row">
      <span>{label}</span>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        className={cn('export-switch', checked && 'is-on')}
        onClick={() => onChange(!checked)}
      >
        <span className="export-switch-knob" />
      </button>
    </div>
  )
}
