/** Derive per-character scene / dialogue-line counts from screenplay text (Laper-style badges). */
export function characterStatsFromScript(
  name: string,
  text: string,
): { scenes: number; lines: number } {
  const cue = name.trim()
  if (!cue) return { scenes: 0, lines: 0 }

  const lines = text.split('\n')
  let linesCount = 0
  const sceneSet = new Set<number>()
  let sceneIndex = -1

  const isHeading = (l: string) =>
    /^(?:INT\.|EXT\.|INT\/EXT\.|内景|外景|内\/外)/i.test(l.trim())

  const isCueLine = (l: string) => {
    const t = l.trim().replace(/\s*\(.*\)$/, '')
    return t === cue || t.toUpperCase() === cue.toUpperCase()
  }

  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i] ?? ''
    if (isHeading(raw)) {
      sceneIndex += 1
      continue
    }
    if (!isCueLine(raw)) continue
    if (sceneIndex >= 0) sceneSet.add(sceneIndex)
    // count following dialogue lines until blank / next element
    let j = i + 1
    while (j < lines.length) {
      const n = (lines[j] ?? '').trim()
      if (!n) break
      if (isHeading(n) || isCueLine(n)) break
      if (/^(切至|淡出|淡入|CUT TO|FADE)/i.test(n)) break
      if (/^[（(].+[）)]$/.test(n)) {
        j += 1
        continue
      }
      linesCount += 1
      j += 1
      // one dialogue block per cue
      break
    }
  }

  return { scenes: sceneSet.size, lines: linesCount }
}

export function locationSceneCount(name: string, text: string): number {
  const target = name.trim().toLowerCase()
  if (!target) return 0
  const headings = [...text.matchAll(/^(?:INT\.|EXT\.|INT\/EXT\.|内景|外景|内\/外)[^\n]*/gim)]
  return headings.filter((m) => m[0]!.toLowerCase().includes(target)).length
}
