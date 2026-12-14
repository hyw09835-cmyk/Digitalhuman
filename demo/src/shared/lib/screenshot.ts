import { toPng } from 'html-to-image'
import { useProjectStore } from '@/entities/project/model/store'

function safeFilename(title: string) {
  const base = (title || 'script').trim().replace(/[\\/:*?"<>|]+/g, '_')
  const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')
  return `${base}-${stamp}.png`
}

function shouldSkipNode(node: HTMLElement) {
  return (
    node.classList?.contains('ai-fab') ||
    node.classList?.contains('ai-command-panel') ||
    node.classList?.contains('selection-ai-bar') ||
    node.classList?.contains('smarttype-menu')
  )
}

/** Capture the main workspace stage as a PNG download. */
export async function downloadWorkspaceScreenshot(target?: HTMLElement | null) {
  const el =
    target ??
    (document.querySelector('.main-stage') as HTMLElement | null) ??
    (document.querySelector('.editor-canvas') as HTMLElement | null)

  if (!el) {
    throw new Error('未找到可截图区域')
  }

  const title = useProjectStore.getState().project.title
  const dataUrl = await toPng(el, {
    cacheBust: true,
    pixelRatio: Math.min(2, window.devicePixelRatio || 1.5),
    backgroundColor:
      getComputedStyle(document.documentElement).getPropertyValue('--bg-app').trim() ||
      '#f6f5f2',
    filter: (node) => {
      if (!(node instanceof HTMLElement)) return true
      return !shouldSkipNode(node)
    },
  })

  const a = document.createElement('a')
  a.href = dataUrl
  a.download = safeFilename(title)
  a.click()
}
