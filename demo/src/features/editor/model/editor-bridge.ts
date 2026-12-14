import type { Editor } from '@tiptap/react'
import { create } from 'zustand'
import { blocksToHtml, fountainToBlocks, plainTextFromBlocks } from '@/features/editor/lib/fountain'
import { plainScriptToHtml } from '@/features/editor/lib/sample-script'
import {
  revealScriptIntoEditor,
  revealSelectionText,
} from '@/features/editor/lib/stream-reveal'

interface EditorBridgeState {
  editor: Editor | null
  selectionText: string
  streaming: boolean
  setEditor: (editor: Editor | null) => void
  setSelectionText: (text: string) => void
  setStreaming: (streaming: boolean) => void
  replaceSelectionOrDocument: (text: string, mode: 'selection' | 'document') => boolean
  replaceSelectionOrDocumentAnimated: (
    text: string,
    mode: 'selection' | 'document',
  ) => Promise<boolean>
  jumpToHeading: (heading: string) => boolean
}

export const useEditorBridge = create<EditorBridgeState>((set, get) => ({
  editor: null,
  selectionText: '',
  streaming: false,
  setEditor: (editor) => set({ editor }),
  setSelectionText: (selectionText) => set({ selectionText }),
  setStreaming: (streaming) => set({ streaming }),

  replaceSelectionOrDocument: (text, mode) => {
    const editor = get().editor
    if (!editor || editor.isDestroyed) return false

    if (mode === 'selection') {
      const { from, to } = editor.state.selection
      if (from === to) return false
      editor.chain().focus().insertContentAt({ from, to }, text).run()
      return true
    }

    // document replace: accept fountain-ish or plain script
    const looksFountain =
      /^(INT\.|EXT\.|Title:|内景|外景)/m.test(text) || text.includes('\n\n')
    const html = looksFountain
      ? blocksToHtml(fountainToBlocks(text))
      : plainScriptToHtml(text)
    editor.commands.setContent(html, { emitUpdate: true })
    return true
  },

  replaceSelectionOrDocumentAnimated: async (text, mode) => {
    const editor = get().editor
    if (!editor || editor.isDestroyed) return false

    if (mode === 'selection') {
      const { from, to } = editor.state.selection
      if (from === to) return false
      return revealSelectionText(text)
    }

    await revealScriptIntoEditor(text, { mode: 'replace' })
    return true
  },

  jumpToHeading: (heading) => {
    const editor = get().editor
    if (!editor || editor.isDestroyed) return false
    const target = heading.trim()
    let foundPos: number | null = null

    editor.state.doc.descendants((node, pos) => {
      if (foundPos != null) return false
      if (node.type.name !== 'paragraph') return
      const type = node.attrs['data-type']
      if (type !== 'scene_heading') return
      if ((node.textContent || '').trim() === target) {
        foundPos = pos + 1
        return false
      }
    })

    if (foundPos == null) return false
    editor.chain().focus().setTextSelection(foundPos).scrollIntoView().run()
    return true
  },
}))

export function selectionOrFallback(fallback: string) {
  const sel = useEditorBridge.getState().selectionText.trim()
  return sel || fallback
}

export function applyGeneratedScript(plain: string) {
  const bridge = useEditorBridge.getState()
  if (bridge.selectionText.trim()) {
    const ok = bridge.replaceSelectionOrDocument(plain, 'selection')
    if (ok) return 'selection'
  }
  bridge.replaceSelectionOrDocument(plain, 'document')
  return 'document'
}

/** Animated AI fill — prefers selection stream, else whole-document block reveal. */
export async function applyGeneratedScriptAnimated(plain: string) {
  const bridge = useEditorBridge.getState()
  if (bridge.selectionText.trim()) {
    const ok = await bridge.replaceSelectionOrDocumentAnimated(plain, 'selection')
    if (ok) return 'selection' as const
  }
  await bridge.replaceSelectionOrDocumentAnimated(plain, 'document')
  return 'document' as const
}

export function currentDocPlainPreview() {
  const editor = useEditorBridge.getState().editor
  if (!editor || editor.isDestroyed) return ''
  return editor.getText({ blockSeparator: '\n' })
}

export function htmlFromGeneratedPlain(plain: string) {
  const blocks = fountainToBlocks(plain)
  if (blocks.length > 1 || blocks[0]?.type !== 'action') {
    return blocksToHtml(blocks)
  }
  return plainScriptToHtml(plain)
}

export { plainTextFromBlocks }
