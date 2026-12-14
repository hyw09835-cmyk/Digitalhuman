import { Extension, Node, mergeAttributes } from '@tiptap/core'
import type { Editor } from '@tiptap/core'
import { TextSelection } from '@tiptap/pm/state'
import Placeholder from '@tiptap/extension-placeholder'
import StarterKit from '@tiptap/starter-kit'
import type { ScreenplayElementType } from '@/shared/types/screenplay'
import { ELEMENT_META, ENTER_NEXT, nextOnTab } from '@/features/editor/model/element-types'
import { autoFormatLine } from '@/features/editor/lib/smarttype'
import { SceneCastExtension } from '@/features/editor/lib/scene-cast-extension'

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    screenplayBlock: {
      setScreenplayType: (type: ScreenplayElementType) => ReturnType
      replaceSelectionText: (text: string) => ReturnType
    }
  }
}

export const TYPE_ATTR = 'data-type'

export function readType(editor: Editor): ScreenplayElementType {
  const attrs = editor.getAttributes('paragraph')
  return (attrs[TYPE_ATTR] as ScreenplayElementType) || 'action'
}

function formatCurrentBlock(editor: Editor) {
  const type = readType(editor)
  const { $from } = editor.state.selection
  const text = $from.parent.textContent
  const next = autoFormatLine(type, text)
  if (next === text) return
  const from = $from.start()
  const to = $from.end()
  editor
    .chain()
    .focus()
    .insertContentAt({ from, to }, next)
    .setTextSelection($from.start() + next.length)
    .run()
}

export const ScreenplayParagraph = Node.create({
  name: 'paragraph',
  priority: 1000,
  group: 'block',
  content: 'inline*',
  defining: true,

  addAttributes() {
    return {
      [TYPE_ATTR]: {
        default: 'action',
        parseHTML: (element) =>
          element.getAttribute(TYPE_ATTR) || element.getAttribute('data-type') || 'action',
        renderHTML: (attributes) => ({
          [TYPE_ATTR]: attributes[TYPE_ATTR] || 'action',
          class: `sp-block sp-${attributes[TYPE_ATTR] || 'action'}`,
        }),
      },
    }
  },

  parseHTML() {
    return [{ tag: 'p' }]
  },

  renderHTML({ HTMLAttributes }) {
    return ['p', mergeAttributes(HTMLAttributes), 0]
  },

  addCommands() {
    return {
      setScreenplayType:
        (type: ScreenplayElementType) =>
        ({ editor, tr, state, dispatch }) => {
          const { $from } = state.selection
          const pos = $from.before()
          const node = $from.parent
          if (node.type.name !== 'paragraph') return false

          const text = node.textContent
          const formatted = autoFormatLine(type, text)
          let nextTr = tr.setNodeMarkup(pos, undefined, {
            ...node.attrs,
            [TYPE_ATTR]: type,
          })

          // Trelby / KIT-style: switching element type immediately applies text rules
          // (caps, parentheses, transition colon) for the current block.
          if (formatted !== text) {
            const from = $from.start()
            const to = $from.end()
            nextTr = nextTr.insertText(formatted, from, to)
            const caret = Math.min(from + formatted.length, nextTr.doc.content.size)
            nextTr = nextTr.setSelection(TextSelection.create(nextTr.doc, caret))
          }

          if (dispatch) dispatch(nextTr)
          editor.view.focus()
          return true
        },
      replaceSelectionText:
        (text: string) =>
        ({ tr, state, dispatch }) => {
          const { from, to } = state.selection
          if (from === to) return false
          if (dispatch) {
            dispatch(tr.insertText(text, from, to))
          }
          return true
        },
    }
  },
})

export const ScreenplayKeymap = Extension.create({
  name: 'screenplayKeymap',
  priority: 1000,

  addKeyboardShortcuts() {
    const numberShortcuts: Record<string, () => boolean> = {}
    ELEMENT_META.forEach((item, idx) => {
      const n = idx + 1
      if (n > 8) return
      const run = () => {
        const editor = this.editor
        return editor.chain().focus().setScreenplayType(item.type).run()
      }
      numberShortcuts[`Mod-${n}`] = run
      numberShortcuts[`Ctrl-${n}`] = run
    })

    return {
      ...numberShortcuts,
      Enter: ({ editor }) => {
        const { $from } = editor.state.selection
        const isEmpty = $from.parent.textContent.trim() === ''
        const type = readType(editor)

        if (!isEmpty) {
          formatCurrentBlock(editor)
        }

        // empty line: cycle toward action (element picker UX simplified)
        if (isEmpty && type !== 'action') {
          return editor.commands.updateAttributes('paragraph', { [TYPE_ATTR]: 'action' })
        }

        const next = ENTER_NEXT[type]
        return (
          editor.commands.splitBlock({ keepMarks: false }) &&
          editor.commands.updateAttributes('paragraph', { [TYPE_ATTR]: next })
        )
      },
      Tab: ({ editor }) => {
        // SmartType UI may intercept; fallback cycles + applies format (Trelby-style)
        const type = readType(editor)
        return editor.commands.setScreenplayType(nextOnTab(type, false))
      },
      'Shift-Tab': ({ editor }) => {
        const type = readType(editor)
        return editor.commands.setScreenplayType(nextOnTab(type, true))
      },
    }
  },
})

export function createScreenplayExtensions() {
  return [
    StarterKit.configure({
      heading: false,
      blockquote: false,
      codeBlock: false,
      horizontalRule: false,
      bulletList: false,
      orderedList: false,
      listItem: false,
      paragraph: false,
    }),
    ScreenplayParagraph,
    ScreenplayKeymap,
    SceneCastExtension,
    Placeholder.configure({
      placeholder: ({ node }) => {
        const type = (node.attrs[TYPE_ATTR] as ScreenplayElementType) || 'action'
        if (type === 'scene_heading') return '内/外  ·  地点名称  ·  日/夜'
        if (type === 'character') return '角色名（自动补全）'
        if (type === 'dialogue') return '对白…'
        if (type === 'parenthetical') return '（表演提示）'
        if (type === 'transition') return '切至：'
        if (type === 'note') return '注释…'
        if (type === 'subtitle') return '字幕…'
        return '动作描写… Tab 切换格式 · ⌘1-8 指定元素'
      },
    }),
  ]
}

export function getActiveElementType(editor: Editor | null): ScreenplayElementType {
  if (!editor || editor.isDestroyed) return 'action'
  return readType(editor)
}

export function getCurrentBlockText(editor: Editor): string {
  const { $from } = editor.state.selection
  return $from.parent.textContent
}

export function replaceCurrentBlockText(editor: Editor, text: string) {
  const { $from } = editor.state.selection
  const from = $from.start()
  const to = $from.end()
  editor.chain().focus().insertContentAt({ from, to }, text).run()
}
