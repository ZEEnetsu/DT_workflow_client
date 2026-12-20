import type { ReactNode } from 'react'
import type { LucideIcon } from 'lucide-react'

/** The seven signals. Each has its own colour and its own shape, so colour is never the only difference. */
export type Signal = 'idle' | 'todo' | 'active' | 'hold' | 'rework' | 'problem' | 'done'

const gap = { fill: 'var(--mk, var(--surface))' }, line = { stroke: 'var(--mk, var(--surface))' }
const SHAPES: Record<Signal, ReactNode> = {
  idle: <circle cx="8" cy="8" r="5.6" fill="none" stroke="currentColor" strokeWidth="1.8" />,
  todo: <><path d="M6.9 1.3a1.55 1.55 0 0 1 2.2 0l5.6 5.6a1.55 1.55 0 0 1 0 2.2l-5.6 5.6a1.55 1.55 0 0 1-2.2 0L1.3 9.1a1.55 1.55 0 0 1 0-2.2z" fill="currentColor" /><circle cx="8" cy="8" r="1.9" style={gap} /></>,
  active: <><circle cx="8" cy="8" r="5.6" fill="none" stroke="currentColor" strokeWidth="1.8" /><path d="M8 4.2a3.8 3.8 0 0 1 0 7.6z" fill="currentColor" /></>,
  hold: <><rect x="1.4" y="1.4" width="13.2" height="13.2" rx="3" fill="currentColor" /><path d="M6 5v6M10 5v6" fill="none" style={line} strokeWidth="2" strokeLinecap="round" /></>,
  rework: <path d="M2.6 8a5.4 5.4 0 1 0 1.9-4.1L2.6 5.6M2.4 1.9v3.9h3.9" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />,
  problem: <><path d="M5.2 1h5.6L15 5.2v5.6L10.8 15H5.2L1 10.8V5.2z" fill="currentColor" /><path d="M8 4.4v4.2M8 11.4v.1" fill="none" style={line} strokeWidth="2" strokeLinecap="round" /></>,
  done: <><circle cx="8" cy="8" r="7" fill="currentColor" /><path d="M4.9 8.3l2.1 2.1 4.1-4.5" fill="none" style={line} strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" /></>,
}

export function Mark({ signal }: { signal: Signal }) {
  return <svg className="ui-mark" data-s={signal} viewBox="0 0 16 16" aria-hidden="true">{SHAPES[signal]}</svg>
}

export type Tone = 'neutral' | 'blue' | 'green' | 'amber' | 'red' | 'purple'
/** The colour names the domain code uses for its statuses, as signals. */
export const TONE_SIGNAL: Record<Tone, Signal> = { neutral: 'idle', blue: 'active', green: 'done', amber: 'todo', red: 'problem', purple: 'rework' }

/**
 * Where something stands: shape and word, and only a problem has a background. `note` is a quiet second line.
 * Use it once in a row, for what matters now.
 */
export function Status({ signal, children, note }: { signal: Signal; children: ReactNode; note?: ReactNode }) {
  return <span className="ui-status" data-s={signal}>
    <Mark signal={signal} /><span>{children}{note && <small>{note}</small>}</span>
  </span>
}

/**
 * How late something came or still is. Time stands beside the status and is loud only while it is still open:
 * more than two days late is a problem.
 */
export function Delay({ days, closed = false }: { days?: number; closed?: boolean }) {
  if (days === undefined) return <Nil />
  return <span className="ui-delay" data-s={closed || !days ? undefined : days > 2 ? 'problem' : 'todo'}>{days ? `${days} ${days === 1 ? 'day' : 'days'} late` : 'On time'}</span>
}

/** No value. Excel gets an empty cell for it. */
export const Nil = () => <span className="ui-nil">–</span>

/** A word about a thing that says nothing about where it stands: its kind, its revision. */
export function Tag({ children, icon: Icon, title }: { children: ReactNode; icon?: LucideIcon; title?: string }) {
  return <span className="ui-tag" title={title}>{Icon && <Icon size={13} aria-hidden="true" />}{children}</span>
}

/** One fact about the whole page, e.g. why nothing can be edited. */
export function Note({ signal, children }: { signal: Signal; children: ReactNode }) {
  return <p className="ui-note" data-s={signal}><Mark signal={signal} /><span>{children}</span></p>
}
