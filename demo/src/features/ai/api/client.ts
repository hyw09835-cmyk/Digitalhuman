import type { GenerateBrief } from '@/shared/types/screenplay'
import {
  deepseekGenerateScript,
  deepseekTransform,
  isDeepSeekConfigured,
} from '@/features/ai/api/deepseek'

export type AiProvider = 'deepseek'

export function resolveAiProvider(): AiProvider {
  return 'deepseek'
}

export async function generateScreenplay(brief: GenerateBrief): Promise<{
  text: string
  provider: AiProvider
}> {
  if (!isDeepSeekConfigured()) {
    throw new Error('未配置 API Key。请在 AI 面板设置中填写。')
  }
  const text = await deepseekGenerateScript(brief)
  return { text, provider: 'deepseek' }
}

export async function transformSelection(
  selection: string,
  mode: 'rewrite' | 'expand' | 'describe',
): Promise<{ text: string; provider: AiProvider }> {
  if (!isDeepSeekConfigured()) {
    throw new Error('未配置 API Key。请在 AI 面板设置中填写。')
  }
  const text = await deepseekTransform(selection, mode)
  return { text, provider: 'deepseek' }
}
