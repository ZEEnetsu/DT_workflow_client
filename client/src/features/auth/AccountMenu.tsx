import { PersistentMessage } from '../../shared/components/PersistentMessage'
import { useContext, useEffect, useId, useRef, useState } from 'react'
import { I, type IconType } from '../../shared/ui/icons'
import { Button } from '../../shared/ui/Button'
import { Tag } from '../../shared/ui/Status'
import { initialsOf, roleTone } from '../../shared/components/HistoryChange'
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

const menuItem = 'am-row'
type Theme = 'light' | 'dark'

/** Two to three choices side by side, as a radio group. */
function Segmented<T extends string>({ label, value, options, onChoose }: { label: string; value: T; options: readonly { value: T; text: string; icon?: IconType }[]; onChoose: (value: T, origin: HTMLElement) => void }) {
  const id = useId()
  return <div className="am-pref">
    <span id={id}>{label}</span>
    <div role="radiogroup" aria-labelledby={id} className="am-seg">
      {options.map(({ value: option, text, icon: Icon }) => <button key={option} type="button" role="radio" aria-checked={value === option} onClick={(event) => { if (value !== option) onChoose(option, event.currentTarget) }}>
        {Icon && <Icon size={14} aria-hidden="true" />}{text}
      </button>)}
    </div>
  </div>
}

/** Compact or spacious rows, on this device. */
function DensityChoice() {
  const density = useDensity()
  return <Segmented label="Rows" value={density} options={[{ value: 'compact', text: 'Compact' }, { value: 'roomy', text: 'Spacious' }] as const} onChoose={(value) => setDensity(value)} />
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
    <span className="am-text">Notification sound<small>{enabled ? 'On for new notifications' : 'Off on this device'}</small></span>
    <span aria-hidden="true" data-on={enabled} className="am-switch"><span /></span>
  </button>
}

/** The avatar's menu: who is signed in, the Director's working role, this device's preferences and Log out. */
export function AccountMenu({ theme, onTheme }: { theme?: Theme; onTheme?: (origin: HTMLElement) => void } = {}) {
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
  const roleNames = [...new Set((profile?.user.roles ?? []).map((role) => businessRoles.find((item) => item.role === role)?.label ?? role.charAt(0).toUpperCase() + role.slice(1)))]
  const director = !!profile?.user.roles.includes('director')
  const activeRole = profile?.activeRole ?? 'director'
  const activeLabel = businessRoles.find((item) => item.role === activeRole)?.label ?? 'Director'
  const initials = initialsOf(name)
  // Job floor has two roles behind one page: the Director picks it once.
  const choices = businessRoles.filter((item, index) => businessRoles.findIndex((other) => other.label === item.label) === index)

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
    {open && <div id="account-actions" className="am">
      <div className="am-head">
        <span className={`am-avatar ${tw(roleTone(director ? 'Director' : roleNames[0]))}`} aria-hidden="true">{initials}</span>
        <span className="am-who"><strong>{name}</strong><small>{profile?.user.loginId}</small></span>
      </div>
      <div className="am-tags">{director ? <><Tag>Director</Tag><Tag>Working as {activeLabel}</Tag></> : roleNames.map((role) => <Tag key={role}>{role}</Tag>)}</div>
      {director && <section className="am-group" aria-label="Working as">
        <p className="am-label" aria-hidden="true">Working as</p>
        <button type="button" disabled={busy} aria-expanded={choosingRole} onClick={() => setChoosingRole((value) => !value)} className={menuItem}><I.users size={16} /><span className="am-text">{activeLabel}<small>Switch role · the pages and menu follow it</small></span><I.down size={14} className="am-chev" /></button>
        {choosingRole && <div role="radiogroup" aria-label="Director role choices" className="am-roles">{choices.map(({ role, label, path }) => {
          const current = label === activeLabel
          return <button key={role} type="button" role="radio" aria-checked={current} disabled={busy} onClick={() => { if (!current) void changeRole(role, path) }}>{label}{current && <I.check size={14} aria-hidden="true" />}</button>
        })}</div>}
      </section>}
      <section className="am-group" aria-label="Preferences">
        <p className="am-label" aria-hidden="true">Preferences</p>
        {digest && <>
          {/* A staff login's email comes from its employee record: shown, not edited here. */}
          {profile?.user.employeeId
            ? <div className={`${menuItem} am-still`}><I.mail size={16} /><span className="am-text">Reminder email<small className="truncate">{profile.user.email || 'Not set'}</small><small>From your employee record. Ask the Director to change it.</small></span></div>
            : <button type="button" disabled={busy} aria-expanded={editingEmail} onClick={() => { setEditingEmail((value) => !value); setEmail(profile?.user.email ?? ''); setError(''); setEmailNotice('') }} className={menuItem}><I.mail size={16} /><span className="am-text">Reminder email<small className="truncate">{profile?.user.email || 'Not set'}</small></span><I.edit size={14} className="am-chev" /></button>}
          {editingEmail && <form onSubmit={(event) => void submitEmail(event)} className="am-form">
            <label htmlFor="reminder-email" className={tw('field-label')}>Daily summary at 09:00</label>
            <input id="reminder-email" type="email" autoComplete="email" value={email} onChange={(event) => setEmail(event.target.value)} placeholder="name@company.com" className={`${tw('field-control')} mt-1.5`} />
            <div className="mt-2 flex justify-end gap-2">
              <Button disabled={busy} onClick={() => setEditingEmail(false)}>Cancel</Button>
              <Button type="submit" kind="main" busy={busy} busyLabel="Saving…">Save</Button>
            </div>
          </form>}
          <PersistentMessage scope="account-menu-email" text={emailNotice} kind="success" onDismiss={() => setEmailNotice('')} className="mx-2.5 mb-2 rounded-lg bg-positive-soft px-3 py-2 text-small leading-relaxed text-positive-ink" />
          {profile && <SoundSwitch userId={profile.user.id} />}
        </>}
        {theme && onTheme && <Segmented label="Theme" value={theme} options={[{ value: 'light', text: 'Light', icon: I.sun }, { value: 'dark', text: 'Dark', icon: I.moon }] as const} onChoose={(_value, origin) => onTheme(origin)} />}
        <DensityChoice />
      </section>
      <div className="am-foot">
        <button type="button" disabled={busy} onClick={() => void endSession(false)} className={`${menuItem} am-out`}><I.out size={16} />Log out</button>
      </div>
      <PersistentMessage scope="account-menu-error" text={error} onDismiss={() => setError('')} className="mt-2 rounded-lg bg-danger-soft px-3 py-2 text-small leading-relaxed text-danger-ink" />
    </div>}
  </div>
}
