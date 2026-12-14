import { createId } from '@/shared/lib/id'

export interface BeatItem {
  id: string
  order: number
  title: string
  summary: string
  linkedScene?: string
}

/** Derive beats from scene headings + outline lines (Save-the-Cat lite). */
export function deriveBeatsFromScriptAndOutline(
  scriptText: string,
  outline: string,
): BeatItem[] {
  const scenes = [...scriptText.matchAll(/^(?:INT\.|EXT\.|INT\/EXT\.|内景|外景|内\/外)[^\n]*/gim)].map(
    (m) => m[0]!.trim(),
  )
  const outlineLines = outline
    .split('\n')
    .map((l) => l.replace(/^\d+[\.、)\s]+/, '').trim())
    .filter(Boolean)

  if (outlineLines.length >= 3) {
    return outlineLines.slice(0, 15).map((line, i) => ({
      id: createId('beat'),
      order: i + 1,
      title: line.slice(0, 24) || `节拍 ${i + 1}`,
      summary: line,
      linkedScene: scenes[Math.min(i, Math.max(0, scenes.length - 1))],
    }))
  }

  if (scenes.length === 0) {
    return [
      {
        id: createId('beat'),
        order: 1,
        title: '开场',
        summary: '建立世界与主角状态',
      },
      {
        id: createId('beat'),
        order: 2,
        title: '激励事件',
        summary: '打破日常的非常规信息',
      },
      {
        id: createId('beat'),
        order: 3,
        title: '中点',
        summary: '假胜利或真暴露',
      },
      {
        id: createId('beat'),
        order: 4,
        title: '高潮',
        summary: '不可逆选择',
      },
    ]
  }

  return scenes.map((heading, i) => {
    const role =
      i === 0
        ? '开场'
        : i === Math.floor(scenes.length / 2)
          ? '中点'
          : i === scenes.length - 1
            ? '收束'
            : `推进 ${i}`
    return {
      id: createId('beat'),
      order: i + 1,
      title: role,
      summary: heading,
      linkedScene: heading,
    }
  })
}
