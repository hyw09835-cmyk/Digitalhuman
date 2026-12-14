import { useEffect, useRef } from 'react'
import { EditorContent, useEditor } from '@tiptap/react'
import StarterKit from '@tiptap/starter-kit'
import Placeholder from '@tiptap/extension-placeholder'
import { useProjectStore } from '@/entities/project/model/store'
import { outlineToHtml } from '@/features/outline/lib/outline-html'
import { OutlineToolbar } from '@/features/outline/ui/OutlineToolbar'

export function OutlineView() {
  const episode = useProjectStore((s) => {
    return s.episodes.find((e) => e.id === s.activeEpisodeId) ?? s.episodes[0]!
  })
  const project = useProjectStore((s) => s.project)
  const setOutline = useProjectStore((s) => s.setOutline)
  const syncOutlineFromScript = useProjectStore((s) => s.syncOutlineFromScript)
  const outlineAutoSync = useProjectStore((s) => s.outlineAutoSync)
  const setOutlineAutoSync = useProjectStore((s) => s.setOutlineAutoSync)

  const skipUpdate = useRef(false)
  const lastEp = useRef(episode.id)
  const saveTimer = useRef<number | null>(null)

  const editor = useEditor({
    extensions: [
      StarterKit.configure({
        heading: { levels: [1, 2, 3] },
        codeBlock: false,
        code: false,
      }),
      Placeholder.configure({
        placeholder: '写出场次意图、转折与因果推进… 使用工具栏设置标题层级',
      }),
    ],
    content: outlineToHtml(episode.outline),
    immediatelyRender: false,
    editorProps: {
      attributes: { class: 'outline-prosemirror', spellcheck: 'false' },
    },
    onUpdate: ({ editor: ed }) => {
      if (skipUpdate.current) {
        skipUpdate.current = false
        return
      }
      if (saveTimer.current) window.clearTimeout(saveTimer.current)
      saveTimer.current = window.setTimeout(() => {
        setOutline(ed.getHTML())
      }, 220)
    },
  })

  useEffect(() => {
    if (!editor || editor.isDestroyed) return
    if (lastEp.current === episode.id) return
    lastEp.current = episode.id
    skipUpdate.current = true
    editor.commands.setContent(outlineToHtml(episode.outline), { emitUpdate: false })
  }, [episode.id, episode.outline, editor])

  // External sync (from script) updates store; reflect into editor when not focused
  useEffect(() => {
    if (!editor || editor.isDestroyed) return
    if (editor.isFocused) return
    const current = editor.getHTML()
    const next = outlineToHtml(episode.outline)
    if (current === next) return
    skipUpdate.current = true
    editor.commands.setContent(next, { emitUpdate: false })
  }, [episode.outline, editor])

  const today = new Date().toLocaleDateString('zh-CN', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  })

  return (
    <div className="outline-view">
      <header className="entity-head">
        <div>
          <h2>{episode.title} · 大纲</h2>
          <p className="muted">
            Markdown 结构契约：场次意图与因果推进。不替代剧本正文（参考 Laper Outline）。
          </p>
        </div>
        <div className="head-actions">
          <label className="check-row compact">
            <input
              type="checkbox"
              checked={outlineAutoSync}
              onChange={(e) => setOutlineAutoSync(e.target.checked)}
            />
            自动同步
          </label>
          <button type="button" className="btn-ghost" onClick={syncOutlineFromScript}>
            从剧本同步
          </button>
        </div>
      </header>

      <OutlineToolbar editor={editor} />

      <div className="outline-paper">
        <div className="outline-paper-meta">
          <strong>{project.title || '未命名项目'}</strong>
          <span>{today}</span>
        </div>
        <EditorContent editor={editor} />
      </div>
    </div>
  )
}
