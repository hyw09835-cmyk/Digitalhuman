import { createId } from '@/shared/lib/id'
import type { CharacterEntity, LocationEntity } from '@/shared/types/screenplay'

function parseSceneHeading(line: string): string | null {
  const m = line.match(
    /^(INT\.|EXT\.|INT\/EXT\.|I\/E\.|内景|外景|内\/外)\s*[\s.\-]*(.+?)\s*[\s.\-]*(日|夜|晨|黄昏|DAY|NIGHT|DAWN|DUSK)\s*$/i,
  )
  if (!m) {
    const loose = line.match(/^(内景|外景|内\/外|INT\.|EXT\.)\s*(.+)$/i)
    if (!loose) return null
    return loose[2]!
      .replace(/(日|夜|晨|黄昏|DAY|NIGHT).*$/i, '')
      .replace(/[\s.\-]+/g, ' ')
      .trim()
  }
  return (m[2] ?? '').trim()
}

export function deriveLocationsFromScript(
  text: string,
  existing: LocationEntity[],
): LocationEntity[] {
  const byName = new Map(existing.map((l) => [l.name.toUpperCase(), l]))
  const lines = text.split('\n')

  for (const raw of lines) {
    const name = parseSceneHeading(raw.trim())
    if (!name) continue
    const key = name.toUpperCase()
    if (!byName.has(key)) {
      byName.set(key, {
        id: createId('loc'),
        name,
        notes: '',
        derived: true,
      })
    }
  }

  return [...byName.values()]
}

export function deriveCharactersFromScript(
  text: string,
  existing: CharacterEntity[],
): CharacterEntity[] {
  const byName = new Map(existing.map((c) => [c.name.toUpperCase(), c]))
  const lines = text
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!
    if (parseSceneHeading(line)) continue
    if (/^(切至|淡出|淡入|CUT TO|FADE)/i.test(line)) continue
    if (/^[（(].+[）)]$/.test(line)) continue

    const isCue =
      /^[\u4e00-\u9fffA-Z][\u4e00-\u9fffA-Z0-9 ]{0,16}$/.test(line) && line.length <= 16
    if (!isCue) continue

    const next = lines[i + 1]
    const looksLikeDialogue =
      !!next && !parseSceneHeading(next) && !/^[A-Z\u4e00-\u9fff]{1,16}$/.test(next)

    if (!looksLikeDialogue && !/^[（(]/.test(next ?? '')) continue

    const name = line.replace(/\s*\(.*\)$/, '').trim()
    const key = name.toUpperCase()
    if (!byName.has(key)) {
      byName.set(key, {
        id: createId('char'),
        name,
        role: '',
        bio: '',
        derived: true,
      })
    }
  }

  return [...byName.values()]
}
