import type { Editor } from '@tiptap/react'
import { blocksToHtml, fountainToBlocks, type FountainBlock } from '@/features/editor/lib/fountain'
import { useEditorBridge } from '@/features/editor/model/editor-bridge'
import { useProjectStore } from '@/entities/project/model/store'

export type RevealMode = 'replace' | 'append' | 'prepend'

interface RevealOptions {
  mode?: RevealMode
  /** Base delay between blocks (ms). */
  blockDelayMs?: number
  /** Extra ms per character (capped). */
  charDelayMs?: number
}

let activeAbort: AbortController | null = null

function sleep(ms: number, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    if (signal.aborted) {
      reject(new DOMException('Aborted', 'AbortError'))
      return
    }
    const id = window.setTimeout(() => resolve(), ms)
    const onAbort = () => {
      window.clearTimeout(id)
      reject(new DOMException('Aborted', 'AbortError'))
    }
    signal.addEventListener('abort', onAbort, { once: true })
  })
}

function blockDelay(text: string, base: number, perChar: number) {
  return Math.min(520, base + Math.min(text.length, 80) * perChar)
}

function markStreaming(editor: Editor, on: boolean) {
  const el = editor.view.dom.closest('.screenplay-page') || editor.view.dom
  el.classList.toggle('is-streaming', on)
  useEditorBridge.getState().setStreaming(on)
}

function syncStoreFromEditor(editor: Editor) {
  if (editor.isDestroyed) return
  useProjectStore.getState().replaceEpisodeScript(
    editor.getHTML(),
    editor.getText({ blockSeparator: '\n' }),
  )
}

function scrollEditorEnd(editor: Editor) {
  try {
    const end = editor.state.doc.content.size
    editor.commands.setTextSelection(Math.max(1, end - 1))
    editor.commands.scrollIntoView()
  } catch {
    /* ignore */
  }
}

/** Cancel any in-flight progressive reveal. */
export function cancelScriptReveal() {
  activeAbort?.abort()
  activeAbort = null
  useEditorBridge.getState().setStreaming(false)
}

/**
 * Progressively write screenplay blocks into the live TipTap editor
 * with staggered block reveals (AI auto-fill animation).
 */
export async function revealScriptIntoEditor(
  content: string | FountainBlock[],
  options: RevealOptions = {},
): Promise<void> {
  const mode = options.mode || 'replace'
  const blockDelayMs = options.blockDelayMs ?? 110
  const charDelayMs = options.charDelayMs ?? 4

  const blocks: FountainBlock[] =
    typeof content === 'string' ? fountainToBlocks(content.trim()) : content
  if (!blocks.length) return

  cancelScriptReveal()
  const abort = new AbortController()
  activeAbort = abort
  const { signal } = abort

  useProjectStore.getState().setDimension('script')

  // Wait briefly for editor mount if we just switched dimension
  let editor = useEditorBridge.getState().editor
  for (let i = 0; i < 12 && (!editor || editor.isDestroyed); i++) {
    await sleep(40, signal).catch(() => undefined)
    editor = useEditorBridge.getState().editor
  }
  if (!editor || editor.isDestroyed) {
    // Fallback: write store only
    const html = blocksToHtml(blocks)
    const plain = blocks.map((b) => b.text).join('\n')
    useProjectStore.getState().replaceEpisodeScript(html, plain)
    return
  }

  markStreaming(editor, true)

  try {
    if (mode === 'replace') {
      editor.commands.setContent('<p data-type="action"></p>', { emitUpdate: false })
      editor.commands.clearContent(false)
    }

    if (mode === 'prepend') {
      // Insert from start: rebuild progressively by growing prefix
      const existingHtml = editor.getHTML()
      editor.commands.clearContent(false)
      for (let i = 0; i < blocks.length; i++) {
        if (signal.aborted) throw new DOMException('Aborted', 'AbortError')
        const slice = blocks.slice(0, i + 1)
        const html = `${blocksToHtml(slice)}${existingHtml}`
        editor.commands.setContent(html, { emitUpdate: false })
        scrollEditorEnd(editor)
        flashLastBlock(editor)
        await sleep(blockDelay(blocks[i]!.text, blockDelayMs, charDelayMs), signal)
      }
    } else {
      for (let i = 0; i < blocks.length; i++) {
        if (signal.aborted) throw new DOMException('Aborted', 'AbortError')
        const block = blocks[i]!
        const piece = blocksToHtml([block])
        if (mode === 'replace' && i === 0) {
          editor.commands.setContent(piece, { emitUpdate: false })
        } else {
          editor
            .chain()
            .focus('end')
            .insertContent(piece)
            .run()
        }
        scrollEditorEnd(editor)
        flashLastBlock(editor)
        await sleep(blockDelay(block.text, blockDelayMs, charDelayMs), signal)
      }
    }

    syncStoreFromEditor(editor)
  } catch (e) {
    if ((e as Error)?.name !== 'AbortError') throw e
    // On abort, still sync whatever is on screen
    if (editor && !editor.isDestroyed) syncStoreFromEditor(editor)
  } finally {
    if (activeAbort === abort) activeAbort = null
    if (editor && !editor.isDestroyed) markStreaming(editor, false)
    else useEditorBridge.getState().setStreaming(false)
  }
}

function flashLastBlock(editor: Editor) {
  const root = editor.view.dom
  const kids = root.querySelectorAll(':scope > p, :scope > *')
  const last = kids[kids.length - 1] as HTMLElement | undefined
  if (!last) return
  last.classList.remove('is-revealing')
  // force reflow
  void last.offsetWidth
  last.classList.add('is-revealing')
}

/** Progressive reveal for a short selection replacement (char chunks). */
export async function revealSelectionText(text: string): Promise<boolean> {
  const editor = useEditorBridge.getState().editor
  if (!editor || editor.isDestroyed) return false
  const { from, to } = editor.state.selection
  if (from === to) return false

  cancelScriptReveal()
  const abort = new AbortController()
  activeAbort = abort
  const { signal } = abort

  markStreaming(editor, true)
  try {
    editor.chain().focus().deleteRange({ from, to }).run()
    let pos = from
    const chunk = 2
    for (let i = 0; i < text.length; i += chunk) {
      if (signal.aborted) throw new DOMException('Aborted', 'AbortError')
      const slice = text.slice(i, i + chunk)
      editor.chain().focus().insertContentAt(pos, slice).run()
      pos += slice.length
      await sleep(16, signal)
    }
    syncStoreFromEditor(editor)
    return true
  } catch (e) {
    if ((e as Error)?.name !== 'AbortError') throw e
    if (editor && !editor.isDestroyed) syncStoreFromEditor(editor)
    return false
  } finally {
    if (activeAbort === abort) activeAbort = null
    if (editor && !editor.isDestroyed) markStreaming(editor, false)
    else useEditorBridge.getState().setStreaming(false)
  }
}
