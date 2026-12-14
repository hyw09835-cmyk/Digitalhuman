import { MessageSquare, Plus, Trash2, UserRound, LayoutGrid } from 'lucide-react'
import { useProjectStore } from '@/entities/project/model/store'
import { characterStatsFromScript } from '@/features/editor/lib/character-stats'

export function CharactersView() {
  const characters = useProjectStore((s) => s.characters)
  const addCharacter = useProjectStore((s) => s.addCharacter)
  const upsertCharacter = useProjectStore((s) => s.upsertCharacter)
  const removeCharacter = useProjectStore((s) => s.removeCharacter)
  const scriptText = useProjectStore((s) => {
    const ep = s.episodes.find((e) => e.id === s.activeEpisodeId) ?? s.episodes[0]!
    return ep.contentText
  })

  return (
    <div className="entity-view">
      <header className="entity-head">
        <div>
          <h2>角色</h2>
          <p className="muted">
            项目级共享。角色名从对白 cue 派生；场次/对白数由剧本实时统计（Laper 同源逻辑）。
          </p>
        </div>
        <button type="button" className="btn-accent" onClick={addCharacter}>
          <Plus size={14} />
          添加角色
        </button>
      </header>

      {characters.length === 0 ? (
        <div className="empty-card">暂无角色。在剧本中写角色名，或手动添加。</div>
      ) : (
        <div className="entity-grid character-grid">
          {characters.map((c) => {
            const stats = characterStatsFromScript(c.name, scriptText)
            const meta = [c.gender, c.age ? `${c.age} 岁` : '', c.profession || c.role]
              .filter(Boolean)
              .join(' · ')
            return (
              <article key={c.id} className="entity-card character-card">
                <div className="char-avatar" aria-hidden>
                  <UserRound size={36} strokeWidth={1.5} />
                </div>
                <header>
                  <input
                    className="entity-name"
                    value={c.name}
                    onChange={(e) =>
                      upsertCharacter({ ...c, name: e.target.value, derived: false })
                    }
                  />
                  <button
                    type="button"
                    className="icon-ghost"
                    onClick={() => removeCharacter(c.id)}
                  >
                    <Trash2 size={14} />
                  </button>
                </header>
                <p className="char-meta muted tiny">{meta || '补全性别 / 年龄 / 职业'}</p>
                <div className="char-badges">
                  <span>
                    <LayoutGrid size={12} />
                    {stats.scenes} scenes
                  </span>
                  <span>
                    <MessageSquare size={12} />
                    {stats.lines} lines
                  </span>
                </div>
                <div className="char-fields">
                  <label>
                    性别
                    <input
                      value={c.gender || ''}
                      placeholder="男 / 女 / …"
                      onChange={(e) =>
                        upsertCharacter({ ...c, gender: e.target.value, derived: false })
                      }
                    />
                  </label>
                  <label>
                    年龄
                    <input
                      value={c.age || ''}
                      placeholder="如 42"
                      onChange={(e) =>
                        upsertCharacter({ ...c, age: e.target.value, derived: false })
                      }
                    />
                  </label>
                  <label className="span-2">
                    职业 / 职能
                    <input
                      value={c.profession || c.role}
                      placeholder="主角 / 教授 / …"
                      onChange={(e) =>
                        upsertCharacter({
                          ...c,
                          profession: e.target.value,
                          role: e.target.value,
                          derived: false,
                        })
                      }
                    />
                  </label>
                </div>
                <label>
                  小传
                  <textarea
                    rows={3}
                    value={c.bio}
                    placeholder="欲望、弱点、关系…"
                    onChange={(e) =>
                      upsertCharacter({ ...c, bio: e.target.value, derived: false })
                    }
                  />
                </label>
                {c.derived && <span className="tag">由剧本派生</span>}
              </article>
            )
          })}
        </div>
      )}
    </div>
  )
}
