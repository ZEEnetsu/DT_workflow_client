import { PersistentMessage } from '../../shared/components/PersistentMessage'
import { useState, type FormEvent } from 'react'
import { ArrowRight, KeyRound, LogOut } from 'lucide-react'
import { useAuth } from '../../state/auth'
import { AuthCard, authField, authPrimary, legalLinks } from './AuthCard'

/**
 * Shown instead of the workspace when the account must choose a new password: after a Developer reset, for a new
 * account, or when the old password no longer meets the rules. Nothing else opens until it is changed.
 */
export function ChangePasswordScreen() {
  const { profile, changePassword, logout } = useAuth()
  const [current, setCurrent] = useState('')
  const [next, setNext] = useState('')
  const [repeat, setRepeat] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (next !== repeat) { setError('The new passwords don\'t match.'); return }
    setBusy(true)
    setError('')
    try {
      await changePassword(current, next)
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Could not change the password.')
    } finally { setBusy(false) }
  }

  return <AuthCard kicker="DENSO TECH / ACCOUNT" label="Choose a new password" footer={<>Signed in as <strong className="text-ink-soft">{profile?.user.loginId}</strong>. {legalLinks}</>}>
    <span className="mx-auto grid size-16 place-items-center rounded-[22px] bg-accent-soft text-accent shadow-[var(--shadow-card)]" aria-hidden="true"><KeyRound size={30} strokeWidth={2.1} /></span>
    <h1 className="mt-6 text-[28px] leading-tight font-extrabold tracking-[-.04em]">Choose a new password</h1>
    <p className="mt-3 text-[13px] leading-6 text-muted">Your password was reset, or no longer meets the rules. Choose one only you know before you continue.</p>
    <form onSubmit={submit} className="mt-8 grid gap-4 text-left">
      <label className="block text-[11px] font-bold text-ink-soft">Current password<input className={`${authField} mt-2`} type="password" required autoComplete="current-password" value={current} onChange={(event) => setCurrent(event.target.value)} /></label>
      <label className="block text-[11px] font-bold text-ink-soft">New password<input className={`${authField} mt-2`} type="password" required autoComplete="new-password" maxLength={128} value={next} onChange={(event) => setNext(event.target.value)} /></label>
      <label className="block text-[11px] font-bold text-ink-soft">New password again<input className={`${authField} mt-2`} type="password" required autoComplete="new-password" maxLength={128} value={repeat} onChange={(event) => setRepeat(event.target.value)} /></label>
      <PersistentMessage scope="password-error" text={error} onDismiss={() => setError('')} className="rounded-xl bg-danger-soft p-3 text-xs leading-relaxed text-danger-ink" />
      <button disabled={busy} className={`${authPrimary} mt-1`}><span>{busy ? 'Saving…' : 'Save and continue'}</span><ArrowRight size={18} className="transition-transform group-hover:translate-x-0.5 motion-reduce:transition-none" /></button>
      <button type="button" disabled={busy} onClick={() => void logout().catch(() => undefined)} className="mx-auto flex cursor-pointer items-center gap-1.5 rounded-lg px-3 py-2 text-[12px] font-bold text-muted transition-colors hover:bg-surface-hover hover:text-ink"><LogOut size={14} aria-hidden="true" />Sign out</button>
    </form>
  </AuthCard>
}
