import { useMemo } from 'react'
import { Clapperboard, Film } from 'lucide-react'
import { useProjectStore } from '@/entities/project/model/store'

function excerptAfterHeading(text: string, heading: string, headingIndex: number): string {
  const lines = text.split('\n')
  let found = -1
  let count = -1
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!.trim()
    if (!/^(?:INT\.|EXT\.|INT\/EXT\.|内景|外景|内\/外)/i.test(line)) continue
    count += 1
    if (count === headingIndex && line === heading) {
      found = i
      break
    }
  }
  if (found < 0) return ''
  const bits: string[] = []
  for (let i = found + 1; i < lines.length && bits.length < 3; i++) {
    const line = lines[i]!.trim()
    if (!line) continue
    if (/^(?:INT\.|EXT\.|INT\/EXT\.|内景|外景|内\/外)/i.test(line)) break
    if (/^[A-Z\u4e00-\u9fff].{0,16}$/.test(line) && line.length <= 16) continue
    bits.push(line)
  }
  return bits.join(' ').slice(0, 120)
}

export function ScenesView() {
  const text = useProjectStore((s) => {
    const ep = s.episodes.find((e) => e.id === s.activeEpisodeId) ?? s.episodes[0]!
    return ep.contentText
  })
  const requestSceneJump = useProjectStore((s) => s.requestSceneJump)
  const setDimension = useProjectStore((s) => s.setDimension)
  const shots = useProjectStore((s) => s.shotsByEpisode[s.activeEpisodeId] || [])

  const scenes = useMemo(() => {
    const matches = [...text.matchAll(/^(?:INT\.|EXT\.|INT\/EXT\.|内景|外景|内\/外)[^\n]*/gim)]
    return matches.map((m, i) => {
      const heading = m[0]!.trim()
      return {
        index: i + 1,
        heading,
        shotCount: shots.filter((s) => s.sceneHeading === heading).length,
        excerpt: excerptAfterHeading(text, heading, i),
      }
    })
  }, [text, shots])

  return (
    <div className="scenes-view">
      <header className="entity-head">
        <div>
          <h2>场次</h2>
          <p className="muted">
            从剧本场次标题实时派生（剧本为唯一真相源）。点击跳转正文。
          </p>
        </div>
      </header>
      {scenes.length === 0 ? (
        <div className="empty-card">暂无场次。在剧本中写入「内景 · 地点 · 日」。</div>
      ) : (
        <div className="scene-board">
          {scenes.map((sc) => (
            <button
              key={`${sc.index}-${sc.heading}`}
              type="button"
              className="scene-board-card"
              onClick={() => {
                setDimension('script')
                requestSceneJump(sc.heading)
              }}
            >
              <div className="scene-board-top">
                <span className="sc-no">SC {String(sc.index).padStart(2, '0')}</span>
                <span className="sc-meta">
                  <Film size={12} />
                  {sc.shotCount} 镜
                </span>
              </div>
              <strong className="sc-title">
                <Clapperboard size={14} />
                {sc.heading}
              </strong>
              <p className="sc-excerpt muted">
                {sc.excerpt || '（尚无动作描写）'}
                {sc.excerpt.length >= 120 ? '…' : ''}
              </p>
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
