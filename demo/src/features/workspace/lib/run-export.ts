import { Document, Packer, Paragraph, TextRun } from 'docx'
import {
  blocksToFountain,
  htmlToBlocks,
  plainTextFromBlocks,
  type FountainBlock,
} from '@/features/editor/lib/fountain'
import { plainScriptToHtml } from '@/features/editor/lib/sample-script'
import { downloadWorkspaceScreenshot } from '@/shared/lib/screenshot'
import { useProjectStore } from '@/entities/project/model/store'
import type { Episode, ScriptFormat } from '@/shared/types/screenplay'
import type { ExportContentKind, ExportFileFormat } from '@/features/workspace/lib/export-types'

export interface ExportOptions {
  episodeIds: string[]
  content: ExportContentKind
  format: ExportFileFormat
  scriptFormat: ScriptFormat
  paperTexture: boolean
  pageNumbers: boolean
  sceneNumbers: boolean
}

function safeBase(title: string) {
  return (title || 'script').trim().replace(/[\\/:*?"<>|]+/g, '_') || 'script'
}

function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  a.click()
  URL.revokeObjectURL(url)
}

function downloadText(text: string, filename: string, mime: string) {
  downloadBlob(new Blob([text], { type: `${mime};charset=utf-8` }), filename)
}

function episodeBlocks(ep: Episode): FountainBlock[] {
  return htmlToBlocks(ep.contentHtml || plainScriptToHtml(ep.contentText))
}

function collectEpisodes(ids: string[]): Episode[] {
  const { episodes } = useProjectStore.getState()
  const set = new Set(ids)
  return episodes.filter((e) => set.has(e.id)).sort((a, b) => a.order - b.order)
}

function sceneHeadingsFromText(text: string): string[] {
  return [...text.matchAll(/^(?:INT\.|EXT\.|内景|外景|内\/外)[^\n]*/gim)].map((m) =>
    m[0]!.trim(),
  )
}

function buildPlainDocument(opts: ExportOptions): string {
  const state = useProjectStore.getState()
  const eps = collectEpisodes(opts.episodeIds)
  const title = state.project.title
  const lines: string[] = [`# ${title}`, '']

  const appendEpisodeTitle = (ep: Episode) => {
    if (eps.length > 1) {
      lines.push(`## ${ep.title}`, '')
    }
  }

  switch (opts.content) {
    case 'script': {
      for (const ep of eps) {
        appendEpisodeTitle(ep)
        const blocks = episodeBlocks(ep)
        const body =
          opts.format === 'fdx' || opts.format === 'txt'
            ? blocksToFountain(blocks)
            : plainTextFromBlocks(blocks)
        lines.push(body.trimEnd(), '')
      }
      break
    }
    case 'outline': {
      for (const ep of eps) {
        appendEpisodeTitle(ep)
        lines.push((ep.outline || '（暂无大纲）').trimEnd(), '')
      }
      break
    }
    case 'beats': {
      for (const ep of eps) {
        appendEpisodeTitle(ep)
        const beats = state.beatsByEpisode[ep.id] || []
        if (!beats.length) lines.push('（暂无节拍）', '')
        else {
          for (const b of beats) {
            lines.push(`- ${b.title || b.summary || b.id}`)
            if (b.summary && b.summary !== b.title) lines.push(`  ${b.summary}`)
          }
          lines.push('')
        }
      }
      break
    }
    case 'scenes': {
      for (const ep of eps) {
        appendEpisodeTitle(ep)
        const scenes = sceneHeadingsFromText(ep.contentText)
        if (!scenes.length) lines.push('（暂无场次）', '')
        else {
          scenes.forEach((s, i) => {
            const prefix = opts.sceneNumbers ? `${String(i + 1).padStart(2, '0')}. ` : ''
            lines.push(`${prefix}${s}`)
          })
          lines.push('')
        }
      }
      break
    }
    case 'storyboard': {
      for (const ep of eps) {
        appendEpisodeTitle(ep)
        const shots = state.shotsByEpisode[ep.id] || []
        if (!shots.length) lines.push('（暂无分镜）', '')
        else {
          shots.forEach((sh, i) => {
            lines.push(
              `${i + 1}. ${sh.sceneHeading || '场次'} · ${sh.camera || '镜头'}`,
              `   ${sh.description || ''}`,
            )
          })
          lines.push('')
        }
      }
      break
    }
    case 'cast': {
      const chars = state.characters
      if (!chars.length) lines.push('（暂无角色）')
      else {
        for (const c of chars) {
          lines.push(`- ${c.name}${c.role ? `（${c.role}）` : ''}`)
          if (c.bio) lines.push(`  ${c.bio}`)
        }
      }
      lines.push('')
      break
    }
    case 'locations': {
      const locs = state.locations
      if (!locs.length) lines.push('（暂无地点）')
      else {
        for (const loc of locs) {
          lines.push(`- ${loc.name}`)
          if (loc.notes) lines.push(`  ${loc.notes}`)
        }
      }
      lines.push('')
      break
    }
    case 'props': {
      lines.push('（道具表暂未录入，可在剧本动作描写中补充）', '')
      break
    }
  }

  return lines.join('\n').trim() + '\n'
}

function buildFdx(opts: ExportOptions): string {
  const state = useProjectStore.getState()
  const eps = collectEpisodes(opts.episodeIds)
  const paragraphs: string[] = []

  const pushPara = (type: string, text: string) => {
    const escaped = text
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
    paragraphs.push(
      `    <Paragraph Type="${type}"><Text>${escaped}</Text></Paragraph>`,
    )
  }

  if (opts.content === 'script') {
    for (const ep of eps) {
      if (eps.length > 1) pushPara('Action', `=== ${ep.title} ===`)
      for (const block of episodeBlocks(ep)) {
        const text = block.text.trim()
        if (!text) continue
        switch (block.type) {
          case 'scene_heading':
            pushPara('Scene Heading', text.toUpperCase())
            break
          case 'character':
            pushPara('Character', text.toUpperCase())
            break
          case 'parenthetical':
            pushPara('Parenthetical', text)
            break
          case 'dialogue':
            pushPara('Dialogue', text)
            break
          case 'transition':
            pushPara('Transition', text.toUpperCase())
            break
          default:
            pushPara('Action', text)
        }
      }
    }
  } else {
    for (const line of buildPlainDocument({ ...opts, format: 'txt' }).split('\n')) {
      if (!line.trim()) continue
      pushPara('Action', line)
    }
  }

  const title = state.project.title.replace(/&/g, '&amp;').replace(/</g, '&lt;')
  return `<?xml version="1.0" encoding="UTF-8" standalone="no" ?>
<FinalDraft DocumentType="Script" Template="No" Version="1">
  <Content>
${paragraphs.join('\n')}
  </Content>
  <TitlePage>
    <Content>
      <Paragraph Type="Title"><Text>${title}</Text></Paragraph>
    </Content>
  </TitlePage>
</FinalDraft>
`
}

function buildHtmlDocument(opts: ExportOptions, bodyText: string): string {
  const title = useProjectStore.getState().project.title
  const asian = opts.scriptFormat === 'asian'
  const paper = opts.paperTexture
    ? 'background-image: radial-gradient(rgba(0,0,0,0.03) 1px, transparent 1px); background-size: 6px 6px;'
    : ''
  const pageRule = opts.pageNumbers
    ? `@page { @bottom-center { content: counter(page); font-size: 10px; color: #666; } }`
    : ''

  const paragraphs = bodyText
    .split('\n')
    .map((line) => {
      const t = line
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
      if (!t.trim()) return '<p class="blank">&nbsp;</p>'
      return `<p>${t}</p>`
    })
    .join('\n')

  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<title>${title.replace(/</g, '')}</title>
<style>
  ${pageRule}
  body {
    margin: 0;
    padding: 48px 56px;
    font-family: ${asian ? `"Noto Serif SC", "Songti SC", serif` : `"Courier Prime", "Courier New", monospace`};
    font-size: ${asian ? '14px' : '12pt'};
    line-height: 1.55;
    color: #111;
    ${paper}
  }
  h1 { font-size: 1.4em; margin: 0 0 1.2em; }
  p { margin: 0 0 0.35em; white-space: pre-wrap; }
  p.blank { margin: 0 0 0.55em; }
</style>
</head>
<body>
  <h1>${title.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</h1>
  ${paragraphs}
</body>
</html>`
}

/** Minimal valid PDF with embedded text lines (Latin-1-ish via UTF-16BE for CJK fallback as hex dump is heavy — use print for CJK PDF). */
async function exportPdfViaPrint(html: string, filename: string) {
  const iframe = document.createElement('iframe')
  iframe.style.cssText =
    'position:fixed;right:0;bottom:0;width:0;height:0;border:0;opacity:0;pointer-events:none'
  document.body.appendChild(iframe)
  const doc = iframe.contentDocument
  if (!doc) {
    document.body.removeChild(iframe)
    // Fallback: download HTML for user to print
    downloadText(html, filename.replace(/\.pdf$/i, '.html'), 'text/html')
    return
  }
  doc.open()
  doc.write(html)
  doc.close()
  await new Promise((r) => window.setTimeout(r, 80))
  try {
    iframe.contentWindow?.focus()
    iframe.contentWindow?.print()
  } finally {
    window.setTimeout(() => {
      iframe.remove()
    }, 1000)
  }
}

async function buildDocxBlob(opts: ExportOptions, bodyText: string): Promise<Blob> {
  const title = useProjectStore.getState().project.title
  const asian = opts.scriptFormat === 'asian'
  const font = asian ? 'Songti SC' : 'Courier New'
  const children = [
    new Paragraph({
      children: [new TextRun({ text: title, bold: true, size: 32, font })],
      spacing: { after: 360 },
    }),
    ...bodyText.split('\n').map(
      (line) =>
        new Paragraph({
          children: [new TextRun({ text: line || ' ', font, size: asian ? 24 : 22 })],
          spacing: { after: 60 },
        }),
    ),
  ]
  const doc = new Document({
    sections: [{ properties: {}, children }],
  })
  return Packer.toBlob(doc)
}

export async function runExport(opts: ExportOptions): Promise<void> {
  if (
    !opts.episodeIds.length &&
    opts.content !== 'cast' &&
    opts.content !== 'locations' &&
    opts.content !== 'props'
  ) {
    throw new Error('请至少选择一集')
  }

  const title = useProjectStore.getState().project.title
  const base = safeBase(title)
  const contentSlug = opts.content

  if (opts.format === 'png') {
    await downloadWorkspaceScreenshot()
    return
  }

  const plain = buildPlainDocument(opts)

  if (opts.format === 'txt') {
    downloadText(plain, `${base}-${contentSlug}.txt`, 'text/plain')
    return
  }

  if (opts.format === 'fdx') {
    downloadText(buildFdx(opts), `${base}-${contentSlug}.fdx`, 'application/xml')
    return
  }

  if (opts.format === 'docx') {
    const blob = await buildDocxBlob(opts, plain)
    downloadBlob(blob, `${base}-${contentSlug}.docx`)
    return
  }

  if (opts.format === 'pdf') {
    const html = buildHtmlDocument(opts, plain)
    await exportPdfViaPrint(html, `${base}-${contentSlug}.pdf`)
    return
  }
}
