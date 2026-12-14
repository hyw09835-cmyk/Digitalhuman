import { useEffect, useRef, useState } from 'react'
import { MoreHorizontal } from 'lucide-react'
import { useProjectStore } from '@/entities/project/model/store'
import { cn } from '@/shared/lib/cn'

interface MenuState {
  episodeId: string
  x: number
  y: number
}

export function EpisodeList() {
  const episodes = useProjectStore((s) => s.episodes)
  const activeEpisodeId = useProjectStore((s) => s.activeEpisodeId)
  const setActiveEpisode = useProjectStore((s) => s.setActiveEpisode)
  const renameEpisode = useProjectStore((s) => s.renameEpisode)
  const removeEpisode = useProjectStore((s) => s.removeEpisode)

  const [menu, setMenu] = useState<MenuState | null>(null)
  const [renamingId, setRenamingId] = useState<string | null>(null)
  const [renameValue, setRenameValue] = useState('')
  const menuRef = useRef<HTMLDivElement>(null)
  const renameRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (!menu) return
    const onDown = (e: MouseEvent) => {
      if (menuRef.current?.contains(e.target as Node)) return
      setMenu(null)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMenu(null)
    }
    window.addEventListener('mousedown', onDown)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('mousedown', onDown)
      window.removeEventListener('keydown', onKey)
    }
  }, [menu])

  useEffect(() => {
    if (renamingId) renameRef.current?.focus()
  }, [renamingId])

  const openMenu = (episodeId: string, clientX: number, clientY: number) => {
    const pad = 8
    const width = 148
    const height = 84
    const x = Math.min(clientX, window.innerWidth - width - pad)
    const y = Math.min(clientY, window.innerHeight - height - pad)
    setMenu({ episodeId, x, y })
  }

  const commitRename = () => {
    if (!renamingId) return
    const title = renameValue.trim()
    if (title) renameEpisode(renamingId, title)
    setRenamingId(null)
  }

  return (
    <>
      <ul className="episode-list">
        {episodes.map((ep) => (
          <li key={ep.id} className="episode-row">
            {renamingId === ep.id ? (
              <div className="episode-rename">
                <span className="ep-id">Ep {ep.order}</span>
                <input
                  ref={renameRef}
                  value={renameValue}
                  onChange={(e) => setRenameValue(e.target.value)}
                  onBlur={commitRename}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') commitRename()
                    if (e.key === 'Escape') setRenamingId(null)
                  }}
                  aria-label="重命名分集"
                />
              </div>
            ) : (
              <button
                type="button"
                className={cn('episode-item', ep.id === activeEpisodeId && 'is-active')}
                onClick={() => setActiveEpisode(ep.id)}
                onContextMenu={(e) => {
                  e.preventDefault()
                  setActiveEpisode(ep.id)
                  openMenu(ep.id, e.clientX, e.clientY)
                }}
              >
                <span className="ep-id">Ep {ep.order}</span>
                <span className="ep-title">{ep.title}</span>
                <span
                  className="ep-more"
                  role="button"
                  tabIndex={0}
                  aria-label="分集菜单"
                  onClick={(e) => {
                    e.stopPropagation()
                    setActiveEpisode(ep.id)
                    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect()
                    openMenu(ep.id, rect.right, rect.bottom + 4)
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault()
                      e.stopPropagation()
                      const rect = (e.currentTarget as HTMLElement).getBoundingClientRect()
                      openMenu(ep.id, rect.right, rect.bottom + 4)
                    }
                  }}
                >
                  <MoreHorizontal size={14} />
                </span>
              </button>
            )}
          </li>
        ))}
      </ul>

      {menu && (
        <div
          ref={menuRef}
          className="episode-menu"
          style={{ left: menu.x, top: menu.y }}
          role="menu"
        >
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              const ep = episodes.find((e) => e.id === menu.episodeId)
              setRenameValue(ep?.title || '')
              setRenamingId(menu.episodeId)
              setMenu(null)
            }}
          >
            重命名
          </button>
          <button
            type="button"
            role="menuitem"
            className="danger"
            disabled={episodes.length <= 1}
            onClick={() => {
              removeEpisode(menu.episodeId)
              setMenu(null)
            }}
          >
            删除
          </button>
        </div>
      )}
    </>
  )
}
