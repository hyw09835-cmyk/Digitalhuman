import { useState } from 'react'
import { History, RotateCcw, Trash2 } from 'lucide-react'
import { useProjectStore } from '@/entities/project/model/store'
import { htmlFromGeneratedPlain, useEditorBridge } from '@/features/editor/model/editor-bridge'

export function HistoryView() {
  const createVersion = useProjectStore((s) => s.createVersion)
  const restoreVersion = useProjectStore((s) => s.restoreVersion)
  const removeVersion = useProjectStore((s) => s.removeVersion)
  const listVersions = useProjectStore((s) => s.listVersions)
  const [name, setName] = useState('')
  const [note, setNote] = useState('')
  const [tick, setTick] = useState(0)
  const versions = listVersions()
  // force refresh after mutations
  void tick

  return (
    <div className="entity-view">
      <header className="entity-head">
        <div>
          <h2>
            <History size={18} style={{ verticalAlign: '-3px', marginRight: 6 }} />
            版本历史
          </h2>
          <p className="muted">本地命名快照，可随时回滚。</p>
        </div>
      </header>

      <div className="version-create">
        <input
          value={name}
          placeholder="版本名，如：导入后清理 / 顾问批注前"
          onChange={(e) => setName(e.target.value)}
        />
        <input
          value={note}
          placeholder="备注（可选）"
          onChange={(e) => setNote(e.target.value)}
        />
        <button
          type="button"
          className="btn-accent"
          onClick={() => {
            createVersion(name, note)
            setName('')
            setNote('')
            setTick((n) => n + 1)
          }}
        >
          创建快照
        </button>
      </div>

      {versions.length === 0 ? (
        <div className="empty-card">还没有快照。大改前先命名保存一版。</div>
      ) : (
        <ul className="version-list">
          {versions.map((v) => (
            <li key={v.id} className="version-card">
              <div>
                <strong>{v.name}</strong>
                <p className="muted tiny">
                  {new Date(v.createdAt).toLocaleString('zh-CN')}
                  {v.note ? ` · ${v.note}` : ''}
                </p>
              </div>
              <div className="head-actions">
                <button
                  type="button"
                  className="btn-ghost compact"
                  onClick={() => {
                    const ok = restoreVersion(v.id)
                    if (!ok) return
                    const ep =
                      useProjectStore.getState().episodes.find(
                        (e) => e.id === useProjectStore.getState().activeEpisodeId,
                      ) ?? useProjectStore.getState().episodes[0]
                    const editor = useEditorBridge.getState().editor
                    if (ep && editor && !editor.isDestroyed) {
                      editor.commands.setContent(
                        ep.contentHtml || htmlFromGeneratedPlain(ep.contentText),
                        { emitUpdate: false },
                      )
                    }
                    setTick((n) => n + 1)
                  }}
                >
                  <RotateCcw size={13} />
                  还原
                </button>
                <button
                  type="button"
                  className="icon-ghost"
                  onClick={() => {
                    removeVersion(v.id)
                    setTick((n) => n + 1)
                  }}
                >
                  <Trash2 size={14} />
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
