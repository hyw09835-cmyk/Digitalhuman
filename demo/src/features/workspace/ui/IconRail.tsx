import { Settings, Sparkles } from 'lucide-react'
import { useAiStore } from '@/features/ai/model/store'

/** Slim brand + settings rail — no dead navigation stubs. */
export function IconRail() {
  const setSettingsOpen = useAiStore((s) => s.setSettingsOpen)
  const setOpen = useAiStore((s) => s.setOpen)

  return (
    <aside className="icon-rail" aria-label="主导航">
      <div className="rail-brand" title="剧本工作室">
        <Sparkles size={18} strokeWidth={2.4} />
      </div>
      <div className="rail-footer">
        <button
          type="button"
          className="rail-btn"
          title="AI 设置"
          aria-label="AI 设置"
          onClick={() => {
            setOpen(true)
            setSettingsOpen(true)
          }}
        >
          <Settings size={18} strokeWidth={1.9} />
        </button>
      </div>
    </aside>
  )
}
