import { createId } from '@/shared/lib/id'
import type { ShotItem } from '@/shared/types/screenplay'

/** Derive initial text storyboard shots from scene headings (OpenDraft/Proscenium-like). */
export function deriveShotsFromScript(text: string, existing: ShotItem[] = []): ShotItem[] {
  const scenes = [...text.matchAll(/^(?:INT\.|EXT\.|INT\/EXT\.|内景|外景|内\/外)[^\n]*/gim)].map(
    (m) => m[0]!.trim(),
  )

  if (scenes.length === 0) return existing

  const byScene = new Map(existing.map((s) => [s.sceneHeading, s]))
  const next: ShotItem[] = []

  scenes.forEach((heading, i) => {
    const prev = byScene.get(heading)
    if (prev) {
      next.push(prev)
      return
    }
    next.push({
      id: createId('shot'),
      sceneHeading: heading,
      description: `决定性镜头：建立地理 / 压力 / 转折（SC ${i + 1}）`,
      camera: i % 3 === 0 ? '全景' : i % 3 === 1 ? '中景' : '近景',
    })
  })

  // keep manually added shots whose scene no longer matches
  for (const shot of existing) {
    if (!scenes.includes(shot.sceneHeading) && shot.description.trim()) {
      next.push(shot)
    }
  }

  return next
}
