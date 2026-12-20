import { useEffect, useRef, type ReactNode } from 'react'
import { X } from 'lucide-react'
import { Mark, type Signal } from './Status'

/**
 * A short message at the bottom. Good news leaves by itself after six seconds, but never while the mouse or the focus
 * is on it. A problem stays until it is closed.
 */
export function Toast({ signal, children, action, onClose, seconds = 6 }: { signal: Signal; children: ReactNode; action?: { label: string; onSelect: () => void }; onClose: () => void; seconds?: number }) {
  const close = useRef(onClose)
  close.current = onClose
  const stays = signal === 'problem'
  const timer = useRef(0)
  const start = () => { if (!stays) timer.current = window.setTimeout(() => close.current(), seconds * 1000) }
  const hold = () => window.clearTimeout(timer.current)
  useEffect(() => { start(); return hold }, [children, signal])
  return <div className="ui-toast" data-s={signal} role={stays ? 'alert' : 'status'} onMouseEnter={hold} onMouseLeave={start} onFocus={hold} onBlur={start}>
    <Mark signal={signal} /><span>{children}</span>
    {action && <button type="button" onClick={action.onSelect}>{action.label}</button>}
    <button type="button" aria-label="Dismiss message" title="Dismiss message" onClick={onClose}><X size={16} aria-hidden="true" /></button>
  </div>
}
