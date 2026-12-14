import { Plus, RefreshCw, Trash2 } from 'lucide-react'
import { createId } from '@/shared/lib/id'
import { useProjectStore } from '@/entities/project/model/store'

export function StoryboardView() {
  const episodeId = useProjectStore((s) => s.activeEpisodeId)
  const shots = useProjectStore((s) => s.shotsByEpisode[s.activeEpisodeId] || [])
  const setShots = useProjectStore((s) => s.setShots)
  const upsertShot = useProjectStore((s) => s.upsertShot)
  const removeShot = useProjectStore((s) => s.removeShot)
  const rebuildShotsFromScript = useProjectStore((s) => s.rebuildShotsFromScript)
  const requestSceneJump = useProjectStore((s) => s.requestSceneJump)

  return (
    <div className="storyboard-view">
      <header className="entity-head">
        <div>
          <h2>分镜</h2>
          <p className="muted">
            文本分镜入库并与剧本场次联动（参考 OpenDraft / Proscenium 的 shot list，不含视频生成）。
          </p>
        </div>
        <div className="head-actions">
          <button type="button" className="btn-ghost" onClick={rebuildShotsFromScript}>
            <RefreshCw size={14} />
            从剧本重建
          </button>
          <button
            type="button"
            className="btn-accent"
            onClick={() =>
              setShots(episodeId, [
                ...shots,
                {
                  id: createId('shot'),
                  sceneHeading: '内景 · 未命名地点 · 日',
                  description: '',
                  camera: '中景',
                },
              ])
            }
          >
            <Plus size={14} />
            添加镜头
          </button>
        </div>
      </header>

      {shots.length === 0 ? (
        <div className="empty-card">暂无分镜。先写场次标题，或点「从剧本重建」。</div>
      ) : (
        <div className="shot-grid">
          {shots.map((shot, idx) => (
            <article key={shot.id} className="shot-card">
              <header>
                <button
                  type="button"
                  className="shot-no linkish"
                  onClick={() => requestSceneJump(shot.sceneHeading)}
                  title="跳到剧本场次"
                >
                  SHOT {String(idx + 1).padStart(2, '0')}
                </button>
                <button
                  type="button"
                  className="icon-ghost"
                  onClick={() => removeShot(episodeId, shot.id)}
                >
                  <Trash2 size={14} />
                </button>
              </header>
              <input
                value={shot.sceneHeading}
                onChange={(e) => upsertShot(episodeId, { ...shot, sceneHeading: e.target.value })}
              />
              <input
                value={shot.camera}
                placeholder="景别 / 运镜"
                onChange={(e) => upsertShot(episodeId, { ...shot, camera: e.target.value })}
              />
              <textarea
                rows={3}
                value={shot.description}
                placeholder="镜头内容、动作、戏剧目的…"
                onChange={(e) => upsertShot(episodeId, { ...shot, description: e.target.value })}
              />
            </article>
          ))}
        </div>
      )}
    </div>
  )
}
