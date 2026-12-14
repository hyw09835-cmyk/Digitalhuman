import type { ScreenplayElementType } from '@/shared/types/screenplay'

export interface ElementMeta {
  type: ScreenplayElementType
  label: string
  shortLabel: string
  tip: string
}

/**
 * Element palette aligned with Trelby / KIT Scenarist / Fountain core types.
 * Each type maps to a concrete page layout (see editor.scss `.sp-*` + `.format-*`).
 */
export const ELEMENT_META: ElementMeta[] = [
  {
    type: 'scene_heading',
    label: '场次',
    shortLabel: '场次',
    tip: 'Scene Heading · 顶格加粗（好莱坞大写）',
  },
  {
    type: 'action',
    label: '动作',
    shortLabel: '动作',
    tip: 'Action · 全宽动作描写',
  },
  {
    type: 'character',
    label: '角色',
    shortLabel: '角色',
    tip: 'Character · 居中大写 / 亚洲左对齐',
  },
  {
    type: 'parenthetical',
    label: '括号',
    shortLabel: '括号',
    tip: 'Parenthetical · 对白上方表演提示',
  },
  {
    type: 'dialogue',
    label: '对话',
    shortLabel: '对话',
    tip: 'Dialogue · 缩进对白栏',
  },
  {
    type: 'transition',
    label: '转换',
    shortLabel: '转换',
    tip: 'Transition · 右对齐（切至 / CUT TO）',
  },
  {
    type: 'note',
    label: '注释',
    shortLabel: '注释',
    tip: 'Note · 灰斜备注，导出时可忽略',
  },
  {
    type: 'subtitle',
    label: '字幕',
    shortLabel: '字幕',
    tip: 'Lyrics / 字幕 · 居中字幕条',
  },
]

/** Final Draft–style Enter transitions (Trelby/KIT compatible). */
export const ENTER_NEXT: Record<ScreenplayElementType, ScreenplayElementType> = {
  scene_heading: 'action',
  action: 'action',
  character: 'dialogue',
  parenthetical: 'dialogue',
  dialogue: 'action',
  transition: 'scene_heading',
  note: 'action',
  subtitle: 'action',
}

/** Tab cycle order — mirrors industry “element picker” cycle. */
export const TAB_CYCLE: ScreenplayElementType[] = [
  'action',
  'character',
  'dialogue',
  'parenthetical',
  'scene_heading',
  'transition',
  'note',
  'subtitle',
]

export function nextOnTab(
  current: ScreenplayElementType,
  reverse = false,
): ScreenplayElementType {
  const idx = TAB_CYCLE.indexOf(current)
  if (idx < 0) return 'action'
  const delta = reverse ? -1 : 1
  const next = (idx + delta + TAB_CYCLE.length) % TAB_CYCLE.length
  return TAB_CYCLE[next]!
}
