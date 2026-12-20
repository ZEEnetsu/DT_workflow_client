import type { ReactNode } from 'react'
import { Mark, type Signal } from './Status'

export interface BarPart { key: string; label: string; count: number; signal: Signal; /** A second kind of the same signal. Rework always has stripes. */ stripes?: boolean }

/**
 * Pieces or steps as one thin bar, each kind in its signal colour, with the numbers below when there is room.
 * What `total` leaves over stays empty.
 */
export function Bar({ parts, total, label, legend = false, value }: { parts: readonly BarPart[]; total?: number; label?: string; legend?: boolean; /** What Excel gets for it. */ value?: string }) {
  const shown = parts.filter((part) => part.count > 0)
  const rest = Math.max(0, (total ?? 0) - shown.reduce((sum, part) => sum + part.count, 0))
  const text = shown.length ? shown.map((part) => `${part.label} ${part.count}`).join(', ') : 'No pieces'
  const bar = <span className="ui-bar" role="img" aria-label={label ? `${label}: ${text}` : text} data-export-value={value}>
    {shown.map((part) => <i key={part.key} data-s={part.signal} data-stripes={part.stripes || undefined} style={{ flexGrow: part.count }} title={`${part.label}: ${part.count}`} />)}
    {rest > 0 && <i data-rest="" style={{ flexGrow: rest }} />}
  </span>
  return legend ? <div className="grid min-w-0 gap-2">{bar}<Legend parts={shown} /></div> : bar
}

/** The name of each colour in a bar, with its number when there is one. */
export function Legend({ parts, label }: { parts: readonly (Omit<BarPart, 'count'> & { count?: number })[]; label?: string }) {
  return <ul className="ui-legend" aria-label={label}>{parts.map((part) => <li key={part.key}><i data-s={part.signal} data-stripes={part.stripes || undefined} aria-hidden="true" />{!!part.count && <b>{part.count}</b>}{part.label}</li>)}</ul>
}

/** One share of a whole, with the number inside. */
export function Ring({ share, signal = 'done', label, children, size = 92 }: { /** 0 to 1. */ share: number; signal?: Signal; label: string; children: ReactNode; size?: number }) {
  return <span className="ui-ring" data-s={signal} role="img" aria-label={label} style={{ width: size, height: size }}>
    <svg viewBox="0 0 92 92" aria-hidden="true"><circle cx="46" cy="46" r="41" />{share > 0 && <circle cx="46" cy="46" r="41" pathLength="100" data-value="" strokeDasharray={`${Math.min(1, share) * 100} 100`} />}</svg>
    <span>{children}</span>
  </span>
}

export interface Step { label: ReactNode; signal: Signal; /** A day or a price, below the name. */ note?: ReactNode; /** More on hover. */ title?: string; state?: string }

/** Where one thing stands on its way, from left to right. */
export function Steps({ items, label }: { items: readonly Step[]; label: string }) {
  return <ol className="ui-steps" aria-label={label}>{items.map((step, index) => <li key={index} data-s={step.signal} data-state={step.state} title={step.title}>
    <Mark signal={step.signal} /><span>{step.label}</span>{step.note && <small>{step.note}</small>}
  </li>)}</ol>
}
