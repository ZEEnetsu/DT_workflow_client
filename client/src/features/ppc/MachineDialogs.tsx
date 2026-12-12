import { useId, useState } from 'react'
import { X } from 'lucide-react'
import { OPERATION_TYPES } from '../../domain/operations'
import type { ShopMachine } from '../../domain/types'
import { dialogClass, fieldClass, useModal } from '../../shared/components/Dialog'
import { tw } from '../../shared/styles/classes'
import { machineRequest, saveWorkCalendar, type MachinePlanView, type WorkCalendar } from './machine-plan-api'
import { formatWorkMinutes } from './work-time'

const duration = formatWorkMinutes

export function MachineDialog({ machine, onClose, onSaved }: { machine?: ShopMachine; onClose: () => void; onSaved: (view: MachinePlanView) => void }) {
  const [code, setCode] = useState(machine?.code ?? '')
  const [type, setType] = useState<string>(machine?.type ?? 'CNC')
  const [status, setStatus] = useState(machine?.status ?? 'Active')
  const [setup, setSetup] = useState(String(machine?.setupMinutes ?? 0))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const id = useId(), modal = useModal(onClose, busy)
  const setupMinutes = Number(setup)
  const setupIssue = setup.trim() === '' || !Number.isInteger(setupMinutes) || setupMinutes < 0 || setupMinutes > 600 ? 'Enter whole minutes from 0 to 600.' : ''
  const save = async () => {
    if (!code.trim()) { setError('Enter a machine code, such as CNC-1.'); return }
    if (setupIssue) return
    setBusy(true); setError('')
    try {
      const path = machine ? `/machine-plan/machines/${encodeURIComponent(machine.id)}` : '/machine-plan/machines'
      const view = await machineRequest<MachinePlanView>(path, machine ? 'PUT' : 'POST', { code: code.trim(), type, setupMinutes, ...(machine ? { revision: machine.revision, status } : {}) })
      onSaved(view)
    } catch (failure) { setError(failure instanceof Error ? failure.message : 'Could not save machine.') } finally { setBusy(false) }
  }
  return <dialog {...modal} className={`${dialogClass} max-w-[520px]`} aria-labelledby={`${id}-title`}>
    <header className="flex items-start justify-between gap-4 border-b border-line pb-4"><div><p className="text-xs font-bold uppercase tracking-widest text-accent">PPC / PHYSICAL MACHINES</p><h2 id={`${id}-title`} className="mt-1 text-xl font-bold">{machine ? 'Edit machine' : 'Add machine'}</h2><p className="mt-1 text-sm text-muted">Each CNC, VMC or other shop machine has its own queue.</p></div><button className={tw('icon-button')} aria-label="Close" onClick={onClose} disabled={busy}><X size={18} /></button></header>
    <div className="grid gap-4 py-5 sm:grid-cols-2"><label className="text-sm font-semibold">Machine code<input className={`${fieldClass} mt-1.5`} value={code} onChange={(event) => setCode(event.target.value)} placeholder="CNC-1" maxLength={30} /></label><label className="text-sm font-semibold">Machine type<select className={`${fieldClass} mt-1.5`} value={type} onChange={(event) => setType(event.target.value)}>{OPERATION_TYPES.map((item) => <option key={item}>{item}</option>)}</select></label><div className="sm:col-span-2"><label className="text-sm font-semibold" htmlFor={`${id}-setup`}>Setup time per job</label><div className="relative mt-1.5"><input id={`${id}-setup`} className={`${fieldClass} pr-14`} type="number" min={0} max={600} step={1} inputMode="numeric" value={setup} aria-invalid={!!setupIssue} aria-describedby={`${id}-setup-hint`} onChange={(event) => setSetup(event.target.value)} /><span className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-xs font-semibold text-muted">min</span></div><p id={`${id}-setup-hint`} className={`mt-1 text-xs ${setupIssue ? 'font-semibold text-danger-ink' : 'text-muted'}`}>{setupIssue || 'Changeover before each job on this machine. The plan adds it before every waiting job.'}</p></div>{machine && <label className="text-sm font-semibold sm:col-span-2">Availability<select className={`${fieldClass} mt-1.5`} value={status} onChange={(event) => setStatus(event.target.value as ShopMachine['status'])}><option>Active</option><option>Out of service</option></select></label>}</div>
    {error && <p role="alert" className="mb-4 rounded-xl bg-danger-soft p-3 text-sm text-danger-ink">{error}</p>}
    <footer className="flex flex-wrap justify-end gap-2 border-t border-line pt-4"><button type="button" className={tw('button button-secondary')} onClick={onClose} disabled={busy}>Cancel</button><button type="button" className={tw('button button-primary')} onClick={() => void save()} disabled={busy}>{busy ? 'Saving…' : 'Save machine'}</button></footer>
  </dialog>
}

export const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
/** The shop's working hours: planned working minutes become dates inside them. */
export function CalendarDialog({ calendar, onClose, onSaved }: { calendar: WorkCalendar; onClose: () => void; onSaved: (view: MachinePlanView) => void }) {
  const [start, setStart] = useState(calendar.start), [end, setEnd] = useState(calendar.end), [days, setDays] = useState(calendar.days)
  const [busy, setBusy] = useState(false), [error, setError] = useState('')
  const id = useId(), modal = useModal(onClose, busy)
  const issue = !/^\d\d:\d\d$/.test(start) || !/^\d\d:\d\d$/.test(end) ? 'Enter both times.' : end <= start ? 'The shift must end after it starts.' : !days.length ? 'Choose at least one working day.' : ''
  const [h1, m1] = start.split(':').map(Number), [h2, m2] = end.split(':').map(Number)
  const perWeek = issue ? 0 : ((h2 * 60 + m2) - (h1 * 60 + m1)) * days.length
  const save = async () => {
    if (issue) return
    setBusy(true); setError('')
    try { onSaved(await saveWorkCalendar({ start, end, days })) } catch (failure) { setError(failure instanceof Error ? failure.message : 'Could not save working hours.') } finally { setBusy(false) }
  }
  return <dialog {...modal} className={`${dialogClass} max-w-[520px]`} aria-labelledby={`${id}-title`}>
    <header className="flex items-start justify-between gap-4 border-b border-line pb-4"><div><p className="text-xs font-bold uppercase tracking-widest text-accent">PPC / SHOP FLOOR</p><h2 id={`${id}-title`} className="mt-1 text-xl font-bold">Working hours</h2><p className="mt-1 text-sm text-muted">Planned start and finish dates count only these hours, in India time.</p></div><button className={tw('icon-button')} aria-label="Close" onClick={onClose} disabled={busy}><X size={18} /></button></header>
    <div className="grid gap-4 py-5 sm:grid-cols-2">
      <label className="text-sm font-semibold">Shift starts<input className={`${fieldClass} mt-1.5`} type="time" value={start} onChange={(event) => setStart(event.target.value)} /></label>
      <label className="text-sm font-semibold">Shift ends<input className={`${fieldClass} mt-1.5`} type="time" value={end} onChange={(event) => setEnd(event.target.value)} /></label>
      <fieldset className="sm:col-span-2"><legend className="text-sm font-semibold">Working days</legend><div className="mt-1.5 flex flex-wrap gap-1.5">{DAYS.map((label, day) => { const on = days.includes(day); return <button key={label} type="button" aria-pressed={on} className={`min-h-10 min-w-12 rounded-lg border px-3 text-xs font-bold transition-colors focus-visible:outline-2 focus-visible:outline-[var(--focus-line)] ${on ? 'border-accent bg-accent-soft text-accent' : 'border-line bg-surface text-muted hover:bg-surface-hover'}`} onClick={() => setDays(on ? days.filter((item) => item !== day) : [...days, day].sort())}>{label}</button> })}</div></fieldset>
      <p className={`rounded-xl p-3 text-xs sm:col-span-2 ${issue ? 'bg-danger-soft font-semibold text-danger-ink' : 'bg-surface-soft text-ink-soft'}`} role={issue ? 'alert' : undefined}>{issue || `Review: ${duration(perWeek)} of machine time a week · ${days.map((day) => DAYS[day]).join(', ')} · ${start}–${end}`}</p>
    </div>
    {error && <p role="alert" className="mb-4 rounded-xl bg-danger-soft p-3 text-sm text-danger-ink">{error}</p>}
    <footer className="flex flex-wrap justify-end gap-2 border-t border-line pt-4"><button type="button" className={tw('button button-secondary')} onClick={onClose} disabled={busy}>Cancel</button><button type="button" className={tw('button button-primary')} onClick={() => void save()} disabled={busy || !!issue}>{busy ? 'Saving…' : 'Save working hours'}</button></footer>
  </dialog>
}
