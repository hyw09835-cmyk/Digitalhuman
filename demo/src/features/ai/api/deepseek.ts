import type { GenerateBrief } from '@/shared/types/screenplay'
import {
  getDeepSeekApiKey,
  getDeepSeekBaseUrl,
  getDeepSeekModel,
  hasDeepSeekKey,
} from '@/features/ai/api/deepseek-config'

const SYSTEM_PROMPT = `你是专业影视编剧助手。请用中文输出标准剧本正文，不要解释，不要 markdown 代码块。
使用亚洲剧本友好格式：
- 场次标题：内景/外景 · 地点 · 日/夜
- 角色名单独成行
- 括号提示单独成行，如（低声）
- 对白在角色名下方
- 动作用可拍摄的具体行为描写`

export function isDeepSeekConfigured(): boolean {
  return hasDeepSeekKey()
}

async function chat(messages: Array<{ role: string; content: string }>): Promise<string> {
  const apiKey = getDeepSeekApiKey()
  if (!apiKey) {
    throw new Error('请先配置 API Key（点击右下角 AI → 设置）')
  }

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
      temperature: 0.8,
      messages,
    }),
  })

  if (!res.ok) {
    const detail = await res.text()
    throw new Error(`AI 接口 ${res.status}: ${detail.slice(0, 240)}`)
  }

  const data = (await res.json()) as {
    choices?: Array<{ message?: { content?: string } }>
  }
  const content = data.choices?.[0]?.message?.content?.trim()
  if (!content) throw new Error('AI 返回空内容')
  return content
}

export async function deepseekGenerateScript(brief: GenerateBrief): Promise<string> {
  const user = [
    `请根据以下 brief 生成一集短剧开场（约 2–4 场）：`,
    `故事：${brief.premise}`,
    brief.protagonist ? `主角：${brief.protagonist}` : '',
    brief.antagonist ? `对手/压力源：${brief.antagonist}` : '',
    brief.tone ? `基调：${brief.tone}` : '',
    brief.formatHint ? `体裁：${brief.formatHint}` : '体裁：短剧 / 系列剧',
    brief.worldviewContext
      ? `\n以下为项目世界观约束，请遵守且不要逐条复述：\n${brief.worldviewContext}`
      : '',
  ]
    .filter(Boolean)
    .join('\n')

  return chat([
    { role: 'system', content: SYSTEM_PROMPT },
    { role: 'user', content: user },
  ])
}

export async function deepseekTransform(
  selection: string,
  mode: 'rewrite' | 'expand' | 'describe',
): Promise<string> {
  const instruction =
    mode === 'expand'
      ? '扩写下列剧本片段，保持格式，增加可拍细节，不要解释。'
      : mode === 'describe'
        ? '把下列内容改写成更强的场面描写（仍保持剧本格式），不要解释。'
        : '改写下列剧本片段：收紧对白、强化冲突，保持格式，不要解释。'

  return chat([
    { role: 'system', content: SYSTEM_PROMPT },
    { role: 'user', content: `${instruction}\n\n${selection}` },
  ])
}
