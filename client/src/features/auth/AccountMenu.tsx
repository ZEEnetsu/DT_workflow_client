import { PersistentMessage } from '../../shared/components/PersistentMessage'
import { useContext, useEffect, useRef, useState } from 'react'
import { I } from '../../shared/ui/icons'
import { useLocation, useNavigate } from 'react-router'
import { pageChime } from '../notifications/chime'
import { useSoundPreference } from '../notifications/sound-preference'
import { isNotified } from '../../lib/notifications-api'
import { setDensity, useDensity } from '../../shared/frame/density'
import { AnyUnsavedContext } from '../../shared/frame/page-frame'
import { tw } from '../../shared/styles/classes'
import { useAuth, type Role } from '../../state/auth'
import { countCells, useOptionalDemo } from '../../state/store'
import { useOptionalStdOrder } from '../std/StdOrderScope'

const businessRoles: { role: Role; label: string; path: string }[] = [
  { role: 'director', label: 'Director', path: '/director' },
  { role: 'designer', label: 'Designer', path: '/designer' },
  { role: 'ppc', label: 'PPC', path: '/ppc' },
  { role: 'electrical', label: 'Electrical Head', path: '/electrical' },
  { role: 'purchase', label: 'Purchase Major', path: '/purchase/main' },
  { role: 'purchase_minor', label: 'Purchase Minor', path: '/purchase-minor' },
  { role: 'quality', label: 'Quality', path: '/quality' },
  { role: 'assembly', label: 'Assembly', path: '/assembly' },
  { role: 'mechanist', label: 'Job floor', path: '/floor' },
  { role: 'shopfloor', label: 'Job floor', path: '/floor' },
]

const menuItem = 'flex min-h-9 w-full cursor-pointer items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-body text-ink hover:bg-fill disabled:cursor-wait disabled:opacity-50 [&>svg]:shrink-0 [&>svg]:text-soft'

/** Compact or spacious rows, on this device. */
function DensityChoice() {
  const density = useDensity()
  return <div className="px-2.5 py-2">
    <span className="text-small text-muted" id="density-label">Rows and spacing</span>
    <div role="radiogroup" aria-labelledby="density-label" className="mt-1.5 flex gap-0.5 rounded-lg bg-fill p-0.5">
      {([['compact', 'Compact'], ['roomy', 'Spacious']] as const).map(([value, text]) => <button key={value} type="button" role="radio" aria-checked={density === value} onClick={() => setDensity(value)}
        className="min-h-8 flex-1 cursor-pointer rounded-md text-body text-soft hover:text-ink aria-checked:bg-[var(--seg-on)] aria-checked:font-semibold aria-checked:text-ink">{text}</button>)}
    </div>
  </div>
}

/** Notification sound on/off for this person on this device. Switching it on plays the chime once as a preview. */
function SoundSwitch({ userId }: { userId: string }) {
  const [enabled, setEnabled] = useSoundPreference(userId)
  const toggle = () => {
    setEnabled(!enabled)
    // The click itself lets the browser start audio, so the preview always plays.
    if (!enabled) pageChime()?.play('normal', { preview: true })
  }
  return <button type="button" role="switch" aria-checked={enabled} onClick={toggle} className={menuItem}>
    {enabled ? <I.sound size={16} aria-hidden="true" /> : <I.mute size={16} aria-hidden="true" />}
    <span className="min-w-0 flex-1">Notification sound<small className="block text-small text-muted">{enabled ? 'On for new notifications' : 'Off on this device'}</small></span>
    <span aria-hidden="true" data-on={enabled} className="relative inline-flex h-4 w-7 shrink-0 items-center rounded-full bg-line transition-colors duration-200 data-[on=true]:bg-accent motion-reduce:transition-none">
      <span className={`absolute left-0.5 size-3 rounded-full bg-surface shadow-sm transition-transform duration-200 motion-reduce:transition-none ${enabled ? 'translate-x-3' : ''}`} />
    </span>
  </button>
}

export function AccountMenu() {
  const { profile, logout, saveEmail, switchRole } = useAuth()
  const location = useLocation()
  const navigate = useNavigate()
  const demo = useOptionalDemo()
  const stdOrder = useOptionalStdOrder()
  const unsaved = useContext(AnyUnsavedContext)
  const root = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [editingEmail, setEditingEmail] = useState(false)
  const [choosingRole, setChoosingRole] = useState(false)
  const [email, setEmail] = useState('')
  const [emailNotice, setEmailNotice] = useState('')
  // The daily reminder digest goes to the same roles as the notification bell.
  const digest = isNotified(profile?.user.roles)
  const name = profile?.user.displayName ?? 'Account'
  const roles = profile?.user.roles.join(', ') ?? ''
  const director = !!profile?.user.roles.includes('director')
  const activeRole = profile?.activeRole ?? 'director'
  const activeLabel = businessRoles.find((item) => item.role === activeRole)?.label ?? 'Director'
  const initials = name.split(' ').map((word) => word[0]).join('').slice(0, 2).toUpperCase()

  useEffect(() => { setOpen(false); setError('') }, [location.pathname])
  useEffect(() => { if (!open) { setEditingEmail(false); setEmailNotice('') } }, [open])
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

  const submitEmail = async (event: React.FormEvent) => {
    event.preventDefault()
    if (busy) return
    setBusy(true); setError(''); setEmailNotice('')
    try {
      await saveEmail(email)
      setEditingEmail(false)
      setEmailNotice(email.trim() ? 'Saved. The daily summary goes to this address.' : 'Removed. No daily summary will be emailed.')
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Could not save the email.')
    } finally { setBusy(false) }
  }
  const changeRole = async (role: Role, path: string) => {
    if (busy || role === activeRole) return
    if (demo?.mailBusy || demo?.batchSending) { setError('Wait for the current email to finish before switching roles.'); return }
    if ((demo && Object.values(demo.drafts).some((draft) => countCells(draft.patches) > 0) || stdOrder?.dirty || unsaved) && !window.confirm('Switch roles and discard unsaved sheet changes?')) return
    setBusy(true); setError('')
    try {
      await switchRole(role)
      setChoosingRole(false); setOpen(false)
      navigate(path)
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Could not switch role.')
    } finally { setBusy(false) }
  }

  return <div ref={root} className="relative">
    <button ref={trigger} type="button" aria-label="Account options" title={name} aria-controls="account-actions" aria-expanded={open} onClick={() => { setOpen((value) => !value); setError('') }} className="fr-me"><span>{initials}</span></button>
    {open && <div id="account-actions" className="absolute top-full right-0 z-50 mt-2 max-h-[calc(100dvh-70px)] w-[min(17rem,calc(100vw-24px))] overflow-y-auto rounded-xl bg-surface p-1.5 text-ink shadow-[var(--float)]">
      <div className="flex items-center gap-2.5 px-2.5 pt-2 pb-2.5"><div className="min-w-0"><strong className="block truncate text-body font-semibold">{name}</strong><span className="block truncate text-small text-muted">{profile?.user.loginId} · {director ? `Director · ${activeLabel}` : roles}</span></div></div>
      <div className="my-1 h-px bg-hair" />
      {director && <><button type="button" disabled={busy} aria-expanded={choosingRole} onClick={() => setChoosingRole((value) => !value)} className={menuItem}><I.users size={16} /><span className="flex-1">Switch role<small className="block text-small text-muted">Currently {activeLabel} · changes by {name}</small></span><I.down size={14} /></button>{choosingRole && <div role="group" aria-label="Director role choices" className="max-h-56 overflow-y-auto rounded-lg bg-fill p-1">{businessRoles.map(({ role, label, path }) => <button key={role} type="button" disabled={busy} aria-current={role === activeRole ? 'true' : undefined} onClick={() => void changeRole(role, path)} className="flex min-h-9 w-full cursor-pointer items-center justify-between rounded-md px-2.5 text-left text-body text-ink hover:bg-fill-2 aria-[current=true]:font-semibold disabled:opacity-60">{label}{role === activeRole && <I.check size={14} aria-hidden="true" />}</button>)}</div>}</>}
      {digest && <>
        {/* A staff login's email comes from its employee record: shown, not edited here. */}
        {profile?.user.employeeId
          ? <div className={`${menuItem} cursor-default hover:bg-transparent`}><I.mail size={16} /><span className="min-w-0 flex-1">Reminder email<small className="block truncate text-small text-muted">{profile.user.email || 'Not set'}</small><small className="block text-small text-muted">From your employee record. Ask the Director to change it.</small></span></div>
          : <button type="button" disabled={busy} aria-expanded={editingEmail} onClick={() => { setEditingEmail((value) => !value); setEmail(profile?.user.email ?? ''); setError(''); setEmailNotice('') }} className={menuItem}><I.mail size={16} /><span className="min-w-0 flex-1">Reminder email<small className="block truncate text-small text-muted">{profile?.user.email || 'Not set'}</small></span></button>}
        {editingEmail && <form onSubmit={(event) => void submitEmail(event)} className="px-2.5 pt-1 pb-2.5">
          <label htmlFor="reminder-email" className={tw('field-label')}>Daily summary at 09:00</label>
          <input id="reminder-email" type="email" autoComplete="email" value={email} onChange={(event) => setEmail(event.target.value)} placeholder="name@company.com" className={`${tw('field-control')} mt-1.5`} />
          <div className="mt-2 flex justify-end gap-2">
            <button type="button" disabled={busy} onClick={() => setEditingEmail(false)} className={tw('button button-secondary')}>Cancel</button>
            <button type="submit" disabled={busy} className={tw('button button-primary')}>Save</button>
          </div>
        </form>}
        <PersistentMessage scope="account-menu-email" text={emailNotice} kind="success" onDismiss={() => setEmailNotice('')} className="mx-2.5 mb-2 rounded-lg bg-positive-soft px-3 py-2 text-small leading-relaxed text-positive-ink" />
        {profile && <SoundSwitch userId={profile.user.id} />}
      </>}
      <DensityChoice />
      <div className="my-1 h-px bg-hair" />
      <button type="button" disabled={busy} onClick={() => void endSession(true)} className={menuItem}><I.users size={16} />Switch account</button>
      <button type="button" disabled={busy} onClick={() => void endSession(false)} className={menuItem}><I.out size={16} />Log out</button>
      <PersistentMessage scope="account-menu-error" text={error} onDismiss={() => setError('')} className="mt-2 rounded-lg bg-danger-soft px-3 py-2 text-small leading-relaxed text-danger-ink" />
    </div>}
  </div>
}
