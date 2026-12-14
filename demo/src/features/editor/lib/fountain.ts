import type { ScreenplayElementType } from '@/shared/types/screenplay'

export interface FountainBlock {
  type: ScreenplayElementType
  text: string
}

/** Convert structured blocks → Fountain markup (OpenDraft/SimpleDraft compatible subset). */
export function blocksToFountain(blocks: FountainBlock[], title?: string): string {
  const lines: string[] = []
  if (title?.trim()) {
    lines.push(`Title: ${title.trim()}`, `Credit: Written by`, '')
  }

  for (const block of blocks) {
    const text = block.text.trimEnd()
    if (!text.trim() && block.type !== 'action') continue

    switch (block.type) {
      case 'scene_heading':
        lines.push(normalizeSceneHeading(text).toUpperCase())
        break
      case 'character':
        lines.push(text.toUpperCase())
        break
      case 'parenthetical': {
        const inner = text.replace(/^[（(]/, '').replace(/[）)]$/, '')
        lines.push(`(${inner})`)
        break
      }
      case 'dialogue':
        lines.push(text)
        break
      case 'transition':
        lines.push(text.toUpperCase().endsWith(':') ? text.toUpperCase() : `${text.toUpperCase()}:`)
        break
      case 'note':
        lines.push(`[[${text}]]`)
        break
      case 'subtitle':
        lines.push(`> ${text}`)
        break
      default:
        lines.push(text)
    }
    lines.push('')
  }

  return lines.join('\n').trim() + '\n'
}

/** Parse Fountain text into typed blocks. */
export function fountainToBlocks(source: string): FountainBlock[] {
  const rawLines = source.replace(/\r\n/g, '\n').split('\n')
  const blocks: FountainBlock[] = []
  let i = 0

  // skip title page until blank line after key: value pairs
  while (i < rawLines.length) {
    const line = rawLines[i]!
    if (/^[A-Za-z][A-Za-z ]*:\s*.+/.test(line)) {
      i += 1
      continue
    }
    if (line.trim() === '' && blocks.length === 0) {
      i += 1
      // keep skipping leading blanks after title
      while (i < rawLines.length && rawLines[i]!.trim() === '') i += 1
      break
    }
    break
  }

  while (i < rawLines.length) {
    const line = rawLines[i]!
    const trimmed = line.trim()
    i += 1
    if (!trimmed) continue

    if (/^\[\[.+\]\]$/.test(trimmed)) {
      blocks.push({ type: 'note', text: trimmed.slice(2, -2) })
      continue
    }
    if (/^>.+/.test(trimmed)) {
      blocks.push({ type: 'subtitle', text: trimmed.replace(/^>\s*/, '') })
      continue
    }
    if (isSceneHeading(trimmed)) {
      blocks.push({ type: 'scene_heading', text: trimmed })
      continue
    }
    if (isTransition(trimmed)) {
      blocks.push({ type: 'transition', text: trimmed })
      continue
    }
    if (/^\(.+\)$/.test(trimmed) || /^（.+）$/.test(trimmed)) {
      blocks.push({ type: 'parenthetical', text: trimmed })
      continue
    }
    if (isCharacterCue(trimmed)) {
      blocks.push({ type: 'character', text: trimmed })
      // following non-empty lines until blank are dialogue / parenthetical
      while (i < rawLines.length && rawLines[i]!.trim() !== '') {
        const next = rawLines[i]!.trim()
        i += 1
        if (/^\(.+\)$/.test(next) || /^（.+）$/.test(next)) {
          blocks.push({ type: 'parenthetical', text: next })
        } else {
          blocks.push({ type: 'dialogue', text: next })
        }
      }
      continue
    }
    blocks.push({ type: 'action', text: trimmed })
  }

  return blocks.length ? blocks : [{ type: 'action', text: '' }]
}

export function blocksToHtml(blocks: FountainBlock[]): string {
  return blocks
    .map((b) => {
      const escaped = escapeHtml(b.text)
      return `<p data-type="${b.type}">${escaped}</p>`
    })
    .join('')
}

export function htmlToBlocks(html: string): FountainBlock[] {
  if (typeof DOMParser === 'undefined') {
    return fountainToBlocks(html.replace(/<[^>]+>/g, '\n'))
  }
  const doc = new DOMParser().parseFromString(html, 'text/html')
  const nodes = [...doc.querySelectorAll('p')]
  if (nodes.length === 0) return [{ type: 'action', text: '' }]
  return nodes.map((p) => ({
    type: (p.getAttribute('data-type') as ScreenplayElementType) || 'action',
    text: p.textContent || '',
  }))
}

export function plainTextFromBlocks(blocks: FountainBlock[]): string {
  return blocks.map((b) => b.text).join('\n')
}

function escapeHtml(text: string) {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
}

function normalizeSceneHeading(text: string) {
  return text.replace(/^内景/, '内景').replace(/^外景/, '外景')
}

function isSceneHeading(line: string) {
  return /^(INT\.|EXT\.|INT\/EXT\.|I\/E\.|内景|外景|内\/外)\b/i.test(line)
}

function isTransition(line: string) {
  return /^(CUT TO|FADE OUT|FADE IN|DISSOLVE TO|SMASH CUT|切至|淡出|淡入)/i.test(line)
}

function isCharacterCue(line: string) {
  if (line.length > 32) return false
  if (isSceneHeading(line) || isTransition(line)) return false
  // ALL CAPS latin or short CJK name
  if (/^[A-Z][A-Z0-9 '.\-()]{0,30}$/.test(line)) return true
  if (/^[\u4e00-\u9fffA-Za-z][\u4e00-\u9fffA-Za-z0-9 ·]{0,16}$/.test(line)) {
    return line === line.toUpperCase() || /^[\u4e00-\u9fff]/.test(line)
  }
  return false
}
