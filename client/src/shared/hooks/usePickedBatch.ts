import { useEffect, useRef } from 'react'
import { useLocation, useNavigate } from 'react-router'

/**
 * "View all batches" comes back with the batch picked there (`location.state.pickBatch`). The page applies it
 * once through its own selector, then the state is cleared so a reload or Back does not pick it again.
 */
export function usePickedBatch(apply: (code: string) => void) {
  const location = useLocation()
  const navigate = useNavigate()
  const picked = (location.state as { pickBatch?: unknown } | null)?.pickBatch
  const latest = useRef(apply)
  latest.current = apply
  useEffect(() => {
    if (typeof picked !== 'string' || !picked) return
    latest.current(picked)
    navigate({ pathname: location.pathname, search: location.search, hash: location.hash }, { replace: true, state: null })
  }, [picked, location.key])
}

/** Where "View all batches" returns to: an in-app path only, never another site or the batches page itself. */
export function safeBack(value: string | null | undefined, fallback: string) {
  if (!value || !value.startsWith('/') || value.startsWith('//') || value.startsWith('/\\') || /^\/batches(?:[/?#]|$)/.test(value)) return fallback
  return value
}
