export type ExportContentKind =
  | 'script'
  | 'outline'
  | 'beats'
  | 'scenes'
  | 'storyboard'
  | 'cast'
  | 'locations'
  | 'props'

export type ExportFileFormat = 'pdf' | 'docx' | 'txt' | 'fdx' | 'png'

export const EXPORT_CONTENT_OPTIONS: Array<{
  id: ExportContentKind
  label: string
}> = [
  { id: 'script', label: '剧本' },
  { id: 'outline', label: '大纲' },
  { id: 'beats', label: '节拍' },
  { id: 'scenes', label: '场次' },
  { id: 'storyboard', label: '分镜板' },
  { id: 'cast', label: '选角表' },
  { id: 'locations', label: '勘景簿' },
  { id: 'props', label: '道具表' },
]

export const EXPORT_FORMAT_OPTIONS: Array<{
  id: ExportFileFormat
  label: string
  hint: string
}> = [
  { id: 'pdf', label: 'PDF', hint: '便于阅读与打印' },
  { id: 'docx', label: 'DOCX', hint: '可用 Word 打开编辑' },
  { id: 'txt', label: 'TXT', hint: '纯文本 / Fountain 友好' },
  { id: 'fdx', label: 'FDX', hint: 'Final Draft 互通' },
  { id: 'png', label: 'PNG', hint: '截取当前工作区画面' },
]
