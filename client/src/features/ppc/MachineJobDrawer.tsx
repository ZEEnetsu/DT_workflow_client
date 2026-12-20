import { Fragment, useId, useState } from 'react'
import { OctagonX, Play, Settings2, X } from 'lucide-react'
import { orderLabel } from '../../domain/orders'
import { Drawer } from '../../shared/components/Drawer'
import { tw } from '../../shared/styles/classes'
import { assignOperation, type MachinePlanView, type PlannedJob } from './machine-plan-api'
import { boxState, canEmergencyStart, hm, hms, isActive, shortSpan, STATE_LABEL, type SheetRow } from './machine-sheet'
import { useWorkClock } from './OpStrip'
import { suggestMachine } from './operation-route'
import { Select } from '../../shared/ui/Select'

/** Blockers PPC clears by choosing another machine for the operation. */
const MACHINE_BLOCKERS = new Set(['Assign a physical machine', 'Machine is out of service', 'Machine type no longer matches the operation'])
const needsMachine = (op: PlannedJob) => !op.quick && (op.status === 'Queued' || op.status === 'Stopped') && (!op.machineId || MACHINE_BLOCKERS.has(op.blocker ?? ''))
/** Blockers cleared in the machine's settings: the machinist runs the machine, not the operation. */
export const isMachinistBlocker = (blocker?: string) => !!blocker && (blocker.startsWith('Assign a machinist') || blocker === 'Machinist is unavailable' || blocker === 'Machinist needs this operation skill')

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
  if (job.quick && !job.blocker) return <div className="mp-hero h-ready"><span className="mp-eyebrow">Quick job · {job.type}</span><b className="big">Shared</b>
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

/** The operation's physical machine; whoever runs that machine runs the operation. */
function AssignBox({ op, view, onSaved }: { op: PlannedJob; view: MachinePlanView; onSaved: (view: MachinePlanView, message: string) => void }) {
  const id = useId()
  const machines = view.shopMachines.filter((machine) => machine.status === 'Active' && machine.type === op.type)
  const runner = (machineId: string) => view.machines.find((machine) => machine.id === machineId)?.machinistName
  const [machineId, setMachineId] = useState(op.machineId && machines.some((machine) => machine.id === op.machineId) ? op.machineId : suggestMachine(view, op.type) ?? '')
  const [busy, setBusy] = useState(false), [error, setError] = useState('')
  const code = view.shopMachines.find((machine) => machine.id === machineId)?.code, name = machineId ? runner(machineId) : undefined
  const review = !machineId ? `OP ${op.index + 1} stays without a machine` : machineId !== op.machineId ? `OP ${op.index + 1} joins ${code}'s queue as a new arrival` : `OP ${op.index + 1} keeps its place on ${code}`
  const save = async () => {
    setBusy(true); setError('')
    try { onSaved(await assignOperation({ key: op.key, partRevision: op.partRevision ?? 0, machineId: machineId || null }), `OP ${op.index + 1} of ${op.partNo} assigned${code ? ` to ${code}` : ''}${name ? ` · ${name} runs it` : ''}.`) }
    catch (failure) { setError(failure instanceof Error ? failure.message : 'Could not save the assignment.') } finally { setBusy(false) }
  }
  return <div className="mp-assign">
    <label htmlFor={`${id}-machine`}>Physical machine
      <Select id={`${id}-machine`} value={machineId} onChange={(event) => setMachineId(event.target.value)} aria-describedby={`${id}-review`}>
        <option value="">No machine</option>{machines.map((machine) => <option key={machine.id} value={machine.id}>{machine.code} · {runner(machine.id) ?? 'no machinist yet'}</option>)}
      </Select></label>
    {!machines.length && <p className="mp-fieldnote err">No active {op.type} machine. Ask the Director to add one.</p>}
    <p id={`${id}-review`} className="mp-review">Review: {review}{machineId ? ` · ${name ? `${name} runs it` : 'pick its machinist in Machine settings'}` : ''}.</p>
    {error && <p role="alert" className="mp-fieldnote err">{error}</p>}
    <div><button type="button" className="mp-btn sm pri" disabled={busy || machineId === (op.machineId ?? '')} onClick={() => void save()}>{busy ? 'Saving…' : 'Save machine'}</button></div>
  </div>
}

/** One operation's details: its state and the whole route, with PPC's emergency controls and machine assignment. */
export function MachineJobDrawer({ row, view, asOf, codeOf, onClose, onEmergency, onSaved, onSettings }: {
  row: SheetRow; view: MachinePlanView; asOf?: string; codeOf: (id?: string) => string
  onClose: () => void; onEmergency: (job: PlannedJob, action: 'Start' | 'Stop') => void; onSaved: (view: MachinePlanView, message: string) => void
  /** Opens the machine's settings, where its machinist is chosen. */
  onSettings: (machineId: string) => void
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
              <span className="mp-opc-w">{op.quick ? op.doneByName ? `Done by ${op.doneByName}` : 'Shared · whoever is free' : op.status === 'Finished' ? `Worked by ${op.workedBy?.join(', ') || op.machinistName || '—'}` : op.machinistName ?? 'No machinist on this machine'}</span>
              {!op.quick && op.status !== 'Finished' && op.workedBy?.some((name) => name !== op.machinistName) && <span className="mp-opc-w">Worked by {op.workedBy.join(', ')}</span>}
              <div className="mp-opc-f"><span>{op.type}</span><span>{op.blocker && state === 'blocked' ? op.blocker : STATE_LABEL[state]}</span></div>
              <div className="mp-opc-t num">{hm(op.unitMinutes)} × {op.pieces} pcs = <b>{hm(op.estimateMinutes)} hr</b>{op.status !== 'Finished' && op.completedPieces > 0 ? ` · ${op.completedPieces}/${op.pieces} pcs done` : ''}{op.status === 'Finished' ? ` · actual ${hm(op.actualMinutes)} hr` : ''}</div>
              {isActive(op) && <div className="mp-acts"><button type="button" className="mp-btn sm stop" onClick={() => onEmergency(op, 'Stop')}><OctagonX size={13} aria-hidden="true" />Emergency stop</button></div>}
              {canEmergencyStart(op) && <div className="mp-acts"><button type="button" className="mp-btn sm" onClick={() => onEmergency(op, 'Start')}><Play size={12} aria-hidden="true" />Start</button></div>}
              {needsMachine(op) ? <><p className="mp-warnline">{op.blocker ?? 'Assign a physical machine'}</p><AssignBox key={`${op.key}:${op.partRevision}`} op={op} view={view} onSaved={onSaved} /></>
                : op.machineId && isMachinistBlocker(op.blocker) && <><p className="mp-warnline">{op.blocker}</p><div className="mp-acts"><button type="button" className="mp-btn sm pri" onClick={() => onSettings(op.machineId!)}><Settings2 size={12} aria-hidden="true" />{codeOf(op.machineId)} settings</button></div></>}
            </section>
          </Fragment>
        })}</div>
      </div>
    </div>
  </Drawer>
}
