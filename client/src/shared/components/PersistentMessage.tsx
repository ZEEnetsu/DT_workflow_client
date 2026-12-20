import { useEffect, useRef, useState } from 'react'
import { X } from 'lucide-react'
import { useOptionalAuth } from '../../state/auth'
import { messageKey } from './message-storage'

type Kind = 'error' | 'warning' | 'success'
type SavedMessage = { text: string; kind: Kind; dismissed?: boolean }

function read(key: string): SavedMessage | null {
  try {
    const item = JSON.parse(sessionStorage.getItem(key) ?? 'null') as SavedMessage | null
    return item && typeof item.text === 'string' && ['error', 'warning', 'success'].includes(item.kind) ? item : null
  } catch { return null }
}

/** A standalone message stays visible through reloads in this tab until closed. */
export function PersistentMessage({ scope, text, kind = 'error', className = '', onDismiss, closeLabel = 'Dismiss message', actionLabel, onAction }: {
  scope: string; text?: string | null; kind?: Kind; className?: string; onDismiss?: () => void; closeLabel?: string; actionLabel?: string; onAction?: () => void
}) {
  const auth = useOptionalAuth()
  const userId = auth?.profile?.user.id ?? 'signed-out'
  const key = messageKey(userId, scope)
  const [shown, setShown] = useState<SavedMessage | null>(() => { const saved = read(key); return saved?.dismissed ? null : saved })
  const previous = useRef<{ key: string; text: string } | null>(null)

  useEffect(() => { const saved = read(key); setShown(saved?.dismissed ? null : saved) }, [key])
  useEffect(() => {
    const prior = previous.current?.key === key ? previous.current.text : null
    const moved = previous.current?.key !== key && previous.current?.text === text
    previous.current = { key, text: text ?? '' }
    if (moved) return
    if (!text) {
      if (read(key)?.dismissed) try { sessionStorage.removeItem(key) } catch { /* Optional storage. */ }
      return
    }
    const saved = read(key)
    if (saved?.dismissed && saved.text === text && saved.kind === kind && prior !== '') return
    const item = { text, kind }
    setShown(item)
    try { sessionStorage.setItem(key, JSON.stringify(item)) } catch { /* Still dismissible in memory. */ }
  }, [key, text, kind])

  const dismiss = () => {
    setShown(null)
    try { sessionStorage.setItem(key, JSON.stringify({ ...shown, dismissed: true })) } catch { /* In-memory dismissal still works. */ }
    onDismiss?.()
  }
  if (!shown) return null
  const visual = className || (shown.kind === 'success' ? 'rounded-lg bg-positive-soft px-3 py-2 text-small font-semibold text-positive-ink' : shown.kind === 'warning' ? 'rounded-lg bg-warning-soft px-3 py-2 text-small font-semibold text-warning-ink' : 'rounded-lg bg-danger-soft px-3 py-2 text-small font-semibold text-danger-ink')
  return <div role={shown.kind === 'success' ? 'status' : 'alert'} className={`flex items-start gap-3 ${visual}`}>
    <span className="min-w-0 flex-1">{shown.text}</span>
    {actionLabel && onAction && <button type="button" className="shrink-0 rounded-md px-1 text-small font-bold underline hover:no-underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-line)]" onClick={onAction}>{actionLabel}</button>}
    <button type="button" aria-label={closeLabel} title={closeLabel} className="grid size-6 shrink-0 place-items-center rounded-md text-current opacity-70 hover:opacity-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-line)]" onClick={dismiss}><X size={15} aria-hidden="true" /></button>
  </div>
}
