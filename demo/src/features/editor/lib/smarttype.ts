import type { ScreenplayElementType } from '@/shared/types/screenplay'

export interface SmartTypeItem {
  label: string
  insert: string
  kind: 'character' | 'location' | 'prefix' | 'time' | 'transition' | 'extension'
}

const SCENE_PREFIXES = ['内景', '外景', '内/外', 'INT.', 'EXT.', 'INT./EXT.']
const TIMES = ['日', '夜', '晨', '黄昏', 'DAY', 'NIGHT', 'DAWN', 'DUSK']
const TRANSITIONS = ['切至：', '淡出：', '淡入：', 'CUT TO:', 'FADE OUT.', 'FADE IN:']
const EXTENSIONS = ['(V.O.)', '(O.S.)', '(O.C.)', "(CONT'D)", '（画外）', '（旁白）']

export function collectSmartIndex(scriptText: string, characterNames: string[], locationNames: string[]) {
  const chars = new Set(characterNames.map((n) => n.trim()).filter(Boolean))
  const locs = new Set(locationNames.map((n) => n.trim()).filter(Boolean))

  for (const line of scriptText.split('\n').map((l) => l.trim()).filter(Boolean)) {
    if (/^(INT\.|EXT\.|内景|外景|内\/外)/i.test(line)) {
      const loc = line
        .replace(/^(INT\.|EXT\.|INT\/EXT\.|I\/E\.|内景|外景|内\/外)\s*/i, '')
        .replace(/\s*(日|夜|晨|黄昏|DAY|NIGHT|DAWN|DUSK)\s*$/i, '')
        .replace(/^[\s.\-]+|[\s.\-]+$/g, '')
        .trim()
      if (loc) locs.add(loc)
      continue
    }
    if (
      line.length <= 20 &&
      /^[\u4e00-\u9fffA-Z][\u4e00-\u9fffA-Z0-9 ]{0,16}$/.test(line) &&
      !/^(切至|淡出|CUT TO|FADE)/i.test(line)
    ) {
      chars.add(line.replace(/\s*\(.*\)$/, '').trim())
    }
  }

  return {
    characters: [...chars],
    locations: [...locs],
  }
}

export function suggestSmartType(
  element: ScreenplayElementType,
  text: string,
  index: { characters: string[]; locations: string[] },
): SmartTypeItem[] {
  const q = text.trim()
  const ql = q.toLowerCase()

  if (element === 'character') {
    if (q.endsWith('(') || q.endsWith('（')) {
      return EXTENSIONS.map((e) => ({ label: e, insert: e, kind: 'extension' as const }))
    }
    // exact match = already filled, don't float a redundant menu
    if (q && index.characters.some((n) => n === q)) return []
    return index.characters
      .filter((n) => !q || n.toLowerCase().includes(ql) || n.includes(q))
      .slice(0, 12)
      .map((n) => ({ label: n, insert: n, kind: 'character' as const }))
  }

  if (element === 'scene_heading') {
    if (!q) {
      return SCENE_PREFIXES.map((p) => ({
        label: p,
        insert: `${p} · `,
        kind: 'prefix' as const,
      }))
    }
    // completed heading e.g. 内景 · 灯塔控制室 · 夜 — hide menu
    if (
      /^(内景|外景|内\/外|INT\.|EXT\.|INT\.\/EXT\.)\s*[·.\-]\s*.+\s*[·.\-]\s*(日|夜|晨|黄昏|DAY|NIGHT|DAWN|DUSK)\s*$/i.test(
        q,
      )
    ) {
      return []
    }
    // after separator, suggest times
    if (/[·\-]\s*$/.test(q)) {
      return TIMES.map((t) => ({ label: t, insert: t, kind: 'time' as const }))
    }
    const hasPrefix = SCENE_PREFIXES.some((p) => q.startsWith(p))
    if (!hasPrefix) {
      return SCENE_PREFIXES.filter((p) => p.toLowerCase().includes(ql) || p.includes(q))
        .slice(0, 8)
        .map((p) => ({ label: p, insert: `${p} · `, kind: 'prefix' as const }))
    }
    const locQuery = q
      .replace(/^(内景|外景|内\/外|INT\.|EXT\.|INT\.\/EXT\.)\s*[·.\-]?\s*/i, '')
      .replace(/\s*[·.\-].*$/, '')
      .trim()
    // location already filled exactly — wait for time separator, don't keep menu open
    if (locQuery && index.locations.some((n) => n === locQuery)) return []
    return index.locations
      .filter((n) => !locQuery || n.includes(locQuery) || locQuery.includes(n))
      .slice(0, 12)
      .map((n) => ({ label: n, insert: n, kind: 'location' as const }))
  }

  if (element === 'transition') {
    if (q && TRANSITIONS.some((t) => t === q || t.replace(/[：:.]$/, '') === q.replace(/[：:.]$/, ''))) {
      return []
    }
    return TRANSITIONS.filter((t) => !q || t.toLowerCase().includes(ql) || t.includes(q))
      .slice(0, 10)
      .map((t) => ({ label: t, insert: t, kind: 'transition' as const }))
  }

  // @mention inside action / dialogue
  if (element === 'action' || element === 'dialogue') {
    const at = q.match(/@([\u4e00-\u9fffA-Za-z0-9]*)$/)
    if (!at) return []
    const partial = at[1] || ''
    return index.characters
      .filter((n) => !partial || n.includes(partial) || n.toLowerCase().includes(partial.toLowerCase()))
      .slice(0, 12)
      .map((n) => ({
        label: `@${n}`,
        insert: n,
        kind: 'character' as const,
      }))
  }

  return []
}

/** Auto-format block text when leaving / confirming a line (OpenDraft-like). */
export function autoFormatLine(type: ScreenplayElementType, text: string): string {
  const t = text.trim()
  if (!t) return text
  if (type === 'character') {
    // keep CJK as-is; latin uppercase
    if (/^[A-Za-z0-9 .'\-()]+$/.test(t)) return t.toUpperCase()
    return t
  }
  if (type === 'scene_heading') {
    return t
      .replace(/^int\./i, 'INT.')
      .replace(/^ext\./i, 'EXT.')
      .replace(/^int\/ext\./i, 'INT./EXT.')
  }
  if (type === 'transition') {
    if (/^[A-Za-z]/.test(t)) {
      const up = t.toUpperCase()
      return up.endsWith(':') || up.endsWith('.') ? up : `${up}:`
    }
    return t.endsWith('：') || t.endsWith(':') ? t : `${t}：`
  }
  if (type === 'parenthetical') {
    if (/^[（(].+[）)]$/.test(t)) return t
    return `（${t}）`
  }
  return text
}
