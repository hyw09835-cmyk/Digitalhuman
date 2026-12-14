/** Convert plain / legacy outline text into TipTap-friendly HTML. */
export function outlineToHtml(source: string): string {
  const raw = source.trim()
  if (!raw) return '<p></p>'
  if (/^<(p|h[1-3]|blockquote|ul|ol|hr)\b/i.test(raw)) return source

  return raw
    .split(/\n/)
    .map((line) => {
      const t = line.trimEnd()
      if (!t.trim()) return '<p></p>'
      if (/^###\s+/.test(t)) return `<h3>${escapeHtml(t.replace(/^###\s+/, ''))}</h3>`
      if (/^##\s+/.test(t)) return `<h2>${escapeHtml(t.replace(/^##\s+/, ''))}</h2>`
      if (/^#\s+/.test(t)) return `<h1>${escapeHtml(t.replace(/^#\s+/, ''))}</h1>`
      if (/^>\s+/.test(t)) return `<blockquote><p>${escapeHtml(t.replace(/^>\s+/, ''))}</p></blockquote>`
      if (/^---+$/.test(t.trim())) return '<hr>'
      return `<p>${escapeHtml(t)}</p>`
    })
    .join('')
}

export function htmlToOutlinePlain(html: string): string {
  const doc = new DOMParser().parseFromString(html, 'text/html')
  const parts: string[] = []
  doc.body.childNodes.forEach((node) => {
    if (node.nodeType !== Node.ELEMENT_NODE) return
    const el = node as HTMLElement
    const tag = el.tagName.toLowerCase()
    const text = el.textContent?.trim() || ''
    if (tag === 'h1') parts.push(`# ${text}`)
    else if (tag === 'h2') parts.push(`## ${text}`)
    else if (tag === 'h3') parts.push(`### ${text}`)
    else if (tag === 'blockquote') parts.push(`> ${text}`)
    else if (tag === 'hr') parts.push('---')
    else parts.push(text)
  })
  return parts.join('\n')
}

function escapeHtml(s: string) {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
}
