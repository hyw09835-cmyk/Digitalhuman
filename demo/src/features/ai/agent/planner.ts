import { getDeepSeekApiKey, getDeepSeekBaseUrl, getDeepSeekModel } from '@/features/ai/api/deepseek-config'
import { worldviewToBriefText } from '@/features/worldview/model/fields'
import { useProjectStore } from '@/entities/project/model/store'
import type { AgentToolCall, AgentToolName } from '@/features/ai/agent/tools'
import { makeToolCall, TOOL_LABELS } from '@/features/ai/agent/tools'

export interface AgentPlan {
  thinking: string
  tools: AgentToolCall[]
}

const PLANNER_SYSTEM = `你是剧本工作区 Agent。你不能直接改文件，只能通过工具。
可用工具（name 必须精确）：
- update_project_info: args { title?, kind?: "movie"|"series" }
- update_outline: args { outline: string }  // 多行大纲
- summarize_outline: args {}  // 根据现有剧本场次总结
- normalize_format: args {}  // 整理当前剧本格式
- delete_script_nodes: args { match?: string }  // 删除包含 match 的节点；无 match 则删最后一节
- insert_script_nodes: args { content: string, position?: "append"|"prepend" }
  // content 用亚洲剧本纯文本/Fountain：场次、动作、角色、对白
- replace_script: args { content: string }  // 整稿替换

请只输出 JSON（不要 markdown 代码块）：
{
  "thinking": "简短思考过程，中文，2-5句",
  "tools": [
    { "name": "工具名", "args": { ... } }
  ]
}

规则：
1. 工具数量 1-6 个，按执行顺序排列。
2. 生成新剧本必须用 replace_script，args.content 写完整开场剧本（至少 2 场），亚洲格式：
   内景 · 地点 · 夜
   动作行
   角色名
   （括号）
   对白
3. 同时更新大纲时再跟 update_outline；改标题用 update_project_info。
4. 用户只要整理格式 → 仅 normalize_format；只要总结大纲 → 仅 summarize_outline。
5. thinking 用中文，像编剧在拆步骤（会显示为「已思考 N 秒」）。
6. 严禁输出 markdown 代码块；只输出一个 JSON 对象。`

function buildContext(): string {
  const s = useProjectStore.getState()
  const ep = s.getActiveEpisode()
  const wv = worldviewToBriefText(s.worldview)
  return [
    `项目标题：${s.project.title}`,
    `类型：${s.project.kind}`,
    `当前分集：${ep.title}`,
    `大纲：\n${ep.outline || '（空）'}`,
    `剧本正文（截断）：\n${ep.contentText.slice(0, 2500) || '（空）'}`,
    wv ? `世界观摘要：\n${wv.slice(0, 1200)}` : '',
  ]
    .filter(Boolean)
    .join('\n\n')
}

export async function planAgentTurn(userMessage: string): Promise<AgentPlan> {
  const apiKey = getDeepSeekApiKey()
  if (!apiKey) throw new Error('请先配置 API Key')

  const baseUrl = getDeepSeekBaseUrl().replace(/\/$/, '')
  const model = getDeepSeekModel()

  const res = await fetch(`${baseUrl}/v1/chat/completions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model,
      temperature: 0.4,
      messages: [
        { role: 'system', content: PLANNER_SYSTEM },
        {
          role: 'user',
          content: `【工作区上下文】\n${buildContext()}\n\n【用户指令】\n${userMessage}`,
        },
      ],
    }),
  })

  if (!res.ok) {
    const detail = await res.text()
    throw new Error(`AI 接口 ${res.status}: ${detail.slice(0, 240)}`)
  }

  const data = (await res.json()) as {
    choices?: Array<{ message?: { content?: string } }>
  }
  const raw = data.choices?.[0]?.message?.content?.trim()
  if (!raw) throw new Error('规划结果为空')

  return parsePlan(raw, userMessage)
}

function parsePlan(raw: string, userMessage: string): AgentPlan {
  const jsonText = extractJson(raw)
  try {
    const parsed = JSON.parse(jsonText) as {
      thinking?: string
      tools?: Array<{ name?: string; args?: Record<string, unknown> }>
    }
    const tools = (parsed.tools || [])
      .map((t) => {
        const name = t.name as AgentToolName
        if (!TOOL_LABELS[name]) return null
        return makeToolCall(name, t.args || {})
      })
      .filter(Boolean) as AgentToolCall[]

    if (tools.length === 0) {
      return fallbackPlan(userMessage)
    }

    return {
      thinking: parsed.thinking?.trim() || '已根据指令规划工具步骤。',
      tools,
    }
  } catch {
    return fallbackPlan(userMessage)
  }
}

function extractJson(raw: string) {
  const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/)
  if (fenced?.[1]) return fenced[1].trim()
  const start = raw.indexOf('{')
  const end = raw.lastIndexOf('}')
  if (start >= 0 && end > start) return raw.slice(start, end + 1)
  return raw
}

/** Offline / parse-fail fallback for common shortcuts. */
export function fallbackPlan(userMessage: string): AgentPlan {
  const msg = userMessage.trim()
  if (/整理格式|规范格式|格式整理/.test(msg)) {
    return {
      thinking: '用户要求整理剧本格式，直接调用格式整理工具。',
      tools: [makeToolCall('normalize_format')],
    }
  }
  if (/总结大纲|生成大纲|同步大纲/.test(msg)) {
    return {
      thinking: '用户要求从剧本总结大纲，调用 summarize_outline。',
      tools: [makeToolCall('summarize_outline')],
    }
  }
  if (/清空|删除全部|重写开场/.test(msg) === false && /写|生成|开场|剧本/.test(msg)) {
    // Without model content we can only outline + ask replace with a stub hint
    return {
      thinking: '无法解析模型 JSON，改用本地兜底：先总结大纲，再提示重新发送生成指令。',
      tools: [makeToolCall('summarize_outline')],
    }
  }
  return {
    thinking: '未能解析工具计划。请配置 API Key 或改用「整理格式 / 总结大纲」快捷指令。',
    tools: [],
  }
}
