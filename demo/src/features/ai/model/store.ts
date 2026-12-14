import { create } from 'zustand'
import { createId } from '@/shared/lib/id'
import { transformSelection } from '@/features/ai/api/client'
import { isDeepSeekConfigured } from '@/features/ai/api/deepseek'
import { runAgentAutomation, type AgentTrace } from '@/features/ai/agent/runner'
import type { AiMessage, GenerateBrief } from '@/shared/types/screenplay'

interface AiState {
  open: boolean
  settingsOpen: boolean
  busy: boolean
  providerLabel: string
  configured: boolean
  messages: AiMessage[]
  traces: AgentTrace[]
  lastGeneratedPlain: string | null
  error: string | null

  setOpen: (open: boolean) => void
  setSettingsOpen: (open: boolean) => void
  refreshConfig: () => void
  clearError: () => void
  newChat: () => void
  runAutomation: (instruction: string) => Promise<void>
  generateFromBrief: (brief: GenerateBrief) => Promise<string | null>
  runTransform: (
    selection: string,
    mode: 'rewrite' | 'expand' | 'describe',
  ) => Promise<string | null>
}

function pushMsg(messages: AiMessage[], role: AiMessage['role'], content: string): AiMessage[] {
  return [
    ...messages,
    {
      id: createId('msg'),
      role,
      content,
      createdAt: new Date().toISOString(),
    },
  ]
}

export const useAiStore = create<AiState>((set, get) => ({
  open: false,
  settingsOpen: false,
  busy: false,
  providerLabel: 'AI',
  configured: isDeepSeekConfigured(),
  messages: [],
  traces: [],
  lastGeneratedPlain: null,
  error: null,

  setOpen: (open) => set({ open }),
  setSettingsOpen: (settingsOpen) => set({ settingsOpen }),
  refreshConfig: () => set({ configured: isDeepSeekConfigured() }),
  clearError: () => set({ error: null }),

  newChat: () =>
    set({
      traces: [],
      lastGeneratedPlain: null,
      error: null,
    }),

  runAutomation: async (instruction) => {
    const text = instruction.trim()
    if (!text) {
      set({ error: '请输入指令' })
      return
    }
    if (!get().configured) {
      set({ error: '请先配置 API Key', settingsOpen: true, open: true })
      return
    }

    set({ busy: true, error: null, open: true })
    const baseTraces = get().traces
    try {
      await runAgentAutomation(
        text,
        (turnTraces) => {
          set({ traces: [...baseTraces, ...turnTraces] })
        },
        {
          onScriptWritten: (content) => set({ lastGeneratedPlain: content }),
        },
      )
      set({ busy: false, providerLabel: 'AI' })
    } catch (e) {
      const message = e instanceof Error ? e.message : '自动化失败'
      set({ busy: false, error: message })
    }
  },

  generateFromBrief: async (brief) => {
    if (!brief.premise.trim()) {
      set({ error: '请先填写故事前提' })
      return null
    }
    const instruction = [
      `请根据以下设定生成开场剧本（2-4场），替换当前剧本，并更新大纲与项目标题：`,
      `故事：${brief.premise}`,
      brief.protagonist ? `主角：${brief.protagonist}` : '',
      brief.antagonist ? `对手：${brief.antagonist}` : '',
      brief.tone ? `基调：${brief.tone}` : '',
      brief.worldviewContext ? `请遵守世界观约束。` : '',
    ]
      .filter(Boolean)
      .join('\n')

    await get().runAutomation(instruction)
    return get().lastGeneratedPlain
  },

  runTransform: async (selection, mode) => {
    if (!selection.trim()) {
      set({ error: '请先选中或定位一段剧本文本' })
      return null
    }
    const label = mode === 'rewrite' ? '改写' : mode === 'expand' ? '扩写' : '描写'
    set((s) => ({
      busy: true,
      error: null,
      open: true,
      messages: pushMsg(s.messages, 'user', `${label}选区`),
    }))
    try {
      const { text } = await transformSelection(selection, mode)
      set((s) => ({
        busy: false,
        lastGeneratedPlain: text,
        messages: pushMsg(s.messages, 'assistant', `${label}完成`),
        traces: [
          ...s.traces,
          {
            id: createId('tr'),
            kind: 'user',
            createdAt: new Date().toISOString(),
            content: `${label}选区`,
          },
          {
            id: createId('tr'),
            kind: 'thinking',
            createdAt: new Date().toISOString(),
            thinkingMs: 800,
            thinkingText: `针对选区执行${label}，保持剧本格式与人物声音。`,
          },
          {
            id: createId('tr'),
            kind: 'assistant',
            createdAt: new Date().toISOString(),
            content: `${label}完成。可点「写入最近生成稿」或由左侧按钮直接替换选区。\n\n${text.slice(0, 600)}${text.length > 600 ? '…' : ''}`,
          },
        ],
      }))
      return text
    } catch (e) {
      const message = e instanceof Error ? e.message : '处理失败'
      set({ busy: false, error: message })
      return null
    }
  },
}))
