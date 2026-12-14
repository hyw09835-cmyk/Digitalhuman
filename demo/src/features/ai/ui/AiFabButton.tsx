import { useRef, useState, type CSSProperties, type MouseEvent } from 'react'
import { Loader2, Sparkles } from 'lucide-react'
import { cn } from '@/shared/lib/cn'
import '@/shared/ui/micro-button/micro-button.scss'

interface Ripple {
  id: number
  x: number
  y: number
  size: number
}

interface Props {
  open: boolean
  busy?: boolean
  onToggle: () => void
}

/** AI FAB — sits at viewport right; hides smoothly when the command panel opens. */
export function AiFabButton({ open, busy = false, onToggle }: Props) {
  const ref = useRef<HTMLButtonElement>(null)
  const [ripples, setRipples] = useState<Ripple[]>([])
  const [magnet, setMagnet] = useState({ x: 0, y: 0 })

  const spawnRipple = (e: MouseEvent<HTMLButtonElement>) => {
    const el = ref.current
    if (!el) return
    const rect = el.getBoundingClientRect()
    const size = Math.max(rect.width, rect.height) * 2.2
    const id = Date.now()
    setRipples((prev) => [
      ...prev,
      {
        id,
        x: e.clientX - rect.left - size / 2,
        y: e.clientY - rect.top - size / 2,
        size,
      },
    ])
    window.setTimeout(() => {
      setRipples((prev) => prev.filter((r) => r.id !== id))
    }, 560)
  }

  const style = {
    '--mx': `${open || busy ? 0 : magnet.x}px`,
    '--my': `${open || busy ? 0 : magnet.y}px`,
  } as CSSProperties

  return (
    <button
      ref={ref}
      type="button"
      className={cn(
        'mb ai-fab mb-ai mb--ripple',
        open && 'is-panel-open',
        busy && 'is-loading',
      )}
      aria-expanded={open}
      aria-hidden={open}
      tabIndex={open ? -1 : 0}
      aria-label="打开 AI 命令编写"
      style={style}
      onClick={(e) => {
        if (open) return
        spawnRipple(e)
        onToggle()
      }}
      onMouseMove={(e) => {
        if (open || busy) return
        const el = ref.current
        if (!el) return
        const rect = el.getBoundingClientRect()
        const x = e.clientX - (rect.left + rect.width / 2)
        const y = e.clientY - (rect.top + rect.height / 2)
        setMagnet({ x: x * 0.12, y: y * 0.12 })
      }}
      onMouseLeave={() => setMagnet({ x: 0, y: 0 })}
    >
      {ripples.map((r) => (
        <span
          key={r.id}
          className="mb__ripple"
          style={{ left: r.x, top: r.y, width: r.size, height: r.size }}
        />
      ))}
      <span className="mb__label">
        {busy ? (
          <>
            <Loader2 className="spin" size={16} />
            执行中
          </>
        ) : (
          <>
            <span className="mb__icon">
              <Sparkles size={16} />
            </span>
            AI 助手
          </>
        )}
      </span>
    </button>
  )
}
