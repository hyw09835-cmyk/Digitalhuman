const STORAGE_KEY = 'script_studio_deepseek_api_key'
const STORAGE_BASE = 'script_studio_deepseek_base_url'
const STORAGE_MODEL = 'script_studio_deepseek_model'

export function getDeepSeekApiKey(): string {
  const fromEnv = import.meta.env.VITE_DEEPSEEK_API_KEY?.trim()
  if (fromEnv) return fromEnv
  try {
    return localStorage.getItem(STORAGE_KEY)?.trim() || ''
  } catch {
    return ''
  }
}

export function setDeepSeekApiKey(key: string) {
  localStorage.setItem(STORAGE_KEY, key.trim())
}

export function getDeepSeekBaseUrl(): string {
  try {
    return (
      localStorage.getItem(STORAGE_BASE)?.trim() ||
      import.meta.env.VITE_DEEPSEEK_BASE_URL ||
      'https://api.deepseek.com'
    )
  } catch {
    return import.meta.env.VITE_DEEPSEEK_BASE_URL || 'https://api.deepseek.com'
  }
}

export function setDeepSeekBaseUrl(url: string) {
  localStorage.setItem(STORAGE_BASE, url.trim() || 'https://api.deepseek.com')
}

export function getDeepSeekModel(): string {
  try {
    return (
      localStorage.getItem(STORAGE_MODEL)?.trim() ||
      import.meta.env.VITE_DEEPSEEK_MODEL ||
      'deepseek-chat'
    )
  } catch {
    return import.meta.env.VITE_DEEPSEEK_MODEL || 'deepseek-chat'
  }
}

export function setDeepSeekModel(model: string) {
  localStorage.setItem(STORAGE_MODEL, model.trim() || 'deepseek-chat')
}

export function hasDeepSeekKey(): boolean {
  return Boolean(getDeepSeekApiKey())
}
