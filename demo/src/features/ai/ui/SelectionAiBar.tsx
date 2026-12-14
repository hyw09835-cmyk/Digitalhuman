import { useEffect, useState } from 'react'
import { Loader2, Sparkles } from 'lucide-react'
import { useEditorBridge } from '@/features/editor/model/editor-bridge'
import { useAiStore } from '@/features/ai/model/store'
import { cn } from '@/shared/lib/cn'

interface Props {
  onTransform: (mode: 'rewrite' | 'expand' | 'describe') => void
}

interface Pos {
  top: number
  left: number
}

/** Floating AI actions anchored to the current text selection (dialogue/action etc.). */
export function SelectionAiBar({ onTransform }: Props) {
  const selectionText = useEditorBridge((s) => s.selectionText)
  const editor = useEditorBridge((s) => s.editor)
  const busy = useAiStore((s) => s.busy)
  const [pos, setPos] = useState<Pos | null>(null)

  useEffect(() => {
    if (!editor || editor.isDestroyed || !selectionText.trim()) {
      setPos(null)
      return
    }

    const update = () => {
      if (editor.isDestroyed) return
      const { from, to } = editor.state.selection
      if (from === to) {
        setPos(null)
        return
      }
      const start = editor.view.coordsAtPos(from)
      const end = editor.view.coordsAtPos(to)
      const midX = (start.left + end.right) / 2
      const top = Math.min(start.top, end.top) - 44
      setPos({
        top: Math.max(12, top),
        left: midX,
      })
    }

    update()
    editor.on('selectionUpdate', update)
    window.addEventListener('scroll', update, true)
    window.addEventListener('resize', update)
    return () => {
      editor.off('selectionUpdate', update)
      window.removeEventListener('scroll', update, true)
      window.removeEventListener('resize', update)
    }
  }, [editor, selectionText])

  if (!pos || !selectionText.trim()) return null

  return (
    <div
      className={cn('selection-ai-bar', busy && 'is-busy')}
      style={{ top: pos.top, left: pos.left }}
      role="toolbar"
      aria-label="选区 AI 操作"
    >
      <Sparkles size={13} className="selection-ai-icon" />
      <button type="button" disabled={busy} onClick={() => onTransform('rewrite')}>
        改写
      </button>
      <button type="button" disabled={busy} onClick={() => onTransform('expand')}>
        扩写
      </button>
      <button type="button" disabled={busy} onClick={() => onTransform('describe')}>
        描写
      </button>
      {busy && <Loader2 size={13} className="spin" />}
    </div>
  )
}
