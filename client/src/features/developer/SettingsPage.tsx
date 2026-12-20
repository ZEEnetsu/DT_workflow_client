import { PersistentMessage } from '../../shared/components/PersistentMessage'
import { useEffect, useRef, useState } from 'react'
import { Eye, KeyRound, LockKeyhole, LogOut, RotateCcw, Save, ShieldCheck, ShieldOff } from 'lucide-react'
import { BusyIcon, PageHeading } from '../../shared/components/ui'
import { tw } from '../../shared/styles/classes'
import type { LockMode } from '../device/device-identity'
import { loadSettings, saveSettings, signOutEveryone, type SecuritySettings, type SettingsView } from './developer-api'
import { useUnsaved } from '../../shared/frame/page-frame'
import { Window } from '../../shared/ui/Window'
import { Button } from '../../shared/ui/Button'
import { Field, Quantity } from '../../shared/ui/Field'
import { Message } from '../../shared/ui/Message'
import { Check } from '../../shared/ui/Choice'

const MODES: { mode: LockMode; title: string; icon: typeof Eye; text: string; tone: string }[] = [
  { mode: 'off', title: 'Off', icon: ShieldOff, text: 'Any browser can sign in with the right password. Account rules (networks, hours) still apply.', tone: 'text-danger-ink' },
  { mode: 'watch', title: 'Watch', icon: Eye, text: 'Devices are recorded with the accounts that use them, and what Enforce would refuse is logged. Nobody is blocked.', tone: 'text-warning-ink' },
  { mode: 'enforce', title: 'Enforce', icon: ShieldCheck, text: 'Every account signs in only on devices approved for it. Unapproved browsers see the request screen.', tone: 'text-positive-ink' },
]

function NumberField({ label, hint, value, min, max, onChange }: { label: string; hint?: string; value: number; min: number; max: number; onChange: (value: number) => void }) {
  return <Field label={label} hint={hint}><Quantity min={min} max={max} step={1} value={Number.isFinite(value) ? value : ''} onChange={(event) => onChange(event.target.value === '' ? Number.NaN : Number(event.target.value))} /></Field>
}

/** The device lock mode, password rules, lockout, and the emergency sign-out. */
export function SettingsPage() {
  const [view, setView] = useState<SettingsView | null>(null)
  const [draft, setDraft] = useState<SecuritySettings | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [confirmEnforce, setConfirmEnforce] = useState(false)
  const [confirmSignOut, setConfirmSignOut] = useState(false)
  const dirty = !!draft && !!view && JSON.stringify(draft) !== JSON.stringify(view.settings)
  useUnsaved(dirty, () => setDraft(view?.settings ?? null))
  const keep = useRef(dirty)
  keep.current = dirty
  // Back from a background tab with changes not saved yet, the page keeps them.
  useEffect(() => { if (!keep.current) loadSettings().then((value) => { setView(value); setDraft(value.settings) }).catch((failure) => setError(failure.message)) }, [])
  if (!view || !draft) return <>{error ? <PersistentMessage scope="developer-settings-error" text={error} onDismiss={() => setError('')} className="rounded-xl bg-danger-soft p-4 text-body text-danger-ink" /> : <p role="status" className="p-6 text-muted">Loading settings…</p>}</>

  const enforcing = draft.mode === 'enforce' && view.settings.mode !== 'enforce'
  const set = <K extends 'password' | 'lockout'>(group: K, field: keyof SecuritySettings[K], value: SecuritySettings[K][keyof SecuritySettings[K]]) =>
    setDraft((current) => current && { ...current, [group]: { ...current[group], [field]: value } })
  const save = async () => {
    setBusy(true); setError(''); setNotice('')
    try {
      const next = await saveSettings(draft)
      setView(next); setDraft(next.settings); setConfirmEnforce(false)
      setNotice('Settings saved.')
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Could not save the settings.')
      setConfirmEnforce(false)
    } finally { setBusy(false) }
  }

  return <>
    <PageHeading eyebrow="DEVELOPER / SECURITY" title="Security settings" aside={<>
      {dirty && <button type="button" className={tw('button button-secondary')} disabled={busy} onClick={() => setDraft(view.settings)}><RotateCcw size={15} />Discard</button>}
      <button type="button" className={tw('button button-primary')} disabled={busy || !dirty} onClick={() => enforcing ? setConfirmEnforce(true) : void save()}><BusyIcon busy={busy} icon={Save} />{busy ? 'Saving…' : 'Save changes'}</button>
    </>} />
    <PersistentMessage scope="developer-settings-error" text={error} onDismiss={() => setError('')} className="mb-4 rounded-xl bg-danger-soft p-4 text-body text-danger-ink" />
    <PersistentMessage scope="developer-settings-notice" text={notice} kind="success" onDismiss={() => setNotice('')} className="mb-4 rounded-xl bg-positive-soft p-4 text-body text-positive-ink" />

    <section className={`${tw('surface')} p-5 md:p-6`} aria-labelledby="mode-title">
      <h2 id="mode-title" className="m-0 flex items-center gap-2 text-head font-bold"><LockKeyhole size={18} className="text-accent-ink" />Device lock</h2>
      <div className="mt-4 grid gap-3 md:grid-cols-3" role="radiogroup" aria-label="Device lock mode">{MODES.map(({ mode, title, icon: Icon, text, tone }) => {
        const on = draft.mode === mode
        return <button key={mode} type="button" role="radio" aria-checked={on} onClick={() => setDraft({ ...draft, mode })}
          className={`grid cursor-pointer gap-2 rounded-2xl border p-4 text-left transition-colors focus-visible:outline-2 focus-visible:outline-[var(--focus-line)] ${on ? 'border-accent-ink bg-accent-soft shadow-[var(--shadow-card)]' : 'border-line bg-surface hover:bg-surface-hover'}`}>
          <span className="flex items-center gap-2 text-head font-extrabold"><Icon size={18} className={tone} />{title}{view.settings.mode === mode && <span className="ml-auto rounded-md bg-surface px-1.5 py-0.5 text-small font-extrabold text-muted ring-1 ring-line">CURRENT</span>}</span>
          <span className="text-small leading-relaxed text-muted">{text}</span>
        </button>
      })}</div>
      {draft.mode === 'enforce' && !view.currentDeviceReady && view.settings.mode !== 'enforce' && <Message signal="todo" className="mt-4">This device isn't approved for your account yet, so Enforce would lock you out. Approve it on the Devices page and assign your account first.</Message>}
      {view.accountsWithoutDevice.length > 0 && <p className="mt-4 mb-0 text-small text-muted"><strong className="text-ink-soft">{view.accountsWithoutDevice.length} active account{view.accountsWithoutDevice.length === 1 ? '' : 's'}</strong> {view.accountsWithoutDevice.length === 1 ? 'has' : 'have'} no approved device: {view.accountsWithoutDevice.map((account) => account.loginId).join(', ')}.</p>}
    </section>

    <div className="mt-5 grid gap-5 lg:grid-cols-2">
      <section className={`${tw('surface')} grid content-start gap-4 p-5 md:p-6`} aria-labelledby="password-title">
        <h2 id="password-title" className="m-0 flex items-center gap-2 text-head font-bold"><KeyRound size={18} className="text-accent-ink" />Passwords</h2>
        <div className="grid gap-4 sm:grid-cols-2">
          <NumberField label="Minimum length" value={draft.password.minLength} min={8} max={64} onChange={(value) => set('password', 'minLength', value)} />
          <NumberField label="Expire after (days)" hint="0 = never" value={draft.password.expiryDays} min={0} max={365} onChange={(value) => set('password', 'expiryDays', value)} />
          <NumberField label="Block reuse of the last" hint="0 = no check" value={draft.password.historyCount} min={0} max={24} onChange={(value) => set('password', 'historyCount', value)} />
        </div>
        <Check checked={draft.password.requireLetterAndNumber} onChange={(event) => set('password', 'requireLetterAndNumber', event.target.checked)}>Needs letters and numbers</Check>
        <p className="m-0 text-small text-muted">A password that no longer meets these rules, or has expired, must be changed at its next sign-in.</p>
      </section>

      <section className={`${tw('surface')} grid content-start gap-4 p-5 md:p-6`} aria-labelledby="lockout-title">
        <h2 id="lockout-title" className="m-0 flex items-center gap-2 text-head font-bold"><LockKeyhole size={18} className="text-accent-ink" />Lockout</h2>
        <div className="grid gap-4 sm:grid-cols-3">
          <NumberField label="Wrong passwords" value={draft.lockout.maxFailedAttempts} min={3} max={20} onChange={(value) => set('lockout', 'maxFailedAttempts', value)} />
          <NumberField label="Within (minutes)" value={draft.lockout.windowMinutes} min={1} max={1440} onChange={(value) => set('lockout', 'windowMinutes', value)} />
          <NumberField label="Lock for (minutes)" value={draft.lockout.lockMinutes} min={1} max={1440} onChange={(value) => set('lockout', 'lockMinutes', value)} />
        </div>
        <p className="m-0 text-small text-muted">{draft.lockout.maxFailedAttempts} wrong passwords within {draft.lockout.windowMinutes} minutes lock the account for {draft.lockout.lockMinutes} minutes, and email the Developers. A password reset unlocks it.</p>
      </section>
    </div>

    <section className={`${tw('surface')} mt-5 flex flex-wrap items-center justify-between gap-4 p-5 md:p-6`} aria-labelledby="emergency-title">
      <div><h2 id="emergency-title" className="m-0 text-head font-bold">Emergency</h2><p className="mt-1 mb-0 text-small text-muted">End every session except yours. Everyone signs in again on their approved devices.</p></div>
      <button type="button" className={`${tw('button status-red')} border-transparent`} onClick={() => setConfirmSignOut(true)}><LogOut size={15} />Sign out everyone</button>
    </section>

    {confirmEnforce && <ConfirmEnforce view={view} busy={busy} onClose={() => setConfirmEnforce(false)} onConfirm={() => void save()} />}
    {confirmSignOut && <ConfirmSignOut onClose={() => setConfirmSignOut(false)} onDone={(count) => { setConfirmSignOut(false); setNotice(`${count} session${count === 1 ? '' : 's'} ended.`) }} />}
  </>
}

function ConfirmEnforce({ view, busy, onClose, onConfirm }: { view: SettingsView; busy: boolean; onClose: () => void; onConfirm: () => void }) {
  const blocked = view.accountsWithoutDevice
  return <Window id="enforce" question="todo" title="Switch the device lock to Enforce?" busy={busy} onClose={onClose}
    actions={<><Button disabled={busy} onClick={onClose}>Cancel</Button><Button kind="main" icon={ShieldCheck} busy={busy} busyLabel="Switching…" onClick={onConfirm}>Switch to Enforce</Button></>}>
    <p>From now on every account signs in only on its approved devices; sessions elsewhere end.</p>
    {blocked.length > 0 && <Message signal="todo" live={false} title={`${blocked.length} account${blocked.length === 1 ? '' : 's'} will be blocked`}>until a device is approved for {blocked.length === 1 ? 'it' : 'them'}:<ul className="mt-1 mb-0 max-h-40 list-disc overflow-y-auto pl-5">{blocked.map((account) => <li key={account.id}>{account.displayName} ({account.loginId})</li>)}</ul></Message>}
    <p className="text-muted">If anything goes wrong, the server command <code className="rounded bg-fill px-1">security mode --set watch</code> turns it back.</p>
  </Window>
}

function ConfirmSignOut({ onClose, onDone }: { onClose: () => void; onDone: (count: number) => void }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  return <Window id="signout" question="problem" title="Sign out everyone?" busy={busy} onClose={onClose}
    actions={<><Button disabled={busy} onClick={onClose}>Cancel</Button><Button kind="delete" icon={LogOut} busy={busy} busyLabel="Signing out…" onClick={async () => {
      setBusy(true); setError('')
      try { onDone((await signOutEveryone()).sessionsEnded) } catch (failure) { setError(failure instanceof Error ? failure.message : 'Could not sign everyone out.') } finally { setBusy(false) }
    }}>Sign out everyone</Button></>}>
    <p>Every session ends at once, except yours. Unsaved work in other browsers is lost.</p>
    <PersistentMessage scope="developer-signout-error" text={error} onDismiss={() => setError('')} />
  </Window>
}
