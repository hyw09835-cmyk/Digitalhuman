import { createId } from '@/shared/lib/id'
import { executeAgentTool, type AgentToolCall } from '@/features/ai/agent/tools'
import { fallbackPlan, planAgentTurn, type AgentPlan } from '@/features/ai/agent/planner'

export type TraceKind = 'user' | 'thinking' | 'tools' | 'assistant' | 'error'

export interface AgentTrace {
  id: string
  kind: TraceKind
  createdAt: string
  thinkingMs?: number
  thinkingText?: string
  tools?: AgentToolCall[]
  content?: string
}

export type TraceListener = (traces: AgentTrace[]) => void

function sleep(ms: number) {
  return new Promise((r) => setTimeout(r, ms))
}

export async function runAgentAutomation(
  userMessage: string,
  onUpdate: TraceListener,
  options?: {
    useModel?: boolean
    onScriptWritten?: (content: string) => void
  },
): Promise<AgentTrace[]> {
  const onScriptWritten = options?.onScriptWritten
  const traces: AgentTrace[] = []
  const push = (t: AgentTrace) => {
    traces.push(t)
    onUpdate([...traces])
  }
  const patchLast = (updater: (t: AgentTrace) => AgentTrace) => {
    const last = traces[traces.length - 1]
    if (!last) return
    traces[traces.length - 1] = updater(last)
    onUpdate([...traces])
  }

  push({
    id: createId('tr'),
    kind: 'user',
    createdAt: new Date().toISOString(),
    content: userMessage,
  })

  const thinkId = createId('tr')
  const thinkStarted = Date.now()
  push({
    id: thinkId,
    kind: 'thinking',
    createdAt: new Date().toISOString(),
    thinkingMs: 0,
    thinkingText: '正在分析工作区与指令…',
  })

  let plan: AgentPlan
  try {
    if (options?.useModel === false) {
      await sleep(400)
      plan = fallbackPlan(userMessage)
    } else {
      plan = await planAgentTurn(userMessage)
    }
  } catch (e) {
    const message = e instanceof Error ? e.message : '规划失败'
    plan = fallbackPlan(userMessage)
    if (plan.tools.length === 0) {
      patchLast((t) => ({
        ...t,
        thinkingMs: Date.now() - thinkStarted,
        thinkingText: message,
      }))
      push({
        id: createId('tr'),
        kind: 'error',
        createdAt: new Date().toISOString(),
        content: message,
      })
      return traces
    }
  }

  const thinkingMs = Date.now() - thinkStarted
  patchLast((t) => ({
    ...t,
    thinkingMs,
    thinkingText: plan.thinking,
  }))

  if (plan.tools.length === 0) {
    push({
      id: createId('tr'),
      kind: 'assistant',
      createdAt: new Date().toISOString(),
      content: plan.thinking || '没有可执行的工具步骤。',
    })
    return traces
  }

  push({
    id: createId('tr'),
    kind: 'tools',
    createdAt: new Date().toISOString(),
    tools: plan.tools.map((t) => ({ ...t, status: 'pending' as const })),
  })

  const results: string[] = []
  for (let i = 0; i < plan.tools.length; i++) {
    patchLast((t) => ({
      ...t,
      tools: (t.tools || []).map((tool, idx) =>
        idx === i ? { ...tool, status: 'running' } : tool,
      ),
    }))

    await sleep(280)

    const tool = plan.tools[i]!
    try {
      const detail = await executeAgentTool(tool.name, tool.args)
      results.push(`${tool.label}：${detail}`)
      const scriptContent = String(tool.args.content || tool.args.fountain || '')
      if (
        scriptContent &&
        (tool.name === 'replace_script' || tool.name === 'insert_script_nodes')
      ) {
        onScriptWritten?.(scriptContent)
      }
      patchLast((t) => ({
        ...t,
        tools: (t.tools || []).map((item, idx) =>
          idx === i ? { ...item, status: 'done', detail } : item,
        ),
      }))
    } catch (e) {
      const message = e instanceof Error ? e.message : '执行失败'
      patchLast((t) => ({
        ...t,
        tools: (t.tools || []).map((item, idx) =>
          idx === i ? { ...item, status: 'error', detail: message } : item,
        ),
      }))
      push({
        id: createId('tr'),
        kind: 'error',
        createdAt: new Date().toISOString(),
        content: `${tool.label}失败：${message}`,
      })
      return traces
    }
  }

  push({
    id: createId('tr'),
    kind: 'assistant',
    createdAt: new Date().toISOString(),
    content: `已完成 ${plan.tools.length} 步自动化：\n${results.map((r) => `· ${r}`).join('\n')}`,
  })

  return traces
}
