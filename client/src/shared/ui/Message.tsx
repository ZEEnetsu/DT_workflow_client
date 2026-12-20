import type { ReactNode } from 'react'
import { I } from './icons'
import { Mark, type Signal } from './Status'

/** Something the page or a window has to say: the shape, what happened, then what to do. A problem is read out at once. */
export function Message({ signal = 'problem', title, children, action, onClose, closeLabel = 'Dismiss message', id, label, className = '', live = true }: {
  signal?: Signal
  title?: ReactNode
  children?: ReactNode
  action?: { label: string; onSelect: () => void }
  onClose?: () => void
  closeLabel?: string
  id?: string
  /** A name for the message when its title does not say enough. */
  label?: string
  className?: string
  /** Off for a fact that is simply there, such as a rule in a form. */
  live?: boolean
}) {
  return <div id={id} aria-label={label} className={`ui-msg ${className}`} data-s={signal} role={!live ? 'note' : signal === 'problem' || signal === 'todo' ? 'alert' : 'status'}>
    <Mark signal={signal} />
    <div>{title && <b>{title}</b>}{children}</div>
    {action && <button type="button" className="ui-msg-act" onClick={action.onSelect}>{action.label}</button>}
    {onClose && <button type="button" className="ui-msg-x" aria-label={closeLabel} title={closeLabel} onClick={onClose}><I.x size={15} aria-hidden="true" /></button>}
  </div>
}

const ART = {
  none: <><rect x="8" y="10" width="72" height="44" rx="6" /><path d="M8 24h72M30 24v30" /><path d="M38 34h26M38 44h16" opacity=".5" /></>,
  search: <><rect x="6" y="14" width="56" height="40" rx="6" opacity=".5" /><path d="M14 26h30M14 36h20" opacity=".5" /><circle cx="60" cy="32" r="13" /><path d="M69.5 41.5L80 52" /></>,
  done: <><rect x="8" y="10" width="72" height="44" rx="6" /><path d="M18 22l3 3 5-6M18 40l3 3 5-6M34 23h34M34 41h24" /></>,
}

/** Nothing to show: what that means, and the next step if there is one. */
export function Empty({ art = 'none', title, children, action }: { art?: keyof typeof ART; title: ReactNode; children?: ReactNode; action?: ReactNode }) {
  return <div className="ui-empty">
    <svg viewBox="0 0 88 64" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{ART[art]}</svg>
    <h3>{title}</h3>{children && <p>{children}</p>}{action && <div>{action}</div>}
  </div>
}

/** Rows that are on their way. */
export function Loading({ label = 'Loading…', rows = 5 }: { label?: string; rows?: number }) {
  return <div className="ui-skel" role="status"><span className="sr-only">{label}</span>{Array.from({ length: rows }, (_, index) => <div key={index} aria-hidden="true"><i /><i style={{ width: `${[24, 19, 28, 22, 26][index % 5]}%` }} /><i style={{ width: '14%' }} /><i style={{ width: `${[12, 16, 10][index % 3]}%` }} /></div>)}</div>
}
