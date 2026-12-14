import { useMemo, useRef, useState } from 'react'
import { Download, PanelRightClose, PanelRightOpen, Upload } from 'lucide-react'
import { SegmentedControl } from '@/shared/ui/SegmentedControl'
import { useProjectStore } from '@/entities/project/model/store'
import { htmlFromGeneratedPlain, useEditorBridge } from '@/features/editor/model/editor-bridge'
import { useExportUiStore } from '@/features/workspace/model/export-ui'
import type { ProjectKind, ScriptFormat, ScriptLayoutMode } from '@/shared/types/screenplay'

type Tab = 'info' | 'cards'

export function RightInspector() {
  const [tab, setTab] = useState<Tab>('info')
  const [collapsed, setCollapsed] = useState(false)
  const fileRef = useRef<HTMLInputElement>(null)
  const setExportOpen = useExportUiStore((s) => s.setOpen)
  const project = useProjectStore((s) => s.project)
  const stats = useProjectStore((s) => s.stats)
  const characters = useProjectStore((s) => s.characters)
  const locations = useProjectStore((s) => s.locations)
  const episode = useProjectStore((s) => {
    return s.episodes.find((e) => e.id === s.activeEpisodeId) ?? s.episodes[0]!
  })
  const shotCount = useProjectStore(
    (s) => (s.shotsByEpisode[s.activeEpisodeId] || []).length,
  )
  const beatCount = useProjectStore(
    (s) => (s.beatsByEpisode[s.activeEpisodeId] || []).length,
  )
  const dirty = useProjectStore((s) => s.dirty)
  const lastSavedAt = useProjectStore((s) => s.lastSavedAt)
  const setFormat = useProjectStore((s) => s.setFormat)
  const setLayoutMode = useProjectStore((s) => s.setLayoutMode)
  const setKind = useProjectStore((s) => s.setKind)
  const requestSceneJump = useProjectStore((s) => s.requestSceneJump)
  const setDimension = useProjectStore((s) => s.setDimension)
  const importFountain = useProjectStore((s) => s.importFountain)

  const sceneCards = useMemo(() => {
    return [...episode.contentText.matchAll(/^(?:INT\.|EXT\.|内景|外景|内\/外)[^\n]*/gim)]
      .slice(0, 8)
      .map((m, i) => ({ index: i + 1, heading: m[0]!.trim() }))
  }, [episode.contentText])

  if (collapsed) {
    return (
      <aside className="right-inspector is-collapsed">
        <button
          type="button"
          className="inspector-icon-btn"
          title="展开右侧栏"
          aria-label="展开右侧栏"
          onClick={() => setCollapsed(false)}
        >
          <PanelRightOpen size={16} />
        </button>
      </aside>
    )
  }

  return (
    <aside className="right-inspector">
      <div className="inspector-top">
        <div className="inspector-tabs">
          {(
            [
              ['info', '信息'],
              ['cards', '卡片'],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              className={tab === id ? 'is-active' : undefined}
              onClick={() => setTab(id)}
            >
              {label}
            </button>
          ))}
        </div>
        <div className="inspector-actions">
          <button
            type="button"
            className="inspector-icon-btn"
            title="导入剧本"
            aria-label="导入剧本"
            onClick={() => fileRef.current?.click()}
          >
            <Upload size={15} />
          </button>
          <button
            type="button"
            className="inspector-icon-btn"
            title="导出"
            aria-label="导出"
            onClick={() => setExportOpen(true)}
          >
            <Download size={15} />
          </button>
          <button
            type="button"
            className="inspector-icon-btn"
            title="收起右侧栏"
            aria-label="收起右侧栏"
            onClick={() => setCollapsed(true)}
          >
            <PanelRightClose size={15} />
          </button>
          <input
            ref={fileRef}
            type="file"
            accept=".fountain,.txt,text/plain"
            hidden
            onChange={async (e) => {
              const file = e.target.files?.[0]
              e.target.value = ''
              if (!file) return
              const text = await file.text()
              importFountain(text)
              const html = htmlFromGeneratedPlain(text)
              const editor = useEditorBridge.getState().editor
              if (editor && !editor.isDestroyed) {
                editor.commands.setContent(html, { emitUpdate: true })
              }
            }}
          />
        </div>
      </div>

      {tab === 'info' && (
        <div className="inspector-stack">
          <section className="inspector-block">
            <h4>状态</h4>
            <div className="collab-row">
              <span className="avatar mono">我</span>
              <div className="collab-meta">
                <strong>本地编辑</strong>
                <span className="muted">
                  {dirty
                    ? '未保存更改…'
                    : lastSavedAt
                      ? `已保存 ${new Date(lastSavedAt).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })}`
                      : '尚未保存'}
                </span>
              </div>
            </div>
          </section>

          <section className="inspector-block">
            <h4>剧本模式</h4>
            <SegmentedControl<ScriptLayoutMode>
              value={
                project.layoutMode === 'performance' ||
                project.layoutMode === 'paginated' ||
                project.layoutMode === 'flow'
                  ? project.layoutMode
                  : 'flow'
              }
              onChange={setLayoutMode}
              options={[
                { value: 'flow', label: '纵览' },
                { value: 'paginated', label: '分页' },
                { value: 'performance', label: '性能' },
              ]}
            />
          </section>

          <section className="inspector-block">
            <h4>剧本格式</h4>
            <SegmentedControl<ScriptFormat>
              value={project.format}
              onChange={setFormat}
              options={[
                { value: 'hollywood', label: '好莱坞' },
                { value: 'asian', label: '亚洲' },
              ]}
            />
          </section>

          <section className="inspector-block">
            <h4>项目类型</h4>
            <SegmentedControl<ProjectKind>
              value={project.kind}
              onChange={setKind}
              options={[
                { value: 'movie', label: '电影' },
                { value: 'series', label: '剧集' },
              ]}
            />
          </section>

          <section className="inspector-block stats-block">
            <h4>剧本数据</h4>
            <ul className="stat-list">
              <li>
                <span>场次数</span>
                <strong>{stats.scenes}</strong>
              </li>
              <li>
                <span>字数</span>
                <strong>{stats.words}</strong>
              </li>
              <li>
                <span>角色数</span>
                <strong>{Math.max(stats.characters, characters.length)}</strong>
              </li>
              <li>
                <span>地点数</span>
                <strong>{Math.max(stats.locations, locations.length)}</strong>
              </li>
              <li>
                <span>节拍数</span>
                <strong>{Math.max(stats.beats, beatCount)}</strong>
              </li>
              <li>
                <span>分镜数</span>
                <strong>{shotCount}</strong>
              </li>
            </ul>
          </section>
        </div>
      )}

      {tab === 'cards' && (
        <section className="inspector-block">
          <h4>场次卡片</h4>
          {sceneCards.length === 0 ? (
            <p className="muted tiny">暂无场次。写剧本后会出现。</p>
          ) : (
            <div className="mini-cards">
              {sceneCards.map((sc) => (
                <button
                  key={sc.heading}
                  type="button"
                  className="mini-card clickable"
                  onClick={() => requestSceneJump(sc.heading)}
                >
                  SC {String(sc.index).padStart(2, '0')} · {sc.heading}
                </button>
              ))}
            </div>
          )}

          <h4 className="inspector-subhead">角色卡片</h4>
          {characters.length === 0 ? (
            <p className="muted tiny">暂无角色。</p>
          ) : (
            <div className="mini-cards">
              {characters.slice(0, 8).map((c) => (
                <button
                  key={c.id}
                  type="button"
                  className="mini-card clickable"
                  onClick={() => setDimension('characters')}
                >
                  <strong>{c.name}</strong>
                  <span className="muted"> {c.role || '未标注职能'}</span>
                </button>
              ))}
            </div>
          )}
        </section>
      )}
    </aside>
  )
}
