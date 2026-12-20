import { useEffect, useRef, useState } from 'react'
import { useOptionalAuth } from '../../state/auth'
import { Message } from '../ui/Message'
import { messageKey } from './message-storage'

type Kind = 'error' | 'warning' | 'success'
const SIGNAL = { error: 'problem', warning: 'todo', success: 'done' } as const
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
  return <Message signal={SIGNAL[shown.kind]} className={className} closeLabel={closeLabel} onClose={dismiss} action={actionLabel && onAction ? { label: actionLabel, onSelect: onAction } : undefined}>{shown.text}</Message>
}
