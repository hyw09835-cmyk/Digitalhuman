import { useMemo, useState, type ReactNode } from 'react'
import type { Editor } from '@tiptap/react'
import { useEditorState } from '@tiptap/react'
import { useProjectStore } from '@/entities/project/model/store'
import { getCurrentBlockText, readType, replaceCurrentBlockText } from '@/features/editor/lib/extensions'
import { cn } from '@/shared/lib/cn'

const INT_EXT = ['内景', '外景', '内/外', 'INT.', 'EXT.', 'INT./EXT.'] as const
const TIMES = ['日', '夜', '晨', '黄昏', 'DAY', 'NIGHT', 'DAWN', 'DUSK'] as const

interface Parts {
  prefix: string
  location: string
  time: string
}

function parseHeading(text: string): Parts {
  const t = text.trim()
  const m = t.match(
    /^(内景|外景|内\/外|INT\.\/EXT\.|INT\.|EXT\.)\s*[·.\-]?\s*(.*?)\s*[·.\-]?\s*(日|夜|晨|黄昏|DAY|NIGHT|DAWN|DUSK)?\s*$/i,
  )
  if (!m) {
    return { prefix: '内景', location: t, time: '日' }
  }
  return {
    prefix: m[1] || '内景',
    location: (m[2] || '').replace(/^[·.\-\s]+|[·.\-\s]+$/g, '').trim(),
    time: m[3] || '日',
  }
}

function joinHeading(parts: Parts, asian: boolean): string {
  const sep = asian ? ' · ' : ' - '
  const loc = parts.location.trim() || '未命名地点'
  return `${parts.prefix}${sep}${loc}${sep}${parts.time}`
}

interface Props {
  editor: Editor | null
}

/** Laper-style interactive chips for scene heading: INT/EXT · location · time */
export function SceneHeadingBar({ editor }: Props) {
  const [open, setOpen] = useState<'prefix' | 'location' | 'time' | null>(null)
  const format = useProjectStore((s) => s.project.format)
  const locations = useProjectStore((s) => s.locations)

  const active = useEditorState({
    editor,
    selector: ({ editor: ed }) => {
      if (!ed) return false
      return readType(ed) === 'scene_heading'
    },
  })

  const text = useEditorState({
    editor,
    selector: ({ editor: ed }) => (ed ? getCurrentBlockText(ed) : ''),
  })

  const parts = useMemo(() => parseHeading(text || ''), [text])

  if (!editor || !active) return null

  const apply = (next: Parts) => {
    replaceCurrentBlockText(editor, joinHeading(next, format === 'asian'))
    setOpen(null)
  }

  return (
    <div className="scene-heading-bar">
      <span className="shb-label">场次要素</span>
      <div className="shb-chips">
        <Chip
          label={parts.prefix || '内/外'}
          open={open === 'prefix'}
          onToggle={() => setOpen(open === 'prefix' ? null : 'prefix')}
        >
          {INT_EXT.map((p) => (
            <button
              key={p}
              type="button"
              className={cn(parts.prefix === p && 'is-on')}
              onClick={() => apply({ ...parts, prefix: p })}
            >
              {p}
            </button>
          ))}
        </Chip>
        <Chip
          label={parts.location || '地点'}
          open={open === 'location'}
          onToggle={() => setOpen(open === 'location' ? null : 'location')}
        >
          {locations.length === 0 ? (
            <p className="muted tiny">暂无地点，直接改场次行即可</p>
          ) : (
            locations.map((loc) => (
              <button
                key={loc.id}
                type="button"
                className={cn(parts.location === loc.name && 'is-on')}
                onClick={() => apply({ ...parts, location: loc.name })}
              >
                {loc.name}
              </button>
            ))
          )}
          <label className="shb-custom">
            自定义
            <input
              defaultValue={parts.location}
              onKeyDown={(e) => {
                if (e.key !== 'Enter') return
                apply({ ...parts, location: (e.target as HTMLInputElement).value })
              }}
              placeholder="地点名后回车"
            />
          </label>
        </Chip>
        <Chip
          label={parts.time || '日/夜'}
          open={open === 'time'}
          onToggle={() => setOpen(open === 'time' ? null : 'time')}
        >
          {TIMES.map((t) => (
            <button
              key={t}
              type="button"
              className={cn(parts.time.toUpperCase() === t.toUpperCase() && 'is-on')}
              onClick={() => apply({ ...parts, time: t })}
            >
              {t}
            </button>
          ))}
        </Chip>
      </div>
    </div>
  )
}

function Chip({
  label,
  open,
  onToggle,
  children,
}: {
  label: string
  open: boolean
  onToggle: () => void
  children: ReactNode
}) {
  return (
    <div className={cn('shb-chip-wrap', open && 'is-open')}>
      <button type="button" className="shb-chip" onClick={onToggle}>
        {label}
      </button>
      {open && <div className="shb-menu">{children}</div>}
    </div>
  )
}
