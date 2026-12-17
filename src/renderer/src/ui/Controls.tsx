import type { ReactNode } from 'react'

export function Btn({
  children,
  onClick,
  title,
  variant,
  disabled,
  className
}: {
  children: ReactNode
  onClick?: () => void
  title?: string
  variant?: 'primary' | 'warn' | 'toggled' | 'icon'
  disabled?: boolean
  className?: string
}): ReactNode {
  const classes = ['btn']
  if (variant) classes.push(variant)
  if (className) classes.push(className)
  return (
    <button type="button" className={classes.join(' ')} onClick={onClick} title={title} disabled={disabled}>
      {children}
    </button>
  )
}

export function Row({
  label,
  hint,
  children,
  stacked
}: {
  label?: ReactNode
  hint?: ReactNode
  children: ReactNode
  stacked?: boolean
}): ReactNode {
  return (
    <div className={stacked ? 'row stacked' : 'row'}>
      <div className="label">
        {label}
        {hint ? <span className="hint">{hint}</span> : null}
      </div>
      <div className="control">{children}</div>
    </div>
  )
}

export function Slider({
  value,
  min,
  max,
  step = 1,
  onChange,
  format
}: {
  value: number
  min: number
  max: number
  step?: number
  onChange: (value: number) => void
  format?: (value: number) => string
}): ReactNode {
  return (
    <div className="slider">
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(event) => onChange(Number(event.target.value))}
      />
      <span className="value">{format ? format(value) : String(value)}</span>
    </div>
  )
}

export function Toggle({
  checked,
  onChange,
  label
}: {
  checked: boolean
  onChange: (value: boolean) => void
  label?: ReactNode
}): ReactNode {
  return (
    <label className="switch">
      <input type="checkbox" checked={checked} onChange={(event) => onChange(event.target.checked)} />
      <span className="track" />
      {label ? <span>{label}</span> : null}
    </label>
  )
}

export function Select<T extends string>({
  value,
  options,
  onChange,
  width
}: {
  value: T
  options: Array<{ value: T; label: string }>
  onChange: (value: T) => void
  width?: number
}): ReactNode {
  return (
    <select
      value={value}
      style={width ? { width } : undefined}
      onChange={(event) => onChange(event.target.value as T)}
    >
      {options.map((option) => (
        <option key={option.value} value={option.value}>
          {option.label}
        </option>
      ))}
    </select>
  )
}

export function Segmented<T extends string>({
  value,
  options,
  onChange
}: {
  value: T
  options: Array<{ value: T; label: string; title?: string }>
  onChange: (value: T) => void
}): ReactNode {
  return (
    <div className="segmented">
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          title={option.title}
          className={option.value === value ? 'active' : ''}
          onClick={() => onChange(option.value)}
        >
          {option.label}
        </button>
      ))}
    </div>
  )
}

export function NumberField({
  value,
  onChange,
  min,
  max,
  step = 1,
  width = 76,
  suffix
}: {
  value: number
  onChange: (value: number) => void
  min?: number
  max?: number
  step?: number
  width?: number
  suffix?: string
}): ReactNode {
  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
      <input
        type="number"
        value={Number.isFinite(value) ? value : 0}
        min={min}
        max={max}
        step={step}
        style={{ width }}
        onChange={(event) => onChange(Number(event.target.value))}
      />
      {suffix ? <span className="meta">{suffix}</span> : null}
    </span>
  )
}

export function Section({ title, children }: { title: string; children: ReactNode }): ReactNode {
  return (
    <div className="section">
      <h3>{title}</h3>
      {children}
    </div>
  )
}
