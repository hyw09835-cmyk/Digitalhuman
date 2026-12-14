import { createId } from '@/shared/lib/id'
import {
  blocksToHtml,
  fountainToBlocks,
  htmlToBlocks,
  plainTextFromBlocks,
} from '@/features/editor/lib/fountain'
import { extractOutlineFromScript } from '@/features/editor/lib/stats'
import { autoFormatLine } from '@/features/editor/lib/smarttype'
import { useEditorBridge } from '@/features/editor/model/editor-bridge'
import { revealScriptIntoEditor } from '@/features/editor/lib/stream-reveal'
import { useProjectStore } from '@/entities/project/model/store'
import type { ScreenplayElementType } from '@/shared/types/screenplay'

export type AgentToolName =
  | 'update_project_info'
  | 'update_outline'
  | 'delete_script_nodes'
  | 'insert_script_nodes'
  | 'replace_script'
  | 'normalize_format'
  | 'summarize_outline'

export interface AgentToolCall {
  id: string
  name: AgentToolName
  label: string
  args: Record<string, unknown>
  status: 'pending' | 'running' | 'done' | 'error'
  detail?: string
}

export const TOOL_LABELS: Record<AgentToolName, string> = {
  update_project_info: '修改项目信息',
  update_outline: '修改大纲',
  delete_script_nodes: '删除剧本节点',
  insert_script_nodes: '插入剧本节点',
  replace_script: '替换剧本正文',
  normalize_format: '整理格式',
  summarize_outline: '总结大纲',
}

export function toolLabel(name: string) {
  return TOOL_LABELS[name as AgentToolName] || name
}

/** Execute one tool against the live project + editor bridge. */
export async function executeAgentTool(
  name: AgentToolName,
  args: Record<string, unknown>,
): Promise<string> {
  const store = useProjectStore.getState()
  const bridge = useEditorBridge.getState()

  switch (name) {
    case 'update_project_info': {
      const title = String(args.title || '').trim()
      const kind = args.kind === 'movie' || args.kind === 'series' ? args.kind : null
      if (title) store.setTitle(title)
      if (kind) store.setKind(kind)
      return `项目信息已更新${title ? `：${title}` : ''}`
    }
    case 'update_outline': {
      const outline = String(args.outline || '').trim()
      if (!outline) throw new Error('大纲内容为空')
      store.setOutline(outline)
      return `大纲已写入（${outline.split('\n').filter(Boolean).length} 行）`
    }
    case 'summarize_outline': {
      const ep = store.getActiveEpisode()
      const outline = extractOutlineFromScript(ep.contentText)
      store.setOutline(outline)
      store.setDimension('outline')
      return `已根据场次总结大纲（${outline.split('\n').filter(Boolean).length} 条）`
    }
    case 'normalize_format': {
      const ep = store.getActiveEpisode()
      const blocks = htmlToBlocks(ep.contentHtml || `<p data-type="action">${ep.contentText}</p>`)
      const normalized = blocks.map((b) => ({
        ...b,
        text: autoFormatLine(b.type, b.text),
        type: inferType(b.type, b.text),
      }))
      const html = blocksToHtml(normalized)
      const plain = plainTextFromBlocks(normalized)
      store.replaceEpisodeScript(html, plain)
      if (bridge.editor && !bridge.editor.isDestroyed) {
        bridge.editor.commands.setContent(html, { emitUpdate: true })
      }
      return `已整理 ${normalized.length} 个节点格式`
    }
    case 'delete_script_nodes': {
      const match = String(args.match || args.contains || '').trim()
      const ep = store.getActiveEpisode()
      const blocks = htmlToBlocks(ep.contentHtml || `<p data-type="action">${ep.contentText}</p>`)
      const next = match
        ? blocks.filter((b) => !b.text.includes(match))
        : blocks.slice(0, Math.max(0, blocks.length - 1))
      if (next.length === blocks.length) throw new Error('未找到可删除节点')
      const html = blocksToHtml(next.length ? next : [{ type: 'action', text: '' }])
      const plain = plainTextFromBlocks(next)
      store.replaceEpisodeScript(html, plain)
      if (bridge.editor && !bridge.editor.isDestroyed) {
        bridge.editor.commands.setContent(html, { emitUpdate: true })
      }
      return `已删除 ${blocks.length - next.length} 个节点`
    }
    case 'insert_script_nodes': {
      const content = String(args.content || args.fountain || '').trim()
      if (!content) throw new Error('插入内容为空')
      const incoming = fountainToBlocks(content)
      const position = String(args.position || 'append')
      store.setDimension('script')
      await revealScriptIntoEditor(incoming, {
        mode: position === 'prepend' ? 'prepend' : 'append',
      })
      return `已插入 ${incoming.length} 个节点`
    }
    case 'replace_script': {
      const content = String(args.content || args.fountain || '').trim()
      if (!content) throw new Error('剧本内容为空')
      const blocks = fountainToBlocks(content)
      store.setDimension('script')
      await revealScriptIntoEditor(blocks, { mode: 'replace' })
      return `已替换整份剧本（${blocks.length} 节点）`
    }
    default:
      throw new Error(`未知工具：${name}`)
  }
}

function inferType(type: ScreenplayElementType, text: string): ScreenplayElementType {
  const t = text.trim()
  if (/^(INT\.|EXT\.|内景|外景|内\/外)/i.test(t)) return 'scene_heading'
  if (/^(CUT TO|FADE|切至|淡出|淡入)/i.test(t)) return 'transition'
  if (/^[（(].+[）)]$/.test(t)) return 'parenthetical'
  return type
}

export function makeToolCall(
  name: AgentToolName,
  args: Record<string, unknown> = {},
): AgentToolCall {
  return {
    id: createId('tool'),
    name,
    label: TOOL_LABELS[name],
    args,
    status: 'pending',
  }
}
