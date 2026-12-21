import { useId, useRef, useState } from 'react'
import { isQuickType } from '../../domain/operations'
import type { Machinist, ShopMachine } from '../../domain/types'
import { saveMachineSettings, saveWorkCalendar, type MachinePlanView, type WorkCalendar } from './machine-plan-api'
import { formatWorkMinutes } from './work-time'
import { Select } from '../../shared/ui/Select'
import { TimeInput } from '../../shared/ui/DateInput'
import { Window, Group, Changes } from '../../shared/ui/Window'
import { Button } from '../../shared/ui/Button'
import { Field, FieldError, Affix } from '../../shared/ui/Field'
import { Message } from '../../shared/ui/Message'
import { ChoiceCard } from '../../shared/ui/Choice'

const duration = formatWorkMinutes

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
  const id = useId(), first = useRef<HTMLSelectElement>(null)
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
  return <Window title={<>{machine.code} <span className="font-normal text-muted">{machine.type}</span></>} line={`The Director sets the code and type. ${own.length ? `${plural(own.length, 'open operation')} on it now.` : 'No open operations on it yet.'}`} closeLabel="Close machine settings" busy={busy} initialFocus={first} onClose={onClose}
    summary={changes.length ? <Changes count items={changes.map(([name, before, after]) => ({ name, before, after }))} /> : 'No changes yet.'}
    actions={<><Button disabled={busy} onClick={onClose}>Cancel</Button><Button kind="main" disabled={!changes.length || Object.values(issues).some(Boolean)} busy={busy} busyLabel="Saving…" onClick={() => void save()}>Save settings</Button></>}>
    <fieldset disabled={busy}>
      {quick ? <Message signal="idle" live={false}>{handover}</Message>
        : <Field label="Machinist" error={issues.machinist} hint={<span aria-live="polite">{handover}{!skilled.length && ` No machinist has the ${machine.type} skill yet. Set skills on the Machinists page.`}</span>}>
          <Select ref={first} value={machinistId} onChange={(event) => setMachinistId(event.target.value)}>
            <option value="">No machinist</option>
            {current && !skilled.includes(current) && <option value={current.id}>{current.name} ({current.code}) · {current.removedAt ? 'removed' : `no ${machine.type} skill`}</option>}
            {skilled.map((person) => { const also = runsAlso(person.id); return <option key={person.id} value={person.id}>{person.name} ({person.code}){also.length ? ` · also on ${also.join(', ')}` : ''}</option> })}
          </Select>
        </Field>}
      <Field className="max-w-[260px]" label="Setup time per job" error={issues.setup} hint="The plan adds it before every waiting job on this machine.">
        <Affix after="min"><input type="number" min={0} max={600} step={1} inputMode="numeric" value={setup} onChange={(event) => setSetup(event.target.value)} /></Affix>
      </Field>
      <fieldset className="ui-group" aria-describedby={`${id}-status-hint`}>
        <legend className="mb-2 p-0 text-body font-semibold">Availability</legend>
        <div data-columns={2}>{(['Active', 'Out of service'] as const).map((value) => <ChoiceCard key={value} name={`${id}-status`} checked={status === value} onChange={() => setStatus(value)}>{value}</ChoiceCard>)}</div>
        {issues.status ? <FieldError id={`${id}-status-hint`}>{issues.status}</FieldError> : <p id={`${id}-status-hint`} className="ui-field-hint">{status === 'Active' ? 'Its queue is planned and the shop floor marks its work done.' : 'Its waiting operations show “Machine is out of service” until it is back.'}</p>}
      </fieldset>
    </fieldset>
    {error && <Message>{error}</Message>}
  </Window>
}

export const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
/** The shop's working hours: planned working minutes become dates inside them. */
export function CalendarDialog({ calendar, onClose, onSaved }: { calendar: WorkCalendar; onClose: () => void; onSaved: (view: MachinePlanView) => void }) {
  const [start, setStart] = useState(calendar.start), [end, setEnd] = useState(calendar.end), [days, setDays] = useState(calendar.days)
  const [busy, setBusy] = useState(false), [error, setError] = useState('')
  const issue = !/^\d\d:\d\d$/.test(start) || !/^\d\d:\d\d$/.test(end) ? 'Enter both times.' : end <= start ? 'The shift must end after it starts.' : !days.length ? 'Choose at least one working day.' : ''
  const [h1, m1] = start.split(':').map(Number), [h2, m2] = end.split(':').map(Number)
  const perWeek = issue ? 0 : ((h2 * 60 + m2) - (h1 * 60 + m1)) * days.length
  const save = async () => {
    if (issue) return
    setBusy(true); setError('')
    try { onSaved(await saveWorkCalendar({ start, end, days })) } catch (failure) { setError(failure instanceof Error ? failure.message : 'Could not save working hours.') } finally { setBusy(false) }
  }
  return <Window size="m" title="Working hours" line="Planned start and finish dates count only these hours, in India time." busy={busy} onClose={onClose}
    summary={!issue && <><b>{duration(perWeek)}</b>of machine time a week · {days.map((day) => DAYS[day]).join(', ')} · {start}–{end}</>}
    actions={<><Button disabled={busy} onClick={onClose}>Cancel</Button><Button kind="main" disabled={!!issue} busy={busy} busyLabel="Saving…" onClick={() => void save()}>Save working hours</Button></>}>
    <Group columns={2}>
      <Field label="Shift starts"><TimeInput value={start} onChange={(event) => setStart(event.target.value)} /></Field>
      <Field label="Shift ends"><TimeInput value={end} onChange={(event) => setEnd(event.target.value)} /></Field>
    </Group>
    <fieldset><legend className="mb-2 p-0 text-body font-semibold">Working days</legend><div className="ui-days">{DAYS.map((label, day) => { const on = days.includes(day); return <button key={label} type="button" aria-pressed={on} onClick={() => setDays(on ? days.filter((item) => item !== day) : [...days, day].sort())}>{label}</button> })}</div></fieldset>
    <FieldError>{issue}</FieldError>
    {error && <Message>{error}</Message>}
  </Window>
}
