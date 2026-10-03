import { useEffect, useRef, useState } from 'react'
import { ChevronDown, LogOut, UsersRound } from 'lucide-react'
import { useLocation } from 'react-router'
import { useAuth } from '../../state/auth'

export function AccountMenu() {
  const { profile, logout } = useAuth()
  const location = useLocation()
  const root = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const name = profile?.user.displayName ?? 'Account'
  const roles = profile?.user.roles.join(', ') ?? ''
  const initials = name.split(' ').map((word) => word[0]).join('').slice(0, 2).toUpperCase()

  useEffect(() => { setOpen(false); setError('') }, [location.pathname])
  useEffect(() => {
    if (!open) return
    const dismiss = (event: PointerEvent) => { if (!root.current?.contains(event.target as Node)) setOpen(false) }
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { setOpen(false); trigger.current?.focus() }
    }
    document.addEventListener('pointerdown', dismiss)
    document.addEventListener('keydown', escape)
    return () => { document.removeEventListener('pointerdown', dismiss); document.removeEventListener('keydown', escape) }
  }, [open])

  const endSession = async (switchAccount: boolean) => {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      await logout(switchAccount ? 'switch' : 'logout')
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Could not end this session. Please try again.')
      setBusy(false)
    }
  }

  return <div ref={root} className="relative min-w-0">
    <button ref={trigger} type="button" aria-label="Account options" aria-controls="account-actions" aria-expanded={open} onClick={() => { setOpen((value) => !value); setError('') }} className="flex min-h-10 cursor-pointer items-center gap-2 rounded-xl bg-surface-soft px-2 py-1.5 text-left transition-colors hover:bg-accent-soft focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-line)] max-[640px]:p-1">
      <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-accent-soft text-[11px] font-extrabold text-accent">{initials}</span>
      <span className="min-w-0 max-w-36 max-[640px]:hidden"><strong className="block truncate text-[11px] font-bold leading-tight text-ink">{name}</strong><small className="mt-0.5 block truncate text-[10px] text-muted">{roles}</small></span>
      <ChevronDown size={14} className={`shrink-0 text-muted transition-transform motion-reduce:transition-none max-[640px]:hidden ${open ? 'rotate-180' : ''}`} aria-hidden="true" />
    </button>
    {open && <div id="account-actions" className="absolute right-0 z-50 mt-2 w-60 rounded-xl bg-surface p-2 text-ink shadow-[var(--shadow-panel)] ring-1 ring-line-soft">
      <div className="px-2.5 pt-1.5 pb-2"><strong className="block truncate text-xs">{name}</strong><span className="text-[10px] text-muted">{profile?.user.loginId}</span></div>
      <div className="my-1 h-px bg-line-soft" />
      <button type="button" disabled={busy} onClick={() => void endSession(true)} className="flex w-full cursor-pointer items-center gap-2.5 rounded-lg px-2.5 py-2.5 text-left text-xs font-semibold text-ink-soft hover:bg-accent-soft hover:text-accent focus-visible:outline-2 focus-visible:outline-[var(--focus-line)] disabled:cursor-wait disabled:opacity-50"><UsersRound size={16} />Switch account</button>
      <button type="button" disabled={busy} onClick={() => void endSession(false)} className="flex w-full cursor-pointer items-center gap-2.5 rounded-lg px-2.5 py-2.5 text-left text-xs font-semibold text-ink-soft hover:bg-accent-soft hover:text-accent focus-visible:outline-2 focus-visible:outline-[var(--focus-line)] disabled:cursor-wait disabled:opacity-50"><LogOut size={16} />Log out</button>
      {error && <p role="alert" className="mt-2 rounded-lg bg-danger-soft px-3 py-2 text-[11px] leading-relaxed text-danger-ink">{error}</p>}
    </div>}
  </div>
}
