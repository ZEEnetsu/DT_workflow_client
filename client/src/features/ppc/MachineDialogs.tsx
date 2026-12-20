import { useId, useRef, useState } from 'react'
import { ArrowRight, Check, UserCheck, Users, X } from 'lucide-react'
import { isQuickType } from '../../domain/operations'
import type { Machinist, ShopMachine } from '../../domain/types'
import { dialogClass, fieldClass, useModal } from '../../shared/components/Dialog'
import { BusyIcon } from '../../shared/components/ui'
import { tw } from '../../shared/styles/classes'
import { saveMachineSettings, saveWorkCalendar, type MachinePlanView, type WorkCalendar } from './machine-plan-api'
import { formatWorkMinutes } from './work-time'

const duration = formatWorkMinutes

const errorText = 'mt-1.5 block text-small font-semibold leading-snug text-danger-ink'
const labelText = 'mb-1.5 block text-small font-bold text-ink'
const kicker = `${tw('section-kicker')} mb-3`
const active = (status: string) => status === 'Running' || status === 'Paused'
const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`

/**
 * PPC's Machine settings: who runs the machine, its setup time and whether it is available. Code and type are the
 * Director's. A new machinist takes over every operation on the machine, the running one included.
 */
export function MachineSettingsDialog({ machine, view, people, onClose, onSaved }: { machine: ShopMachine; view: MachinePlanView; people: Machinist[]; onClose: () => void; onSaved: (view: MachinePlanView, message: string) => void }) {
  const quick = isQuickType(machine.type)
  const [machinistId, setMachinistId] = useState(quick ? '' : machine.machinistId ?? '')
  const [setup, setSetup] = useState(String(machine.setupMinutes ?? 0))
  const [status, setStatus] = useState<ShopMachine['status']>(machine.status)
  const [busy, setBusy] = useState(false), [error, setError] = useState('')
  const id = useId(), first = useRef<HTMLSelectElement>(null), modal = useModal(onClose, busy, first)
  const codeOf = (machineId?: string) => view.shopMachines.find((item) => item.id === machineId)?.code ?? 'another machine'
  const own = view.jobs.filter((job) => job.machineId === machine.id && job.status !== 'Finished')
  const running = own.filter((job) => active(job.status)).length, waiting = own.length - running
  const skilled = people.filter((person) => !person.removedAt && person.skills.includes(machine.type as Machinist['skills'][number]))
  const current = people.find((person) => person.id === machine.machinistId)
  const chosen = people.find((person) => person.id === machinistId)
  /** Other machines each person runs now, so PPC sees who is already busy. */
  const runsAlso = (personId: string) => view.shopMachines.filter((item) => item.id !== machine.id && item.machinistId === personId && !isQuickType(item.type)).map((item) => item.code)
  const busyElsewhere = chosen && chosen.id !== machine.machinistId && running ? view.jobs.find((job) => job.machineId !== machine.id && job.machinistId === chosen.id && active(job.status)) : undefined
  const setupMinutes = Number(setup)
  const issues = {
    machinist: chosen && chosen.id !== machine.machinistId && (chosen.removedAt || !chosen.skills.includes(machine.type as Machinist['skills'][number])) ? `Choose a machinist skilled in ${machine.type}.`
      : busyElsewhere ? `${chosen!.name} has work running or on hold on ${codeOf(busyElsewhere.machineId)}. Stop or finish one of the two jobs first.` : '',
    setup: setup.trim() === '' || !Number.isInteger(setupMinutes) || setupMinutes < 0 || setupMinutes > 600 ? 'Enter whole minutes from 0 to 600.' : '',
    status: status !== 'Active' && machine.status === 'Active' && running ? `Stop the ${plural(running, 'operation')} running or on hold on ${machine.code} first.` : '',
  }
  const name = (person?: Machinist) => person ? person.name : 'None'
  const changes = [
    ...(!quick && (machine.machinistId ?? '') !== machinistId ? [['Machinist', name(current), name(chosen)]] : []),
    ...((machine.setupMinutes ?? 0) !== setupMinutes ? [['Setup time', `${machine.setupMinutes ?? 0} min`, `${setup} min`]] : []),
    ...(machine.status !== status ? [['Availability', machine.status, status]] : []),
  ]
  const handover = quick ? 'Quick machine: no fixed machinist. Whoever is free does the work, and the shop floor records who did it.'
    : !own.length ? `${chosen ? `${chosen.name} runs` : 'Nobody runs'} ${machine.code}. No open operations are on it yet.`
    : chosen ? `${chosen.id === machine.machinistId ? `${chosen.name} keeps` : `${chosen.name} takes over`} ${[waiting && plural(waiting, 'waiting operation'), running && `${running} running or on hold`].filter(Boolean).join(' and ')} on ${machine.code}.`
    : `${plural(own.length, 'open operation')} on ${machine.code} will wait until a machinist is chosen.`
  const save = async () => {
    if (busy || !changes.length || Object.values(issues).some(Boolean)) return
    setBusy(true); setError('')
    try {
      const result = await saveMachineSettings(machine.id, { revision: machine.revision, machinistId: quick ? null : machinistId || null, setupMinutes, status })
      onSaved(result, `${machine.code} settings saved${!quick && (machine.machinistId ?? '') !== machinistId ? ` · ${chosen ? `${chosen.name} runs it now` : 'no machinist'}` : ''}`)
    } catch (failure) { setError(failure instanceof Error ? failure.message : 'Could not save the machine settings.') } finally { setBusy(false) }
  }
  return <dialog {...modal} className={`${dialogClass} max-w-[560px] !overflow-hidden`} aria-labelledby={`${id}-title`}>
    <div className="flex max-h-[calc(90dvh-2.5rem)] min-h-0 flex-col md:max-h-[calc(90dvh-3rem)]">
      <header className="flex shrink-0 items-start justify-between gap-4 border-b border-line pb-4">
        <div className="min-w-0"><p className="text-small font-bold text-accent-ink">PPC / Machine settings</p>
          <h2 id={`${id}-title`} className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-head font-bold"><span>{machine.code}</span><span className="rounded-md bg-surface-soft px-2 py-1 text-small font-extrabold text-ink-soft ring-1 ring-line">{machine.type}</span></h2>
          <p className="mt-1 text-body text-muted">The Director sets the code and type. {own.length ? `${plural(own.length, 'open operation')} on it now.` : 'No open operations on it yet.'}</p></div>
        <button type="button" className={tw('icon-button')} aria-label="Close machine settings" onClick={onClose} disabled={busy}><X size={18} /></button>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden py-5 pr-1">
        <fieldset disabled={busy} className="grid min-w-0 gap-6">
          <section aria-labelledby={`${id}-who`}>
            <h3 id={`${id}-who`} className={kicker}>WHO RUNS IT</h3>
            {quick ? <p className="flex gap-2 rounded-xl bg-surface-soft p-3 text-body text-ink-soft"><Users size={16} className="mt-0.5 shrink-0 text-accent-ink" aria-hidden="true" />{handover}</p> : <>
              <label className={labelText} htmlFor={`${id}-machinist`}>Machinist</label>
              <select ref={first} id={`${id}-machinist`} className={`${fieldClass} aria-[invalid=true]:!outline-danger-ink`} value={machinistId} aria-invalid={!!issues.machinist} aria-describedby={`${id}-machinist-note`} onChange={(event) => setMachinistId(event.target.value)}>
                <option value="">No machinist</option>
                {current && !skilled.includes(current) && <option value={current.id}>{current.name} ({current.code}) · {current.removedAt ? 'removed' : `no ${machine.type} skill`}</option>}
                {skilled.map((person) => { const also = runsAlso(person.id); return <option key={person.id} value={person.id}>{person.name} ({person.code}){also.length ? ` · also on ${also.join(', ')}` : ''}</option> })}
              </select>
              {issues.machinist ? <span id={`${id}-machinist-note`} role="alert" className={errorText}>{issues.machinist}</span>
                : <p id={`${id}-machinist-note`} className="mt-2 flex gap-2 rounded-xl bg-accent-soft/60 p-3 text-small font-semibold text-ink-soft" aria-live="polite"><UserCheck size={14} className="mt-px shrink-0 text-accent-ink" aria-hidden="true" />{handover}</p>}
              {!skilled.length && <span className={`${tw('field-hint')} mt-1.5 block`}>Nobody in the machinist directory has the {machine.type} skill yet.</span>}
            </>}
          </section>
          <section aria-labelledby={`${id}-setup-title`}>
            <h3 id={`${id}-setup-title`} className={kicker}>CHANGEOVER</h3>
            <label className={labelText} htmlFor={`${id}-setup`}>Setup time per job</label>
            <div className="relative max-w-[240px]"><input id={`${id}-setup`} className={`${fieldClass} pr-14 aria-[invalid=true]:!outline-danger-ink`} type="number" min={0} max={600} step={1} inputMode="numeric" value={setup} aria-invalid={!!issues.setup} aria-describedby={`${id}-setup-hint`} onChange={(event) => setSetup(event.target.value)} /><span className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-small font-semibold text-muted">min</span></div>
            <span id={`${id}-setup-hint`} className={issues.setup ? errorText : `${tw('field-hint')} mt-1.5 block`}>{issues.setup || 'The plan adds it before every waiting job on this machine.'}</span>
          </section>
          <fieldset className="min-w-0" aria-describedby={`${id}-status-hint`}>
            <legend className={kicker}>AVAILABILITY</legend>
            <div className="grid grid-cols-2 gap-2">{(['Active', 'Out of service'] as const).map((value) => <label key={value} className="flex min-h-11 cursor-pointer items-center gap-2.5 rounded-xl border border-line bg-surface px-3 py-2 text-body font-semibold text-ink-soft transition-colors hover:bg-surface-hover has-[:checked]:border-accent-ink has-[:checked]:bg-accent-soft has-[:checked]:text-accent-ink has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-[var(--focus-line)]">
              <input type="radio" name={`${id}-status`} className="size-4 accent-accent" checked={status === value} onChange={() => setStatus(value)} />{value}</label>)}</div>
            <span id={`${id}-status-hint`} className={issues.status ? errorText : `${tw('field-hint')} mt-1.5 block`}>{issues.status || (status === 'Active' ? 'Its queue is planned and the shop floor marks its work done.' : 'Its waiting operations show “Machine is out of service” until it is back.')}</span>
          </fieldset>
        </fieldset>
      </div>
      <footer className="shrink-0 border-t border-line pt-4">
        <div className="mb-3 rounded-xl bg-surface-soft p-3 text-body" aria-live="polite">
          {changes.length ? <><p className="mb-1.5 text-small font-bold text-ink-soft">{plural(changes.length, 'change')} to save</p>
            <ul className="grid gap-1">{changes.map(([field, before, after]) => <li key={field} className="flex min-w-0 flex-wrap items-center gap-x-2 text-body"><b className="text-ink">{field}</b><span className="min-w-0 break-words text-muted line-through decoration-muted/60">{before}</span><ArrowRight size={13} className="shrink-0 text-muted" aria-label="to" /><span className="min-w-0 break-words font-semibold text-ink">{after}</span></li>)}</ul></>
            : <p className="text-muted">No changes yet.</p>}
        </div>
        {error && <p role="alert" className="mb-3 rounded-xl bg-danger-soft p-3 text-body text-danger-ink">{error}</p>}
        <div className="flex flex-wrap justify-end gap-2"><button type="button" className={tw('button button-secondary')} onClick={onClose} disabled={busy}>Cancel</button><button type="button" className={tw('button button-primary')} onClick={() => void save()} disabled={busy || !changes.length || Object.values(issues).some(Boolean)}><BusyIcon busy={busy} icon={Check} />{busy ? 'Saving…' : 'Save settings'}</button></div>
      </footer>
    </div>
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
    <header className="flex items-start justify-between gap-4 border-b border-line pb-4"><div><p className="text-small font-bold text-accent-ink">PPC / SHOP FLOOR</p><h2 id={`${id}-title`} className="mt-1 text-head font-bold">Working hours</h2><p className="mt-1 text-body text-muted">Planned start and finish dates count only these hours, in India time.</p></div><button className={tw('icon-button')} aria-label="Close" onClick={onClose} disabled={busy}><X size={18} /></button></header>
    <div className="grid gap-4 py-5 sm:grid-cols-2">
      <label className="text-body font-semibold">Shift starts<input className={`${fieldClass} mt-1.5`} type="time" value={start} onChange={(event) => setStart(event.target.value)} /></label>
      <label className="text-body font-semibold">Shift ends<input className={`${fieldClass} mt-1.5`} type="time" value={end} onChange={(event) => setEnd(event.target.value)} /></label>
      <fieldset className="sm:col-span-2"><legend className="text-body font-semibold">Working days</legend><div className="mt-1.5 flex flex-wrap gap-1.5">{DAYS.map((label, day) => { const on = days.includes(day); return <button key={label} type="button" aria-pressed={on} className={`min-h-10 min-w-12 rounded-lg border px-3 text-small font-bold transition-colors focus-visible:outline-2 focus-visible:outline-[var(--focus-line)] ${on ? 'border-accent-ink bg-accent-soft text-accent-ink' : 'border-line bg-surface text-muted hover:bg-surface-hover'}`} onClick={() => setDays(on ? days.filter((item) => item !== day) : [...days, day].sort())}>{label}</button> })}</div></fieldset>
      <p className={`rounded-xl p-3 text-small sm:col-span-2 ${issue ? 'bg-danger-soft font-semibold text-danger-ink' : 'bg-surface-soft text-ink-soft'}`} role={issue ? 'alert' : undefined}>{issue || `Review: ${duration(perWeek)} of machine time a week · ${days.map((day) => DAYS[day]).join(', ')} · ${start}–${end}`}</p>
    </div>
    {error && <p role="alert" className="mb-4 rounded-xl bg-danger-soft p-3 text-body text-danger-ink">{error}</p>}
    <footer className="flex flex-wrap justify-end gap-2 border-t border-line pt-4"><button type="button" className={tw('button button-secondary')} onClick={onClose} disabled={busy}>Cancel</button><button type="button" className={tw('button button-primary')} onClick={() => void save()} disabled={busy || !!issue}>{busy ? 'Saving…' : 'Save working hours'}</button></footer>
  </dialog>
}
