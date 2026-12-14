import {
  Clapperboard,
  FileText,
  Film,
  Globe2,
  History,
  ListTree,
  MapPin,
  Plus,
  Sparkle,
  Users,
} from 'lucide-react'
import { EpisodeList } from '@/features/workspace/ui/EpisodeList'
import { ProjectIoBar } from '@/features/workspace/ui/ProjectIoBar'
import { useAiStore } from '@/features/ai/model/store'
import { useProjectStore } from '@/entities/project/model/store'
import { cn } from '@/shared/lib/cn'
import type { WorkspaceDimension } from '@/shared/types/screenplay'

/** Match reference primary path: Script / Outline / Storyboard / Scenes */
const PRIMARY_DIMS: Array<{
  id: WorkspaceDimension
  label: string
  icon: typeof FileText
}> = [
  { id: 'script', label: '剧本', icon: FileText },
  { id: 'outline', label: '大纲', icon: ListTree },
  { id: 'storyboard', label: '分镜', icon: Film },
  { id: 'scenes', label: '场次', icon: Clapperboard },
]

const MORE_DIMS: Array<{
  id: WorkspaceDimension
  label: string
  icon: typeof FileText
}> = [
  { id: 'beats', label: '节拍', icon: Sparkle },
  { id: 'characters', label: '角色', icon: Users },
  { id: 'locations', label: '地点', icon: MapPin },
  { id: 'worldview', label: '世界观', icon: Globe2 },
  { id: 'history', label: '版本', icon: History },
]

interface Props {
  onTransform: (mode: 'rewrite' | 'expand' | 'describe') => void
}

export function ProjectPanel({ onTransform }: Props) {
  const project = useProjectStore((s) => s.project)
  const dimension = useProjectStore((s) => s.dimension)
  const setDimension = useProjectStore((s) => s.setDimension)
  const addEpisode = useProjectStore((s) => s.addEpisode)
  const setTitle = useProjectStore((s) => s.setTitle)
  const busy = useAiStore((s) => s.busy)
  const configured = useAiStore((s) => s.configured)
  const setOpen = useAiStore((s) => s.setOpen)
  const setSettingsOpen = useAiStore((s) => s.setSettingsOpen)

  return (
    <aside className="project-panel">
      <div className="panel-head">
        <input
          className="project-title-input"
          value={project.title}
          onChange={(e) => setTitle(e.target.value)}
          aria-label="项目标题"
        />
        <ProjectIoBar />
      </div>

      <section className="panel-section panel-section--eps">
        <button type="button" className="add-episode-btn" onClick={addEpisode}>
          <Plus size={14} />
          添加分集
        </button>
        <EpisodeList />
      </section>

      <section className="panel-section">
        <div className="dim-list">
          {PRIMARY_DIMS.map((d) => {
            const Icon = d.icon
            return (
              <button
                key={d.id}
                type="button"
                className={cn('dim-row', dimension === d.id && 'is-active')}
                onClick={() => setDimension(d.id)}
              >
                <Icon size={16} strokeWidth={1.9} />
                {d.label}
              </button>
            )
          })}
        </div>
      </section>

      <section className="panel-section panel-section--more">
        <h3>更多</h3>
        <div className="dim-list compact">
          {MORE_DIMS.map((d) => {
            const Icon = d.icon
            return (
              <button
                key={d.id}
                type="button"
                className={cn('dim-row', dimension === d.id && 'is-active')}
                onClick={() => setDimension(d.id)}
              >
                <Icon size={15} strokeWidth={1.9} />
                {d.label}
              </button>
            )
          })}
        </div>
      </section>

      <section className="panel-section">
        <h3>AI 写作</h3>
        <button
          type="button"
          className={cn('config-hint', configured ? 'is-ok' : 'is-warn')}
          onClick={() => {
            setOpen(true)
            setSettingsOpen(true)
          }}
        >
          {configured ? 'AI 已就绪' : '配置 API Key 后可用'}
        </button>
        <div className="ai-tools">
          <button type="button" disabled={busy} onClick={() => onTransform('rewrite')}>
            改写
          </button>
          <button type="button" disabled={busy} onClick={() => onTransform('expand')}>
            扩写
          </button>
          <button type="button" disabled={busy} onClick={() => onTransform('describe')}>
            描写
          </button>
        </div>
      </section>
    </aside>
  )
}
