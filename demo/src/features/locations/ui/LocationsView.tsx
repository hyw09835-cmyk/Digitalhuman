import { MapPin } from 'lucide-react'
import { useProjectStore } from '@/entities/project/model/store'
import { locationSceneCount } from '@/features/editor/lib/character-stats'

export function LocationsView() {
  const locations = useProjectStore((s) => s.locations)
  const upsertLocation = useProjectStore((s) => s.upsertLocation)
  const removeLocation = useProjectStore((s) => s.removeLocation)
  const scriptText = useProjectStore((s) => {
    const ep = s.episodes.find((e) => e.id === s.activeEpisodeId) ?? s.episodes[0]!
    return ep.contentText
  })

  return (
    <div className="entity-view">
      <header className="entity-head">
        <div>
          <h2>地点</h2>
          <p className="muted">从场次标题自动派生；可补充制作备注。场次数随剧本更新。</p>
        </div>
      </header>

      {locations.length === 0 ? (
        <div className="empty-card">暂无地点。在剧本写入「内景 · 地点 · 日」后会出现。</div>
      ) : (
        <div className="entity-grid">
          {locations.map((loc) => {
            const scenes = locationSceneCount(loc.name, scriptText)
            return (
              <article key={loc.id} className="entity-card location-card">
                <div className="loc-icon" aria-hidden>
                  <MapPin size={22} strokeWidth={1.6} />
                </div>
                <header>
                  <input
                    className="entity-name"
                    value={loc.name}
                    onChange={(e) =>
                      upsertLocation({ ...loc, name: e.target.value, derived: false })
                    }
                  />
                  <button
                    type="button"
                    className="icon-ghost"
                    onClick={() => removeLocation(loc.id)}
                  >
                    删除
                  </button>
                </header>
                <div className="char-badges">
                  <span>{scenes} scenes</span>
                </div>
                <label>
                  备注
                  <textarea
                    rows={3}
                    value={loc.notes}
                    placeholder="空间特点、连续性注意…"
                    onChange={(e) =>
                      upsertLocation({ ...loc, notes: e.target.value, derived: false })
                    }
                  />
                </label>
                {loc.derived && <span className="tag">由剧本派生</span>}
              </article>
            )
          })}
        </div>
      )}
    </div>
  )
}
