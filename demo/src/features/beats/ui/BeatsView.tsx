import { Plus, RefreshCw, Trash2 } from 'lucide-react'
import { createId } from '@/shared/lib/id'
import { deriveBeatsFromScriptAndOutline } from '@/features/beats/lib/derive-beats'
import { useProjectStore } from '@/entities/project/model/store'

export function BeatsView() {
  const episode = useProjectStore((s) => {
    return s.episodes.find((e) => e.id === s.activeEpisodeId) ?? s.episodes[0]!
  })
  const beats = useProjectStore((s) => s.beatsByEpisode[s.activeEpisodeId] || [])
  const setBeats = useProjectStore((s) => s.setBeats)
  const upsertBeat = useProjectStore((s) => s.upsertBeat)
  const removeBeat = useProjectStore((s) => s.removeBeat)
  const requestSceneJump = useProjectStore((s) => s.requestSceneJump)

  return (
    <div className="entity-view">
      <header className="entity-head">
        <div>
          <h2>节拍</h2>
          <p className="muted">
            从大纲或场次派生戏剧节拍（参考 Save the Cat / OpenDraft Beat Board 思路）。
          </p>
        </div>
        <div className="head-actions">
          <button
            type="button"
            className="btn-ghost"
            onClick={() =>
              setBeats(
                episode.id,
                deriveBeatsFromScriptAndOutline(episode.contentText, episode.outline),
              )
            }
          >
            <RefreshCw size={14} />
            从剧本/大纲生成
          </button>
          <button
            type="button"
            className="btn-accent"
            onClick={() =>
              setBeats(episode.id, [
                ...beats,
                {
                  id: createId('beat'),
                  order: beats.length + 1,
                  title: `节拍 ${beats.length + 1}`,
                  summary: '',
                },
              ])
            }
          >
            <Plus size={14} />
            添加
          </button>
        </div>
      </header>

      {beats.length === 0 ? (
        <div className="empty-card">暂无节拍。点「从剧本/大纲生成」或手动添加。</div>
      ) : (
        <div className="beat-list">
          {beats.map((beat) => (
            <article key={beat.id} className="beat-card">
              <header>
                <span className="beat-order">#{beat.order}</span>
                <input
                  className="entity-name"
                  value={beat.title}
                  onChange={(e) => upsertBeat(episode.id, { ...beat, title: e.target.value })}
                />
                <button
                  type="button"
                  className="icon-ghost"
                  onClick={() => removeBeat(episode.id, beat.id)}
                >
                  <Trash2 size={14} />
                </button>
              </header>
              <textarea
                rows={2}
                value={beat.summary}
                placeholder="这一节拍改变了什么…"
                onChange={(e) => upsertBeat(episode.id, { ...beat, summary: e.target.value })}
              />
              {beat.linkedScene && (
                <button
                  type="button"
                  className="linkish"
                  onClick={() => requestSceneJump(beat.linkedScene!)}
                >
                  关联场次：{beat.linkedScene}
                </button>
              )}
            </article>
          ))}
        </div>
      )}
    </div>
  )
}
