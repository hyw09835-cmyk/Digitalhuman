import type { Editor } from '@tiptap/react'
import {
  Bold,
  Heading1,
  Heading2,
  Heading3,
  Italic,
  Minus,
  Pilcrow,
  Quote,
} from 'lucide-react'
import { useEditorState } from '@tiptap/react'
import { cn } from '@/shared/lib/cn'

interface Props {
  editor: Editor | null
}

/** Laper-style outline toolbar: Normal / H1–H3 / Quote / Bold / Italic / Divider */
export function OutlineToolbar({ editor }: Props) {
  const state = useEditorState({
    editor,
    selector: ({ editor: ed }) => {
      if (!ed) {
        return {
          paragraph: true,
          h1: false,
          h2: false,
          h3: false,
          quote: false,
          bold: false,
          italic: false,
        }
      }
      return {
        paragraph: ed.isActive('paragraph'),
        h1: ed.isActive('heading', { level: 1 }),
        h2: ed.isActive('heading', { level: 2 }),
        h3: ed.isActive('heading', { level: 3 }),
        quote: ed.isActive('blockquote'),
        bold: ed.isActive('bold'),
        italic: ed.isActive('italic'),
      }
    },
  })

  if (!editor || !state) return null

  return (
    <div className="outline-toolbar" role="toolbar" aria-label="大纲格式">
      <button
        type="button"
        className={cn('ol-btn', state.paragraph && 'is-active')}
        title="正文"
        onClick={() => editor.chain().focus().setParagraph().run()}
      >
        <Pilcrow size={15} />
        <span>正文</span>
      </button>
      <button
        type="button"
        className={cn('ol-btn', state.h1 && 'is-active')}
        title="标题 1"
        onClick={() => editor.chain().focus().toggleHeading({ level: 1 }).run()}
      >
        <Heading1 size={15} />
        <span>H1</span>
      </button>
      <button
        type="button"
        className={cn('ol-btn', state.h2 && 'is-active')}
        title="标题 2"
        onClick={() => editor.chain().focus().toggleHeading({ level: 2 }).run()}
      >
        <Heading2 size={15} />
        <span>H2</span>
      </button>
      <button
        type="button"
        className={cn('ol-btn', state.h3 && 'is-active')}
        title="标题 3"
        onClick={() => editor.chain().focus().toggleHeading({ level: 3 }).run()}
      >
        <Heading3 size={15} />
        <span>H3</span>
      </button>
      <span className="ol-sep" />
      <button
        type="button"
        className={cn('ol-btn', state.quote && 'is-active')}
        title="引用"
        onClick={() => editor.chain().focus().toggleBlockquote().run()}
      >
        <Quote size={15} />
      </button>
      <button
        type="button"
        className={cn('ol-btn', state.bold && 'is-active')}
        title="粗体"
        onClick={() => editor.chain().focus().toggleBold().run()}
      >
        <Bold size={15} />
      </button>
      <button
        type="button"
        className={cn('ol-btn', state.italic && 'is-active')}
        title="斜体"
        onClick={() => editor.chain().focus().toggleItalic().run()}
      >
        <Italic size={15} />
      </button>
      <button
        type="button"
        className="ol-btn"
        title="分隔线"
        onClick={() => editor.chain().focus().setHorizontalRule().run()}
      >
        <Minus size={15} />
      </button>
    </div>
  )
}
