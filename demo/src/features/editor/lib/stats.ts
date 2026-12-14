import type { ScriptStats } from '@/shared/types/screenplay'

const SCENE_RE =
  /^(INT\.|EXT\.|INT\/EXT\.|I\/E\.|内景|外景|内\/外)[^\n]*/gim

const CHAR_LINE_RE = /^[\u4e00-\u9fffA-Z][\u4e00-\u9fffA-Z0-9 ·]{0,24}$/

export function computeScriptStats(text: string): ScriptStats {
  const lines = text
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)

  const sceneMatches = [...text.matchAll(SCENE_RE)]
  const locations = new Set(
    sceneMatches
      .map((m) => {
        const raw = m[0] ?? ''
        return raw
          .replace(/^(INT\.|EXT\.|INT\/EXT\.|I\/E\.|内景|外景|内\/外)/i, '')
          .replace(/(日|夜|晨|黄昏|DAY|NIGHT|DAWN|DUSK)\s*$/i, '')
          .replace(/[·.\-\s]+/g, ' ')
          .trim()
          .toUpperCase()
      })
      .filter(Boolean),
  )

  const characterCandidates = new Set<string>()
  for (const line of lines) {
    if (
      CHAR_LINE_RE.test(line) &&
      !SCENE_RE.test(line) &&
      line.length <= 20 &&
      !/^(切至|淡出|淡入|CUT TO|FADE)/i.test(line)
    ) {
      characterCandidates.add(line.replace(/\s*\(.*\)$/, '').trim())
    }
  }

  SCENE_RE.lastIndex = 0

  const words = text.replace(/\s+/g, ' ').trim()
  const wordCount =
    words.length === 0
      ? 0
      : (words.match(/[\u4e00-\u9fff]|[A-Za-z0-9]+/g) ?? []).length

  const beats = Math.max(0, Math.floor(sceneMatches.length / 2))

  return {
    scenes:
      sceneMatches.length ||
      lines.filter((l) => /^(INT\.|EXT\.|内景|外景)/i.test(l)).length,
    words: wordCount,
    characters: characterCandidates.size,
    locations: locations.size,
    beats,
    relationships: Math.max(0, characterCandidates.size - 1),
  }
}

export function extractOutlineFromScript(text: string): string {
  const scenes = [...text.matchAll(SCENE_RE)]
  if (scenes.length === 0) {
    return '<p>（尚无场次标题。在剧本中写入「内景 · 地点 · 日」后，大纲会自动汇总。）</p>'
  }
  const items = scenes
    .map((m, i) => `<p>${i + 1}. ${(m[0] ?? '').trim()}</p>`)
    .join('')
  return `<h2>场次结构</h2>${items}`
}
