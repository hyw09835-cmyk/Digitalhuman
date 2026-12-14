import { useEditor, EditorContent, type Editor } from '@tiptap/react'
import { useEffect, useRef } from 'react'
import { createScreenplayExtensions } from '@/features/editor/lib/extensions'
import { ElementToolbar } from '@/features/editor/ui/ElementToolbar'
import { SceneHeadingBar } from '@/features/editor/ui/SceneHeadingBar'
import { SmartTypeMenu } from '@/features/editor/ui/SmartTypeMenu'
import { SelectionAiBar } from '@/features/ai/ui/SelectionAiBar'
import { useEditorBridge } from '@/features/editor/model/editor-bridge'
import { useProjectStore } from '@/entities/project/model/store'
import { cn } from '@/shared/lib/cn'
import '@/features/editor/styles/editor.scss'

interface Props {
  injectHtml?: string | null
  injectKey?: number
  onTransform?: (mode: 'rewrite' | 'expand' | 'describe') => void
}

function isAlive(editor: Editor | null): editor is Editor {
  return Boolean(editor && !editor.isDestroyed && editor.view)
}

export function ScreenplayEditor({ injectHtml, injectKey = 0, onTransform }: Props) {
  const format = useProjectStore((s) => s.project.format)
  const layoutMode = useProjectStore((s) => s.project.layoutMode)
  const dimension = useProjectStore((s) => s.dimension)
  const setDimension = useProjectStore((s) => s.setDimension)
  const project = useProjectStore((s) => s.project)
  const activeEpisodeId = useProjectStore((s) => s.activeEpisodeId)
  const pendingSceneJump = useProjectStore((s) => s.pendingSceneJump)
  const clearSceneJump = useProjectStore((s) => s.clearSceneJump)
  const episodeHtml = useProjectStore((s) => {
    const ep = s.episodes.find((e) => e.id === s.activeEpisodeId)
    return ep?.contentHtml || '<p data-type="scene_heading"></p>'
  })
  const updateEpisodeContent = useProjectStore((s) => s.updateEpisodeContent)
  const setEditor = useEditorBridge((s) => s.setEditor)
  const setSelectionText = useEditorBridge((s) => s.setSelectionText)
  const streaming = useEditorBridge((s) => s.streaming)
  const jumpToHeading = useEditorBridge((s) => s.jumpToHeading)
  const streamingRef = useRef(streaming)
  streamingRef.current = streaming

  const saveTimer = useRef<number | null>(null)
  const skipNextUpdate = useRef(false)
  const lastEpisodeRef = useRef(activeEpisodeId)

  const editor = useEditor({
    extensions: createScreenplayExtensions(),
    content: episodeHtml,
    immediatelyRender: false,
    editorProps: {
      attributes: {
        class: 'screenplay-prosemirror',
        spellcheck: 'false',
      },
    },
    onUpdate: ({ editor: ed }) => {
      if (skipNextUpdate.current) {
        skipNextUpdate.current = false
        return
      }
      // Skip autosave churn while AI progressive reveal is running
      if (streamingRef.current) return
      if (saveTimer.current) window.clearTimeout(saveTimer.current)
      saveTimer.current = window.setTimeout(() => {
        if (!isAlive(ed)) return
        updateEpisodeContent({
          text: ed.getText({ blockSeparator: '\n' }),
          json: ed.getJSON() as Record<string, unknown>,
          html: ed.getHTML(),
        })
      }, 250)
    },
    onSelectionUpdate: ({ editor: ed }) => {
      if (!isAlive(ed)) return
      const { from, to } = ed.state.selection
      setSelectionText(from === to ? '' : ed.state.doc.textBetween(from, to, '\n'))
    },
  })

  useEffect(() => {
    setEditor(editor)
    return () => setEditor(null)
  }, [editor, setEditor])

  useEffect(() => {
    if (!isAlive(editor)) return
    if (lastEpisodeRef.current === activeEpisodeId) return
    lastEpisodeRef.current = activeEpisodeId
    skipNextUpdate.current = true
    editor.commands.setContent(episodeHtml, { emitUpdate: false })
  }, [activeEpisodeId, episodeHtml, editor])

  useEffect(() => {
    if (!isAlive(editor) || !injectHtml) return
    skipNextUpdate.current = true
    editor.commands.setContent(injectHtml, { emitUpdate: false })
    updateEpisodeContent({
      text: editor.getText({ blockSeparator: '\n' }),
      json: editor.getJSON() as Record<string, unknown>,
      html: editor.getHTML(),
    })
  }, [injectKey, injectHtml, editor, updateEpisodeContent])

  useEffect(() => {
    if (!pendingSceneJump || !isAlive(editor)) return
    const ok = jumpToHeading(pendingSceneJump)
    if (ok) clearSceneJump()
    else clearSceneJump()
  }, [pendingSceneJump, editor, jumpToHeading, clearSceneJump])

  useEffect(() => {
    return () => {
      if (saveTimer.current) window.clearTimeout(saveTimer.current)
    }
  }, [])

  const showCover = dimension === 'cover'

  return (
    <div className="editor-shell">
      <div className="center-topbar">
        <div className="script-cover-toggle">
          <button
            type="button"
            className={cn(!showCover && 'is-active')}
            onClick={() => setDimension('script')}
          >
            剧本
          </button>
          <button
            type="button"
            className={cn(showCover && 'is-active')}
            onClick={() => setDimension('cover')}
          >
            封面
          </button>
        </div>
      </div>

      {!showCover && <ElementToolbar editor={editor} />}
      {!showCover && <SceneHeadingBar editor={editor} />}
      {!showCover && <SmartTypeMenu editor={editor} />}

      <div className="editor-canvas">
        {showCover ? (
          <div className="cover-page">
            <p className="cover-eyebrow">SCREENPLAY</p>
            <h1>{project.title}</h1>
            <p className="cover-by">written by</p>
            <p className="cover-author">作者</p>
            <div className="cover-meta">
              <span>{project.kind === 'series' ? 'Series' : 'Feature'}</span>
              <span>{project.format === 'asian' ? 'Asian Format' : 'Hollywood Format'}</span>
            </div>
          </div>
        ) : (
          <div
            className={cn(
              'screenplay-page',
              'screenplay-editor',
              format === 'asian' ? 'format-asian' : 'format-hollywood',
              layoutMode === 'paginated' && 'is-paginated',
              layoutMode === 'performance' && 'is-performance',
            )}
          >
            <EditorContent editor={editor} />
          </div>
        )}
      </div>

      {!showCover && onTransform ? <SelectionAiBar onTransform={onTransform} /> : null}

      {!showCover && (
        <p className="editor-hint">
          <kbd>Tab</kbd> 切换元素版式 · <kbd>⌘1-8</kbd> 指定 · <kbd>Enter</kbd> 智能换段 · 右侧可切换好莱坞/亚洲版式
        </p>
      )}
    </div>
  )
}
