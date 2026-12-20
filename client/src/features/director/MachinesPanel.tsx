import { PersistentMessage } from '../../shared/components/PersistentMessage'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { CircleCheckBig, Hammer, Minus, PackageOpen, Plus } from 'lucide-react'
import { StatusBadge } from '../../shared/components/ui'
import { useLiveQuery } from '../../shared/hooks/useLiveQuery'
import { tw } from '../../shared/styles/classes'
import { modelCodeOf } from '../../domain/orders'
import { LIMITS, reasonIssue } from '../../domain/input-rules'
import { changeMachines, machineImpact, projectMachines, type MachineImpact, type MachineProgress, type Project } from './api'
import { MAX_MACHINES } from './project-form'
import { Window } from '../../shared/ui/Window'
import { Button } from '../../shared/ui/Button'
import { Field } from '../../shared/ui/Field'
import { Message, Loading } from '../../shared/ui/Message'
import { Effects, Effect } from '../../shared/ui/Details'

const REASON = 'Reason for the change'
const PROGRESS_TONE: Record<MachineProgress['status'], 'neutral' | 'amber' | 'green'> = { 'Not started': 'neutral', 'In build': 'amber', Assembled: 'green' }
const PROGRESS_ICON = { 'Not started': PackageOpen, 'In build': Hammer, Assembled: CircleCheckBig }

/**
 * What the new count does, then the change: new serials, machines removed, and ordered parts now short or spare.
 * An active order's change is explained: PPC and Assembly plan around it.
 */
function MachineChangeDialog({ project, count, onClose, onSaved }: { project: Project; count: number; onClose: () => void; onSaved: (project: Project) => void }) {
  const [impact, setImpact] = useState<MachineImpact | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [reason, setReason] = useState('')
  const [reasonError, setReasonError] = useState('')
  const asksReason = project.status === 'Active'
  useEffect(() => {
    let live = true
    machineImpact(project.code, count).then((value) => { if (live) setImpact(value) }).catch((failure) => { if (live) setError(failure instanceof Error ? failure.message : 'Could not work out the change.') })
    return () => { live = false }
  }, [project.code, count])

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (busy || !impact || impact.blocked) return
    const issue = asksReason ? reasonIssue(reason, REASON) : undefined
    setReasonError(issue ?? '')
    if (issue) return
    setBusy(true); setError('')
    try { onSaved((await changeMachines(project, count, asksReason ? reason : undefined)).project) } catch (failure) { setError(failure instanceof Error ? failure.message : 'Could not change the machines.') } finally { setBusy(false) }
  }
  const short = impact?.parts.filter((part) => part.short > 0) ?? []
  const spare = impact?.parts.filter((part) => part.spare > 0) ?? []

  return <Window id="machines-change" title={`${project.machineCount ?? 1} → ${count} machines`} line={`${project.code} · ${project.name}`} busy={busy} onClose={onClose} onSubmit={(event) => void submit(event)}
    actions={<><Button disabled={busy} onClick={onClose}>Cancel</Button><Button type="submit" kind="main" disabled={!impact || !!impact.blocked} busy={busy} busyLabel="Saving…">{`Build ${count} ${count === 1 ? 'machine' : 'machines'}`}</Button></>}>
    {!impact && !error && <Loading label="Working out the change…" rows={2} />}
    {impact && <Effects>
      {impact.added.length > 0 && <Effect signal="done">Adds <b>{impact.added.join(', ')}</b>. Every part's required pieces grow with them; orders not sent yet follow.</Effect>}
      {impact.removed.length > 0 && <Effect signal="todo">Removes <b>{impact.removed.join(', ')}</b>, which have not started building. Their numbers are not used again.</Effect>}
      {short.length > 0 && <Effect signal="problem"><b>{short.length} {short.length === 1 ? 'part' : 'parts'}</b> already ordered will be short: {short.map((part) => `${part.partNo} (${part.short} pcs)`).join(', ')}. PPC re-orders them once the purchase order is received.</Effect>}
      {spare.length > 0 && <Effect>{spare.map((part) => `${part.partNo} (${part.spare} pcs)`).join(', ')} already ordered become spare.</Effect>}
    </Effects>}
    {impact?.blocked && <Message>{impact.blocked}</Message>}
    {asksReason && impact && !impact.blocked && <Field label={REASON} error={reasonError}>
      <textarea rows={2} maxLength={LIMITS.reason} value={reason} disabled={busy} onChange={(event) => { setReason(event.target.value); if (reasonError) setReasonError(reasonIssue(event.target.value, REASON) ?? '') }} />
    </Field>}
    <PersistentMessage scope="director-machines-action-error" text={error} onDismiss={() => setError('')} />
  </Window>
}

/**
 * The machines an order builds, each identified by its serial (1-BPM5069…) with how far its assemblies are.
 * The Director changes how many: more take the model's next serials, fewer drop the highest not yet building.
 */
export function MachinesPanel({ project, canEdit, onChanged }: { project: Project; canEdit: boolean; onChanged: (project: Project) => void }) {
  const machines = useLiveQuery(() => projectMachines(project.code))
  const { refresh } = machines
  const current = project.machineCount ?? 1
  const [count, setCount] = useState(current)
  const [confirming, setConfirming] = useState(false)
  // A saved change (here or elsewhere) shows the new count and reloads the machines' progress.
  const seen = useRef(project.revision)
  useEffect(() => {
    setCount(current)
    if (seen.current === project.revision) return
    seen.current = project.revision
    void refresh()
  }, [current, project.revision, refresh])
  // A held or deleted order keeps its machines until it is resumed or restored.
  const editable = canEdit && (project.status === 'Draft' || project.status === 'Active')
  const list = machines.data?.machines ?? []

  return <section className={`${tw('surface')} mt-6 p-5`} aria-labelledby="machines-title">
    <div className="mb-4 flex flex-wrap items-center gap-3">
      <h2 id="machines-title" className="m-0 flex items-center gap-2 font-bold">Machines<span className={tw('count-chip')}>{current}</span></h2>
      {machines.data && <span className="text-small font-semibold text-muted">Serials n-{machines.data.serialPrefix}{project.modelCode ?? modelCodeOf(project.code)}</span>}
      {editable && <div className="ml-auto flex items-center gap-2" role="group" aria-label="Number of machines">
        <button type="button" className={tw('q-step-btn')} aria-label="One machine less" disabled={count <= 1} onClick={() => setCount((value) => Math.max(1, value - 1))}><Minus size={18} /></button>
        <input className={`${tw('q-step-input')} !w-20`} type="number" inputMode="numeric" min={1} max={MAX_MACHINES} step={1} value={count} aria-label="Machines to build"
          onChange={(event) => { const next = Math.floor(Number(event.target.value)); setCount(Number.isFinite(next) ? Math.max(1, Math.min(MAX_MACHINES, next)) : current) }} />
        <button type="button" className={tw('q-step-btn')} aria-label="One machine more" disabled={count >= MAX_MACHINES} onClick={() => setCount((value) => Math.min(MAX_MACHINES, value + 1))}><Plus size={18} /></button>
        <button type="button" className={tw('button button-primary q-touch')} disabled={count === current} onClick={() => setConfirming(true)}>Change</button>
      </div>}
    </div>
    {machines.error && <p role="alert" className={tw('q-error')}>{machines.error}</p>}
    {list.length > 0 && <ul className="m-0 grid list-none gap-2.5 p-0 sm:grid-cols-2 xl:grid-cols-4">{list.map((machine) => {
      const Icon = PROGRESS_ICON[machine.status]
      return <li key={machine.serial} className="flex items-center gap-3 rounded-xl bg-surface-soft p-3 ring-1 ring-line">
        <span className="grid size-10 shrink-0 place-items-center rounded-lg bg-surface text-accent-ink ring-1 ring-line" aria-hidden="true"><Icon size={18} /></span>
        <span className="min-w-0 flex-1"><strong className="block text-body font-extrabold text-ink">{machine.name}</strong><small className="text-small font-semibold text-muted">{machine.assemblies ? `${machine.assembled}/${machine.assemblies} assemblies built` : 'No assemblies yet'}</small></span>
        <StatusBadge tone={PROGRESS_TONE[machine.status]}>{machine.status}</StatusBadge>
      </li>
    })}</ul>}
    {confirming && <MachineChangeDialog project={project} count={count} onClose={() => setConfirming(false)} onSaved={(next) => { setConfirming(false); onChanged(next) }} />}
  </section>
}
