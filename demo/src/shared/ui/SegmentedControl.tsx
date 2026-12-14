import { cn } from '@/shared/lib/cn'

interface Option<T extends string> {
  value: T
  label: string
}

interface Props<T extends string> {
  value: T
  options: Option<T>[]
  onChange: (value: T) => void
  size?: 'sm' | 'md'
}

export function SegmentedControl<T extends string>({
  value,
  options,
  onChange,
  size = 'sm',
}: Props<T>) {
  return (
    <div
      className={cn('seg', size === 'md' && 'seg-md')}
      role="group"
      style={{ gridTemplateColumns: `repeat(${Math.max(options.length, 1)}, 1fr)` }}
    >
      {options.map((opt) => (
        <button
          key={opt.value}
          type="button"
          className={cn('seg-item', value === opt.value && 'is-active')}
          onClick={() => onChange(opt.value)}
        >
          {opt.label}
        </button>
      ))}
    </div>
  )
}
