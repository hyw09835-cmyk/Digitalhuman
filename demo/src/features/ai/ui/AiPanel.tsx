import { useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowUp,
  Check,
  ChevronDown,
  ChevronRight,
  Crown,
  Globe2,
  Layers,
  Loader2,
  Maximize2,
  Minus,
  Plus,
  Settings2,
  Sparkles,
  X,
} from 'lucide-react'
import { useAiStore } from '@/features/ai/model/store'
import {
  getDeepSeekApiKey,
  getDeepSeekBaseUrl,
  getDeepSeekModel,
  setDeepSeekApiKey,
  setDeepSeekBaseUrl,
  setDeepSeekModel,
} from '@/features/ai/api/deepseek-config'
import type { AgentTrace } from '@/features/ai/agent/runner'
import type { AgentToolCall } from '@/features/ai/agent/tools'
import { useProjectStore } from '@/entities/project/model/store'
import { cn } from '@/shared/lib/cn'

interface Props {
  onApplyScript: (plain: string) => void
}

export function AiPanel({ onApplyScript }: Props) {
  const open = useAiStore((s) => s.open)
  const settingsOpen = useAiStore((s) => s.settingsOpen)
  const setOpen = useAiStore((s) => s.setOpen)
  const setSettingsOpen = useAiStore((s) => s.setSettingsOpen)
  const busy = useAiStore((s) => s.busy)
  const traces = useAiStore((s) => s.traces)
  const configured = useAiStore((s) => s.configured)
  const error = useAiStore((s) => s.error)
  const lastGeneratedPlain = useAiStore((s) => s.lastGeneratedPlain)
  const clearError = useAiStore((s) => s.clearError)
  const refreshConfig = useAiStore((s) => s.refreshConfig)
  const runAutomation = useAiStore((s) => s.runAutomation)
  const newChat = useAiStore((s) => s.newChat)
  const projectTitle = useProjectStore((s) => s.project.title)

  const [instruction, setInstruction] = useState('')
  const [minimized, setMinimized] = useState(false)
  const [apiKey, setApiKey] = useState(() => getDeepSeekApiKey())
  const [baseUrl, setBaseUrl] = useState(() => getDeepSeekBaseUrl())
  const [model, setModel] = useState(() => getDeepSeekModel())
  const scrollerRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLTextAreaElement>(null)

  const chatTitle = useMemo(() => {
    const lastUser = [...traces].reverse().find((t) => t.kind === 'user')
    if (lastUser?.content) {
      const t = lastUser.content.trim()
      return t.length > 22 ? `${t.slice(0, 22)}…` : t
    }
    return projectTitle ? `编写「${projectTitle}」` : '命令编写剧本'
  }, [traces, projectTitle])

  const hasConversation = traces.some((t) => t.kind === 'user')

  useEffect(() => {
    const el = scrollerRef.current
    if (!el) return
    el.scrollTop = el.scrollHeight
  }, [traces, busy])

  useEffect(() => {
    if (open && !settingsOpen && !minimized) {
      window.setTimeout(() => inputRef.current?.focus(), 40)
    }
  }, [open, settingsOpen, minimized])

  if (!open) return null

  const submit = async (text: string) => {
    const value = text.trim()
    if (!value || busy) return
    if (!configured) {
      setSettingsOpen(true)
      return
    }
    setInstruction('')
    setMinimized(false)
    await runAutomation(value)
  }

  return (
    <div
      className={cn('ai-command-panel', minimized && 'is-minimized')}
      role="dialog"
      aria-label="AI 命令编写"
    >
      <header className="ai-command-head">
        <div className="ai-command-title">
          <strong title={chatTitle}>{chatTitle}</strong>
        </div>
        <div className="ai-command-actions">
          <button type="button" title="新对话" onClick={newChat} aria-label="新对话">
            <Plus size={15} />
          </button>
          <button
            type="button"
            title="设置"
            onClick={() => {
              setMinimized(false)
              setSettingsOpen(!settingsOpen)
            }}
            aria-label="设置"
          >
            <Settings2 size={15} />
          </button>
          <button
            type="button"
            title={minimized ? '展开' : '最小化'}
            onClick={() => setMinimized((v) => !v)}
            aria-label={minimized ? '展开' : '最小化'}
          >
            {minimized ? <Maximize2 size={15} /> : <Minus size={15} />}
          </button>
          <button type="button" title="关闭" onClick={() => setOpen(false)} aria-label="关闭">
            <X size={15} />
          </button>
        </div>
      </header>

      {!minimized && settingsOpen ? (
        <div className="ai-settings">
          <h4>AI 接口配置</h4>
          <label>
            API Key
            <input
              type="password"
              value={apiKey}
              placeholder="sk-..."
              onChange={(e) => setApiKey(e.target.value)}
            />
          </label>
          <label>
            Base URL
            <input value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)} />
          </label>
          <label>
            Model
            <input value={model} onChange={(e) => setModel(e.target.value)} />
          </label>
          <div className="ai-actions">
            <button
              type="button"
              className="btn-accent"
              onClick={() => {
                setDeepSeekApiKey(apiKey)
                setDeepSeekBaseUrl(baseUrl)
                setDeepSeekModel(model)
                refreshConfig()
                setSettingsOpen(false)
              }}
            >
              保存并启用
            </button>
            <button type="button" className="btn-ghost" onClick={() => setSettingsOpen(false)}>
              取消
            </button>
          </div>
        </div>
      ) : null}

      {!minimized && !settingsOpen ? (
        <>
          <div className="ai-command-body" ref={scrollerRef}>
            {!hasConversation && (
              <div className="ai-command-empty">
                <p>用一条命令编写或改写剧本。</p>
                <p className="muted">例如：根据世界观写开场三场戏，并更新大纲</p>
              </div>
            )}
            {traces.map((trace) => (
              <TraceBlock key={trace.id} trace={trace} />
            ))}
            {busy && (
              <div className="ai-msg assistant busy">
                <Loader2 className="spin" size={14} /> 正在执行命令…
              </div>
            )}
            {!busy && hasConversation && (
              <div className="ai-followups">
                <button
                  type="button"
                  className="follow-accent"
                  disabled={busy}
                  onClick={() => void submit('接着写下一场，追加到剧本末尾，并同步大纲')}
                >
                  接着写下一场 →
                </button>
                {lastGeneratedPlain ? (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => onApplyScript(lastGeneratedPlain)}
                  >
                    写入编辑器
                  </button>
                ) : null}
              </div>
            )}
          </div>

          {error && (
            <div className="ai-error">
              {error}
              <button type="button" onClick={clearError}>
                关闭
              </button>
            </div>
          )}

          <div className="ai-command-composer">
            <div className="ai-suggest-pills">
              <button type="button" disabled={busy} onClick={() => void submit('整理当前剧本格式')}>
                整理格式
              </button>
              <button type="button" disabled={busy} onClick={() => void submit('根据剧本总结大纲')}>
                总结大纲
              </button>
            </div>
            <form
              className="ai-command-box"
              onSubmit={(e) => {
                e.preventDefault()
                void submit(instruction)
              }}
            >
              <textarea
                ref={inputRef}
                value={instruction}
                onChange={(e) => setInstruction(e.target.value)}
                rows={2}
                placeholder="聆听艺术家的安排，随时吩咐…"
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault()
                    void submit(instruction)
                  }
                }}
              />
              <div className="ai-command-bar">
                <div className="ai-command-utils">
                  <button
                    type="button"
                    className="ai-util"
                    title="新对话"
                    onClick={newChat}
                    aria-label="新对话"
                  >
                    <Plus size={15} />
                  </button>
                  <button
                    type="button"
                    className="ai-util"
                    title="联网参考（演示）"
                    aria-label="联网参考"
                    onClick={() =>
                      setInstruction((v) =>
                        v.includes('参考公开资料') ? v : `${v}${v ? '\n' : ''}参考公开资料：`,
                      )
                    }
                  >
                    <Globe2 size={15} />
                  </button>
                  <button
                    type="button"
                    className="ai-util"
                    title="高级能力"
                    aria-label="高级能力"
                    onClick={() => setSettingsOpen(true)}
                  >
                    <Crown size={15} />
                  </button>
                  <button
                    type="button"
                    className="ai-util"
                    title="切换模型 / API"
                    aria-label="切换模型"
                    onClick={() => setSettingsOpen(true)}
                  >
                    <Layers size={15} />
                  </button>
                  <span className="ai-command-hint">
                    {configured ? 'AI 就绪' : '未配置 Key'}
                  </span>
                </div>
                <button
                  type="submit"
                  className="ai-send"
                  disabled={busy || !instruction.trim()}
                  aria-label="发送"
                >
                  {busy ? <Loader2 className="spin" size={16} /> : <ArrowUp size={16} />}
                </button>
              </div>
            </form>
          </div>
        </>
      ) : null}
    </div>
  )
}

function TraceBlock({ trace }: { trace: AgentTrace }) {
  if (trace.kind === 'user') {
    return <div className="ai-msg user">{trace.content}</div>
  }
  if (trace.kind === 'error') {
    return <div className="ai-msg error">{trace.content}</div>
  }
  if (trace.kind === 'assistant') {
    return <div className="ai-msg assistant prose">{trace.content}</div>
  }
  if (trace.kind === 'thinking') {
    return <ThinkingBlock ms={trace.thinkingMs || 0} text={trace.thinkingText || ''} />
  }
  if (trace.kind === 'tools') {
    return <ToolsBlock tools={trace.tools || []} />
  }
  return null
}

function ThinkingBlock({ ms, text }: { ms: number; text: string }) {
  const [open, setOpen] = useState(false)
  const seconds = Math.max(1, Math.round(ms / 1000) || 1)
  return (
    <div className="trace-card thinking">
      <button type="button" className="trace-toggle" onClick={() => setOpen((v) => !v)}>
        {open ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
        <Sparkles size={13} />
        <span>已思考 {seconds} 秒</span>
      </button>
      {open && <div className="trace-body">{text}</div>}
    </div>
  )
}

function ToolsBlock({ tools }: { tools: AgentToolCall[] }) {
  const [open, setOpen] = useState(true)
  const allDone = tools.length > 0 && tools.every((t) => t.status === 'done')
  return (
    <div className={cn('trace-card tools', allDone && 'is-done')}>
      <button type="button" className="trace-toggle" onClick={() => setOpen((v) => !v)}>
        {open ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
        <span>已调用 {tools.length} 个工具</span>
        {allDone ? <Check size={14} className="tool-ok trace-check" /> : null}
      </button>
      {open && (
        <ul className="tool-list">
          {tools.map((tool) => (
            <li key={tool.id} className={cn('tool-row', tool.status)}>
              <div className="tool-main">
                <strong>{tool.label}</strong>
                {tool.detail && <p>{tool.detail}</p>}
              </div>
              <ToolStatus status={tool.status} />
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

function ToolStatus({ status }: { status: AgentToolCall['status'] }) {
  if (status === 'done') return <Check size={15} className="tool-ok" />
  if (status === 'running') return <Loader2 size={15} className="spin tool-run" />
  if (status === 'error') return <X size={15} className="tool-err" />
  return <span className="tool-dot" />
}
