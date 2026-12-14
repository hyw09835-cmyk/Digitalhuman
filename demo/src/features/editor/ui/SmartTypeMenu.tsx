import { useEffect, useMemo, useState } from 'react'
import type { Editor } from '@tiptap/react'
import { collectSmartIndex, suggestSmartType, type SmartTypeItem } from '@/features/editor/lib/smarttype'
import { readType, replaceCurrentBlockText, getCurrentBlockText } from '@/features/editor/lib/extensions'
import { useProjectStore } from '@/entities/project/model/store'
import { cn } from '@/shared/lib/cn'

interface Props {
  editor: Editor | null
}

export function SmartTypeMenu({ editor }: Props) {
  const characters = useProjectStore((s) => s.characters)
  const locations = useProjectStore((s) => s.locations)
  const scriptText = useProjectStore((s) => {
    const ep = s.episodes.find((e) => e.id === s.activeEpisodeId)
    return ep?.contentText || ''
  })

  const [items, setItems] = useState<SmartTypeItem[]>([])
  const [active, setActive] = useState(0)
  const [visible, setVisible] = useState(false)

  const index = useMemo(
    () =>
      collectSmartIndex(
        scriptText,
        characters.map((c) => c.name),
        locations.map((l) => l.name),
      ),
    [scriptText, characters, locations],
  )

  useEffect(() => {
    if (!editor) return

    const refresh = () => {
      if (editor.isDestroyed) return
      const type = readType(editor)
      const text = getCurrentBlockText(editor)
      const next = suggestSmartType(type, text, index)
      if (
        type !== 'character' &&
        type !== 'scene_heading' &&
        type !== 'transition' &&
        !(type === 'action' || type === 'dialogue')
      ) {
        setVisible(false)
        return
      }
      if ((type === 'action' || type === 'dialogue') && next.length === 0) {
        setVisible(false)
        return
      }
      setItems(next)
      setActive(0)
      setVisible(next.length > 0)
    }

    const onUpdate = () => refresh()
    const onSelect = () => refresh()
    editor.on('update', onUpdate)
    editor.on('selectionUpdate', onSelect)
    refresh()
    return () => {
      editor.off('update', onUpdate)
      editor.off('selectionUpdate', onSelect)
    }
  }, [editor, index])

  useEffect(() => {
    if (!editor || !visible) return

    const onKey = (event: KeyboardEvent) => {
      if (!visible || items.length === 0) return
      if (event.key === 'ArrowDown') {
        event.preventDefault()
        setActive((i) => (i + 1) % items.length)
      } else if (event.key === 'ArrowUp') {
        event.preventDefault()
        setActive((i) => (i - 1 + items.length) % items.length)
      } else if (event.key === 'Escape') {
        setVisible(false)
      } else if (event.key === 'Enter' || event.key === 'Tab') {
        const type = readType(editor)
        // character: Tab/Enter accept; scene/transition: only after arrow used — simplify: always accept on Enter if menu open and item selected
        if (event.key === 'Tab' && type !== 'character') return
        const item = items[active]
        if (!item) return
        event.preventDefault()
        event.stopPropagation()
        applyItem(editor, item)
        setVisible(false)
      }
    }

    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [editor, visible, items, active])

  if (!visible || items.length === 0) return null

  return (
    <div className="smarttype-menu" role="listbox">
      {items.map((item, idx) => (
        <button
          key={`${item.kind}-${item.label}-${idx}`}
          type="button"
          className={cn('smarttype-item', idx === active && 'is-active')}
          onMouseDown={(e) => {
            e.preventDefault()
            if (!editor) return
            applyItem(editor, item)
            setVisible(false)
          }}
        >
          <span>{item.label}</span>
          <em>{kindLabel(item.kind)}</em>
        </button>
      ))}
    </div>
  )
}

function kindLabel(kind: SmartTypeItem['kind']) {
  switch (kind) {
    case 'location':
      return '地点'
    case 'character':
      return '角色'
    case 'prefix':
      return '内外景'
    case 'time':
      return '时间'
    case 'transition':
      return '转换'
    case 'extension':
      return '扩展'
    default:
      return kind
  }
}

function applyItem(editor: Editor, item: SmartTypeItem) {
  const type = readType(editor)
  const current = getCurrentBlockText(editor)

  if (item.kind === 'extension') {
    const base = current.replace(/[（(]\s*$/, '')
    replaceCurrentBlockText(editor, `${base}${item.insert}`)
    return
  }

  if (item.kind === 'prefix') {
    replaceCurrentBlockText(editor, item.insert)
    return
  }

  if (item.kind === 'time') {
    const cleaned = current.replace(/\s*[·\-]\s*$/, '')
    replaceCurrentBlockText(editor, `${cleaned} · ${item.insert}`)
    return
  }

  if (item.kind === 'location') {
    // keep prefix, replace location segment
    const prefixMatch = current.match(/^(内景|外景|内\/外|INT\.|EXT\.|INT\.\/EXT\.)\s*/i)
    if (prefixMatch) {
      replaceCurrentBlockText(editor, `${prefixMatch[0].trim()} · ${item.insert} · `)
    } else {
      replaceCurrentBlockText(editor, item.insert)
    }
    return
  }

  if (type === 'action' || type === 'dialogue') {
    // replace trailing @partial with @Name
    const replaced = current.replace(/@([\u4e00-\u9fffA-Za-z0-9]*)$/, `@${item.insert}`)
    replaceCurrentBlockText(editor, replaced)
    return
  }

  if (type === 'character' || item.kind === 'character') {
    replaceCurrentBlockText(editor, item.insert)
    return
  }

  if (item.kind === 'transition') {
    replaceCurrentBlockText(editor, item.insert)
  }
}
