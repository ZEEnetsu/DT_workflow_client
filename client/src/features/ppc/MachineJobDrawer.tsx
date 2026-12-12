import { Fragment, useId, useState } from 'react'
import { OctagonX, Play, X } from 'lucide-react'
import { orderLabel } from '../../domain/orders'
import type { Machinist } from '../../domain/types'
import { Drawer } from '../../shared/components/Drawer'
import { tw } from '../../shared/styles/classes'
import { assignOperation, type MachinePlanView, type PlannedJob } from './machine-plan-api'
import { boxState, canEmergencyStart, hm, hms, isActive, shortSpan, STATE_LABEL, type SheetRow } from './machine-sheet'
import { useWorkClock } from './OpStrip'
import { suggestOperationResources } from './operation-route'

/** Blockers PPC clears by choosing a machine or machinist for the operation. */
const ASSIGNMENT_BLOCKERS = new Set(['Assign a physical machine', 'Machine is out of service', 'Machine type no longer matches the operation', 'Assign a machinist', 'Machinist is unavailable', 'Machinist needs this operation skill'])
const needsAssignment = (op: PlannedJob) => !op.quick && (op.status === 'Queued' || op.status === 'Stopped') && (!op.machineId || !op.machinistId || ASSIGNMENT_BLOCKERS.has(op.blocker ?? ''))

function LiveHero({ job, code, asOf }: { job: PlannedJob; code: string; asOf?: string }) {
  const clock = useWorkClock(job, asOf), running = job.status === 'Running'
  return <div className={`mp-hero ${running ? 'h-running' : 'h-paused'}`}>
    <span className="mp-eyebrow">{running ? 'Running on' : 'On hold at'} {code}</span>
    <b className="big num" role="timer">{hms(clock.left)}</b>
    <span>left of {hm(job.estimateMinutes)} hr · {job.completedPieces}/{job.pieces} pcs done{clock.over > 0 && <em className="mp-ovt num">+{shortSpan(clock.over)} over</em>}</span>
    <div className="mp-hbar" role="progressbar" aria-label="Work done" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round((1 - clock.share) * 100)}><i style={{ transform: `scaleX(${(1 - clock.share).toFixed(3)})` }} /></div>
  </div>
}

/** What matters most about this operation now: time left, time waited, time until it arrives, or why it is blocked. */
function Hero({ row, code, codeOf, asOf }: { row: SheetRow; code: string; codeOf: (id?: string) => string; asOf?: string }) {
  const { job, route, now } = row
  if (job.status === 'Finished') return <div className="mp-hero h-fin"><span className="mp-eyebrow">Finished on {code}</span><b className="big num">{hm(job.actualMinutes)} hr</b><span>Actual time · planned {hm(job.estimateMinutes)} hr</span></div>
  if (isActive(job)) return <LiveHero job={job} code={code} asOf={asOf} />
  if (job.quick && !job.blocker) return <div className="mp-hero h-ready"><span className="mp-eyebrow">Quick job · {job.type}</span><b className="big">{job.claimedByName ? `${job.claimedByName} is on it` : 'Shared'}</b>
    <span>No fixed person: whoever is free does it, and the shop floor marks it done with who did it. {job.startMinutes ? `Planned in ${hm(job.startMinutes)} working hr.` : 'It can be done now.'}</span></div>
  if (!job.machineId && !job.quick) return <div className="mp-hero h-blk"><span className="mp-eyebrow">Needs a machine</span><b className="big">Assign a physical {job.type} below</b><span>It joins that machine's queue as a new arrival.</span></div>
  if (job.blocker) return <div className="mp-hero h-blk"><span className="mp-eyebrow">Blocked on {code}</span><b className="big">{job.blocker}</b><span>It gets a planned start once this is cleared.</span></div>
  if (row.cls === 'ready') {
    const waited = job.queuedAt ? Math.max(0, (Date.now() - Date.parse(job.queuedAt)) / 60_000) : undefined
    return <div className="mp-hero h-ready"><span className="mp-eyebrow">{job.status === 'Stopped' ? 'Stopped at' : 'Waiting at'} {code}{waited !== undefined ? ' for' : ''}</span><b className="big num">{waited !== undefined ? `${hm(waited)} hr` : 'Ready'}</b>
      <span>{job.startMinutes ? `Starts in ${hm(job.startMinutes)} working hr` : 'First in the plan: it can start now'} · ranked by start, priority, due day, arrival and remaining time</span></div>
  }
  const upstream = route.filter((op) => op.status !== 'Finished' && op.index < job.index && op.index >= (now?.index ?? 0))
  return <div className="mp-hero h-up"><span className="mp-eyebrow">A piece reaches {code} in</span><b className="big num">{hm(job.arriveMinutes)} hr</b>
    <div className="mp-brk">{upstream.map((op) => <div key={op.key}><span>OP {op.index + 1} · {op.machineId ? codeOf(op.machineId) : 'No machine'} · {STATE_LABEL[boxState(op)].toLowerCase()}</span><b className="num">{hm(op.remainingMinutes)} hr left</b></div>)}
      <div className="tot"><span>Starts here in</span><b className="num">{hm(job.startMinutes)} hr</b></div></div></div>
}

function AssignBox({ op, view, people, onSaved }: { op: PlannedJob; view: MachinePlanView; people: Machinist[]; onSaved: (view: MachinePlanView, message: string) => void }) {
  const id = useId()
  const machines = view.shopMachines.filter((machine) => machine.status === 'Active' && machine.type === op.type)
  const skilled = people.filter((person) => !person.removedAt && person.skills.includes(op.type as Machinist['skills'][number]))
  const suggested = suggestOperationResources(view, people, op.type)
  const [machineId, setMachineId] = useState(op.machineId && machines.some((machine) => machine.id === op.machineId) ? op.machineId : suggested.machineId ?? '')
  const [machinistId, setMachinistId] = useState(op.machinistId && skilled.some((person) => person.id === op.machinistId) ? op.machinistId : suggested.machinistId ?? '')
  const [busy, setBusy] = useState(false), [error, setError] = useState('')
  const changed = machineId !== (op.machineId ?? '') || machinistId !== (op.machinistId ?? '')
  const code = view.shopMachines.find((machine) => machine.id === machineId)?.code, name = skilled.find((person) => person.id === machinistId)?.name
  const review = !machineId ? `OP ${op.index + 1} stays without a machine` : machineId !== op.machineId ? `OP ${op.index + 1} joins ${code}'s queue as a new arrival` : `OP ${op.index + 1} keeps its place on ${code}`
  const save = async () => {
    setBusy(true); setError('')
    try { onSaved(await assignOperation({ key: op.key, partRevision: op.partRevision ?? 0, machineId: machineId || null, machinistId: machinistId || null }), `OP ${op.index + 1} of ${op.partNo} assigned${code ? ` to ${code}` : ''}${name ? ` · ${name}` : ''}.`) }
    catch (failure) { setError(failure instanceof Error ? failure.message : 'Could not save the assignment.') } finally { setBusy(false) }
  }
  return <div className="mp-assign">
    <label htmlFor={`${id}-machine`}>Physical machine
      <select id={`${id}-machine`} value={machineId} onChange={(event) => setMachineId(event.target.value)} aria-describedby={`${id}-review`}>
        <option value="">No machine</option>{machines.map((machine) => <option key={machine.id} value={machine.id}>{machine.code}</option>)}
      </select></label>
    {!machines.length && <p className="mp-fieldnote err">No active {op.type} machine. Add one with Add machine.</p>}
    <label htmlFor={`${id}-person`}>Machinist
      <select id={`${id}-person`} value={machinistId} onChange={(event) => setMachinistId(event.target.value)} aria-describedby={`${id}-review`}>
        <option value="">No machinist</option>{skilled.map((person) => <option key={person.id} value={person.id}>{person.name} ({person.code})</option>)}
      </select></label>
    {!skilled.length && <p className="mp-fieldnote err">No machinist has the {op.type} skill. Update the machinist directory.</p>}
    <p id={`${id}-review`} className="mp-review">Review: {review}{name ? ` · ${name}` : ' · no machinist yet'}.</p>
    {error && <p role="alert" className="mp-fieldnote err">{error}</p>}
    <div><button type="button" className="mp-btn sm pri" disabled={busy || !changed} onClick={() => void save()}>{busy ? 'Saving…' : 'Save assignment'}</button></div>
  </div>
}

/** One operation's details: its state and the whole route, with PPC's emergency controls and machine assignment. */
export function MachineJobDrawer({ row, view, people, asOf, codeOf, onClose, onEmergency, onSaved }: {
  row: SheetRow; view: MachinePlanView; people: Machinist[]; asOf?: string; codeOf: (id?: string) => string
  onClose: () => void; onEmergency: (job: PlannedJob, action: 'Start' | 'Stop') => void; onSaved: (view: MachinePlanView, message: string) => void
}) {
  const { job, route, now } = row, code = job.machineId ? codeOf(job.machineId) : 'No machine'
  return <Drawer label={`${job.partNo} operation ${job.index + 1}`} onClose={onClose} className="!w-[min(480px,100vw)]">
    <div className="mp-dr">
      <header className="mp-dr-h">
        <div className="min-w-0"><span className="mp-eyebrow">OP {job.index + 1} · {code}</span><h2 className="num">{job.partNo}</h2><p>{job.partName} · {job.pieces} pcs · {job.modelName} ({orderLabel(job.orderCode)}){job.material ? ` · ${job.material}` : ''}</p></div>
        <button type="button" className={tw('icon-button')} aria-label="Close operation details" onClick={onClose}><X size={18} /></button>
      </header>
      <div className="mp-dr-b">
        <Hero row={row} code={code} codeOf={codeOf} asOf={asOf} />
        <h3>Route</h3>
        <div>{route.map((op, index) => {
          const state = boxState(op)
          return <Fragment key={op.key}>
            {index > 0 && <i className="mp-opc-link" aria-hidden="true" />}
            <section className={`mp-opc s-${state}${op.key === job.key ? ' is-mc' : ''}`} aria-label={`OP ${op.index + 1}`}>
              <div className="mp-opc-top"><span className="mp-opn">OP{op.index + 1}</span>{op.key === job.key && <span className="mp-here">This sheet</span>}{op.key === now?.key && <span className="mp-nowb">Now</span>}</div>
              <b className="mp-opc-m">{op.machineId ? codeOf(op.machineId) : op.quick ? `Any ${op.type}` : 'Machine unassigned'}</b>
              <span className="mp-opc-w">{op.quick ? op.doneByName ? `Done by ${op.doneByName}` : op.claimedByName ? `${op.claimedByName} is on it` : 'Shared · whoever is free' : op.machinistName ?? 'Machinist unassigned'}</span>
              <div className="mp-opc-f"><span>{op.type}</span><span>{op.blocker && state === 'blocked' ? op.blocker : STATE_LABEL[state]}</span></div>
              <div className="mp-opc-t num">{hm(op.unitMinutes)} × {op.pieces} pcs = <b>{hm(op.estimateMinutes)} hr</b>{op.status !== 'Finished' && op.completedPieces > 0 ? ` · ${op.completedPieces}/${op.pieces} pcs done` : ''}{op.status === 'Finished' ? ` · actual ${hm(op.actualMinutes)} hr` : ''}</div>
              {isActive(op) && <div className="mp-acts"><button type="button" className="mp-btn sm stop" onClick={() => onEmergency(op, 'Stop')}><OctagonX size={13} aria-hidden="true" />Emergency stop</button></div>}
              {canEmergencyStart(op) && <div className="mp-acts"><button type="button" className="mp-btn sm" onClick={() => onEmergency(op, 'Start')}><Play size={12} aria-hidden="true" />Emergency start</button></div>}
              {needsAssignment(op) && <><p className="mp-warnline">{op.blocker ?? (!op.machineId ? 'Assign a physical machine' : 'Assign a machinist')}</p><AssignBox key={`${op.key}:${op.partRevision}`} op={op} view={view} people={people} onSaved={onSaved} /></>}
            </section>
          </Fragment>
        })}</div>
      </div>
    </div>
  </Drawer>
}
