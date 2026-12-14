import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type MouseEvent,
  type ReactNode,
} from 'react'
import { Check, Loader2 } from 'lucide-react'
import { cn } from '@/shared/lib/cn'
import type { MicroEffectId } from '@/shared/ui/micro-button/types'
import '@/shared/ui/micro-button/micro-button.scss'

interface Ripple {
  id: number
  x: number
  y: number
  size: number
}

interface Props extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'onClick' | 'onDoubleClick'> {
  effect: MicroEffectId
  label?: string
  subLabel?: string
  icon?: ReactNode
  disabledTip?: string
  onClick?: (e: MouseEvent<HTMLButtonElement>) => void
  onDoubleClick?: (e: MouseEvent<HTMLButtonElement>) => void
  onArmed?: () => void
}

export function MicroButton({
  effect,
  label = '生成',
  subLabel = '立即执行',
  icon,
  disabledTip = '当前不可用',
  className,
  disabled,
  onClick,
  onDoubleClick,
  onArmed,
  children,
  ...rest
}: Props) {
  const rootRef = useRef<HTMLButtonElement>(null)
  const pressTimer = useRef<number | null>(null)
  const fillRaf = useRef<number | null>(null)
  const pressStarted = useRef(0)

  const [ripples, setRipples] = useState<Ripple[]>([])
  const [bounce, setBounce] = useState(false)
  const [fill, setFill] = useState(0)
  const [armed, setArmed] = useState(false)
  const [loading, setLoading] = useState(false)
  const [success, setSuccess] = useState(false)
  const [error, setError] = useState(false)
  const [magnet, setMagnet] = useState({ x: 0, y: 0 })

  const clearPress = () => {
    if (pressTimer.current) window.clearTimeout(pressTimer.current)
    if (fillRaf.current) window.cancelAnimationFrame(fillRaf.current)
    pressTimer.current = null
    fillRaf.current = null
    setFill(0)
    setArmed(false)
  }

  useEffect(() => () => clearPress(), [])

  const spawnRipple = (e: MouseEvent<HTMLButtonElement>) => {
    const el = rootRef.current
    if (!el) return
    const rect = el.getBoundingClientRect()
    const size = Math.max(rect.width, rect.height) * 2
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

  const runDemoCycle = async () => {
    if (effect === 'loading') {
      setLoading(true)
      await wait(1100)
      setLoading(false)
      return
    }
    if (effect === 'success') {
      setLoading(true)
      await wait(700)
      setLoading(false)
      setSuccess(true)
      await wait(1200)
      setSuccess(false)
      return
    }
    if (effect === 'error-shake') {
      setError(true)
      await wait(500)
      setError(false)
    }
  }

  const handleClick = (e: MouseEvent<HTMLButtonElement>) => {
    if (disabled) return
    if (effect === 'ripple') spawnRipple(e)
    if (effect === 'loading' || effect === 'success' || effect === 'error-shake') {
      void runDemoCycle()
    }
    onClick?.(e)
  }

  const handleDoubleClick = () => {
    if (effect !== 'double-bounce' || disabled) return
    setBounce(true)
    window.setTimeout(() => setBounce(false), 560)
  }

  const startLongPress = () => {
    if (effect !== 'longpress-fill' || disabled) return
    pressStarted.current = performance.now()
    setArmed(true)
    const tick = (now: number) => {
      const p = Math.min(1, (now - pressStarted.current) / 900)
      setFill(p * 100)
      if (p >= 1) {
        setArmed(false)
        onArmed?.()
        setFill(0)
        return
      }
      fillRaf.current = window.requestAnimationFrame(tick)
    }
    fillRaf.current = window.requestAnimationFrame(tick)
  }

  const onMagnetMove = useCallback(
    (e: MouseEvent<HTMLButtonElement>) => {
      if (effect !== 'magnetic' || disabled) return
      const el = rootRef.current
      if (!el) return
      const rect = el.getBoundingClientRect()
      const x = e.clientX - (rect.left + rect.width / 2)
      const y = e.clientY - (rect.top + rect.height / 2)
      setMagnet({ x: x * 0.22, y: y * 0.22 })
    },
    [effect, disabled],
  )

  const showLoading = loading
  const forceDisabled = effect === 'disabled-tip'

  return (
    <button
      ref={rootRef}
      type="button"
      className={cn(
        'mb',
        `mb--${effect}`,
        bounce && 'is-bounce',
        armed && 'is-armed',
        showLoading && 'is-loading',
        success && 'is-success',
        error && 'is-error',
        forceDisabled && 'is-disabled',
        className,
      )}
      disabled={forceDisabled || disabled || showLoading}
      style={effect === 'magnetic' ? { transform: `translate(${magnet.x}px, ${magnet.y}px)` } : undefined}
      onClick={handleClick}
      onDoubleClick={(e) => {
        handleDoubleClick()
        onDoubleClick?.(e)
      }}
      onMouseDown={startLongPress}
      onMouseUp={clearPress}
      onMouseLeave={() => {
        clearPress()
        if (effect === 'magnetic') setMagnet({ x: 0, y: 0 })
      }}
      onMouseMove={onMagnetMove}
      {...rest}
    >
      {effect === 'longpress-fill' && (
        <span className="mb__fill" style={{ width: `${fill}%` }} aria-hidden />
      )}

      {ripples.map((r) => (
        <span
          key={r.id}
          className="mb__ripple"
          style={{ left: r.x, top: r.y, width: r.size, height: r.size }}
        />
      ))}

      <span className="mb__label">
        {showLoading ? (
          <>
            <Loader2 className="spin" size={16} />
            生成中
          </>
        ) : success ? (
          <>
            <Check className="mb__check" size={16} />
            已完成
          </>
        ) : error ? (
          '生成失败'
        ) : (
          <>
            {icon ? <span className="mb__icon">{icon}</span> : null}
            {children ?? label}
          </>
        )}
      </span>

      {effect === 'text-rise' && <span className="mb__sub">{subLabel}</span>}
      {effect === 'disabled-tip' && <span className="mb__tip">{disabledTip}</span>}
    </button>
  )
}

function wait(ms: number) {
  return new Promise((r) => window.setTimeout(r, ms))
}
