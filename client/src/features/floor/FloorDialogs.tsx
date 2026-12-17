import { useId, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from 'react'
import { AlertTriangle, ArrowRight, FileText, LogOut, Play, ThumbsUp } from 'lucide-react'
import { dialogClass, useModal } from '../../shared/components/Dialog'
import type { PlannedJob } from '../ppc/machine-plan-api'
import type { FloorPerson } from './floor-api'
import { quickWork } from './floor-model'

/** A stable colour per person, so a face is easy to find from a distance. */
const hueOf = (id: string) => ([...id].reduce((hash, char) => Math.imul(hash ^ char.charCodeAt(0), 16777619), 2166136261) >>> 0) % 360
export function Avatar({ person, size = '' }: { person: Pick<FloorPerson, 'id' | 'name'>; size?: '' | 'sm' | 'lg' }) {
  return <span className={`sf-av ${size}`} style={{ '--h': hueOf(person.id) } as CSSProperties} aria-hidden="true">{person.name.slice(0, 2).toUpperCase()}</span>
}

/** A large dialog for the floor, on the shared native dialog: Escape closes it unless work is being saved. */
function FloorDialog({ title, sub, children, footer, error, busy, onClose, initialFocus, className = '' }: {
  title: ReactNode; sub?: ReactNode; children?: ReactNode; footer: ReactNode; error?: string; busy: boolean; onClose: () => void; initialFocus?: RefObject<HTMLElement | null>; className?: string
}) {
  const id = useId(), modal = useModal(onClose, busy, initialFocus)
  return <dialog {...modal} className={`${dialogClass} sf-modal ${className}`} aria-labelledby={`${id}-title`}>
    <h2 id={`${id}-title`}>{title}</h2>{sub && <p className="sub">{sub}</p>}
    {children}
    {error && <p role="alert" className="err">{error}</p>}
    <div className="sf-mfoot">{footer}</div>
  </dialog>
}

export function Faces({ people, selected, onPick, machineOf, label = 'People on the floor', describedBy }: {
  people: FloorPerson[]; selected?: string; onPick: (id: string) => void; machineOf: (id: string) => string; label?: string; describedBy?: string
}) {
  return <div className="sf-faces" role="group" aria-label={label} aria-describedby={describedBy}>{people.map((person) =>
    <button key={person.id} type="button" className="sf-face" aria-pressed={person.id === selected} onClick={() => onPick(person.id)}>
      <Avatar person={person} /><b>{person.name}</b><span>{machineOf(person.id)}</span>
    </button>)}</div>
}

/** The pieces of a batch in a circle, as on the floor's paper plan. */
export function Qty({ pieces, size = '' }: { pieces: number; size?: '' | 'lg' }) {
  return <span className={`sf-qty num ${size}`} role="img" aria-label={`${pieces} ${pieces === 1 ? 'piece' : 'pieces'}`} title={`${pieces} ${pieces === 1 ? 'piece' : 'pieces'}`}>
    {pieces}<small aria-hidden="true">pcs</small>
  </span>
}

export function TakeDialog({ job, where, people, machineOf, busy, error, onClose, onConfirm }: {
  job: PlannedJob; where: string; people: FloorPerson[]; machineOf: (id: string) => string; busy: boolean; error: string;
  onClose: () => void; onConfirm: (who: string) => void
}) {
  const id = useId(), [who, setWho] = useState<string>(), [tried, setTried] = useState(false)
  const person = people.find((item) => item.id === who), missing = tried && !person
  return <FloorDialog title={<>Take <span className="num">{job.partNo}</span> on {where}</>} sub="Choose the worker taking this quick job. Its timer starts when you confirm."
    busy={busy} error={error} onClose={onClose} footer={<><button type="button" className="sf-btn" onClick={onClose} disabled={busy}>Cancel</button>
      <button type="button" className="sf-btn go" disabled={busy || !people.length} onClick={() => person ? onConfirm(person.id) : setTried(true)}><Play size={22} aria-hidden="true" />{busy ? 'Starting…' : 'Take job and start timer'}</button></>}>
    <div className="sf-done-card"><Qty pieces={job.pieces} size="lg" /><div className="sf-done-part"><b className="num">{job.partNo}</b><span>{job.partName}</span>
      <small>OP {job.index + 1} of {job.steps} · {job.modelName} · order {job.orderCode}</small></div></div>
    <div className="sf-done-pick"><p id={`${id}-who`} className="sf-pick-h">Who is taking the {quickWork(job.type)}?</p>
      {!people.length && <p className="sf-field-err">No worker is free right now. Finish or stop their current work first.</p>}
      <Faces people={people} selected={who} onPick={(value) => { setWho(value); setTried(false) }} machineOf={machineOf} label={`Worker taking ${job.partNo}`} describedBy={missing ? `${id}-who-error` : undefined} />
      {missing && <p id={`${id}-who-error`} role="alert" className="sf-field-err"><AlertTriangle size={18} aria-hidden="true" />Choose a worker.</p>}</div>
  </FloorDialog>
}

/**
 * The thumbs-up check: is this part really done here? A planned machine's work is recorded for its machinist; a quick
 * job needs who did it. The last operation sends the batch to Quality, which the screen cannot undo, so it says so.
 */
export function DoneDialog({ job, where, machinist, people, next, busy, error, onClose, onConfirm }: {
  job: PlannedJob; where: string; machinist?: FloorPerson; people: FloorPerson[]
  next: { text: string; quality: boolean }; busy: boolean; error: string; onClose: () => void; onConfirm: (who: string) => void
}) {
  const id = useId()
  const [tried, setTried] = useState(false)
  const yes = useRef<HTMLButtonElement>(null), notYet = useRef<HTMLButtonElement>(null)
  const person = machinist ?? people.find((item) => item.id === job.takenBy)
  const missing = tried && !person
  const confirm = () => { if (person) onConfirm(person.id); else setTried(true) }
  return <FloorDialog className="sf-done" title={<>Is <span className="num">{job.partNo}</span> done {job.quick ? 'at' : 'on'} {where}?</>} initialFocus={next.quality ? notYet : yes}
    busy={busy} error={error} onClose={onClose}
    footer={<><button ref={notYet} type="button" className="sf-btn" onClick={onClose} disabled={busy}>Not yet</button>
      <button ref={yes} type="button" className="sf-btn go" disabled={busy} onClick={confirm} aria-describedby={missing ? `${id}-who-error` : undefined}>
        <ThumbsUp size={24} aria-hidden="true" />{busy ? 'Saving…' : next.quality ? 'Yes, send to Quality' : 'Yes, done'}</button></>}>
    <div className="sf-done-card">
      <Qty pieces={job.pieces} size="lg" />
      <div className="sf-done-part">
        <b className="num">{job.partNo}</b><span>{job.partName}</span>
        <small>OP {job.index + 1} of {job.steps} · {job.modelName} · order {job.orderCode}</small>
      </div>
      {job.priority !== 'Normal' && <span className={`sf-pri ${job.priority.toLowerCase()}`}>{job.priority}</span>}
    </div>
    {person ? <div className="sf-done-who"><Avatar person={person} /><div><b>{person.name}</b><span>{job.quick ? 'Took this quick job' : `${where}'s machinist`} · work is recorded for them</span></div></div>
      : <p id={`${id}-who-error`} role="alert" className="sf-field-err"><AlertTriangle size={18} aria-hidden="true" />The worker is unavailable. Refresh the screen.</p>}
    <p className={`sf-next${next.quality ? ' last' : ''}`}>{next.quality
      ? <><AlertTriangle size={22} aria-hidden="true" /><span>Last operation: all <b>{job.pieces} pcs</b> go to <b>Quality</b> for inspection. This can't be undone from the screen.</span></>
      : <><ArrowRight size={22} aria-hidden="true" /><span>Goes next to <b>{next.text}</b></span></>}</p>
  </FloorDialog>
}

export function CallDialog({ reasons, people, busy, error, machineOf, onClose, onSend }: {
  reasons: string[]; people: FloorPerson[]; busy: boolean; error: string; machineOf: (id: string) => string; onClose: () => void; onSend: (reason: string, who: string) => void
}) {
  const [reason, setReason] = useState<string>(), [who, setWho] = useState<string>()
  return <FloorDialog title="Call PPC" sub="PPC gets an alert on their screen with the reason and who is calling." busy={busy} error={error} onClose={onClose}
    footer={<><button type="button" className="sf-btn sm" onClick={onClose} disabled={busy}>Cancel</button>
      <button type="button" className="sf-btn pri sm" disabled={!reason || !who || busy} onClick={() => reason && who && onSend(reason, who)}>{busy ? 'Calling…' : reason && who ? `Call PPC · ${reason}` : 'Choose a reason and who is calling'}</button></>}>
    <div className="sf-chips">{reasons.map((item) => <button key={item} type="button" className={`sf-chip${item === 'Machine breakdown' || item === 'Quality issue' ? ' alarm' : ''}`} aria-pressed={reason === item} onClick={() => setReason(item)}>
      {item === 'Machine breakdown' || item === 'Quality issue' ? <AlertTriangle size={22} aria-hidden="true" /> : <FileText size={22} aria-hidden="true" />}<span>{item}</span>
    </button>)}</div>
    <p className="sf-pick-h">Who is calling?</p>
    <Faces people={people} selected={who} onPick={setWho} machineOf={machineOf} label="Who is calling?" />
  </FloorDialog>
}

export function SignOutDialog({ busy, onClose, onConfirm }: { busy: boolean; onClose: () => void; onConfirm: () => void }) {
  return <FloorDialog title="Sign this screen out?" sub="Machinists cannot use the screen until PPC signs it in again." busy={busy} onClose={onClose}
    footer={<><button type="button" className="sf-btn sm" onClick={onClose} disabled={busy}>Keep signed in</button><button type="button" className="sf-btn sm" disabled={busy} onClick={onConfirm}><LogOut size={20} aria-hidden="true" />Sign out</button></>} />
}
