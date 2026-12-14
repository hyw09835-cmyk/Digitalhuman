import type { Editor } from '@tiptap/react'
import {
  Captions,
  Clapperboard,
  MessageSquareText,
  StickyNote,
  Theater,
  UserRound,
  ArrowRightLeft,
  Parentheses,
} from 'lucide-react'
import { useEditorState } from '@tiptap/react'
import { ELEMENT_META } from '@/features/editor/model/element-types'
import { cn } from '@/shared/lib/cn'
import type { ScreenplayElementType } from '@/shared/types/screenplay'

const ICONS: Record<ScreenplayElementType, typeof Clapperboard> = {
  scene_heading: Clapperboard,
  action: Theater,
  character: UserRound,
  parenthetical: Parentheses,
  dialogue: MessageSquareText,
  transition: ArrowRightLeft,
  note: StickyNote,
  subtitle: Captions,
}

interface Props {
  editor: Editor | null
}

/** Element type picker — each button maps to a concrete page layout (Trelby/KIT). */
export function ElementToolbar({ editor }: Props) {
  const active =
    useEditorState({
      editor,
      selector: ({ editor: ed }) => {
        if (!ed) return 'action' as ScreenplayElementType
        return (ed.getAttributes('paragraph')['data-type'] as ScreenplayElementType) || 'action'
      },
    }) ?? ('action' as ScreenplayElementType)

  const setType = (type: ScreenplayElementType) => {
    // Applies data-type + auto-format (caps / parentheses / transition colon)
    editor?.chain().focus().setScreenplayType(type).run()
  }

  return (
    <div className="element-toolbar" role="toolbar" aria-label="剧本元素版式">
      {ELEMENT_META.map((item, idx) => {
        const Icon = ICONS[item.type]
        return (
          <button
            key={item.type}
            type="button"
            title={`${item.label} · ${item.tip} · ⌘${idx + 1}`}
            className={cn('el-btn', active === item.type && 'is-active')}
            aria-pressed={active === item.type}
            onClick={() => setType(item.type)}
          >
            <Icon size={15} strokeWidth={1.9} />
            <span>{item.shortLabel}</span>
          </button>
        )
      })}
    </div>
  )
}
