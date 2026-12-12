import { useId, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from 'react'
import { AlertTriangle, Check, FileText, LogOut, Pause, Play } from 'lucide-react'
import { dialogClass, useModal } from '../../shared/components/Dialog'
import type { PlannedJob } from '../ppc/machine-plan-api'
import { pieceLimit } from '../ppc/machine-sheet'
import type { FloorPerson } from './floor-api'
import { quickWork } from './floor-model'

/** A stable colour per person, so a face is easy to find from a distance. */
const hueOf = (id: string) => ([...id].reduce((hash, char) => Math.imul(hash ^ char.charCodeAt(0), 16777619), 2166136261) >>> 0) % 360
export function Avatar({ person, size = '' }: { person: Pick<FloorPerson, 'id' | 'name'>; size?: '' | 'sm' | 'lg' }) {
  return <span className={`sf-av ${size}`} style={{ '--h': hueOf(person.id) } as CSSProperties} aria-hidden="true">{person.name.slice(0, 2).toUpperCase()}</span>
}

/** A large dialog for the floor, on the shared native dialog: Escape closes it unless work is being saved. */
function FloorDialog({ title, sub, children, footer, error, busy, onClose, initialFocus }: {
  title: ReactNode; sub?: ReactNode; children?: ReactNode; footer: ReactNode; error?: string; busy: boolean; onClose: () => void; initialFocus?: RefObject<HTMLElement | null>
}) {
  const id = useId(), modal = useModal(onClose, busy, initialFocus)
  return <dialog {...modal} className={`${dialogClass} sf-modal`} aria-labelledby={`${id}-title`}>
    <h2 id={`${id}-title`}>{title}</h2>{sub && <p className="sub">{sub}</p>}
    {children}
    {error && <p role="alert" className="err">{error}</p>}
    <div className="sf-mfoot">{footer}</div>
  </dialog>
}

export function Faces({ people, selected, onPick, machineOf }: { people: FloorPerson[]; selected?: string; onPick: (id: string) => void; machineOf: (id: string) => string }) {
  return <div className="sf-faces" role="group" aria-label="People on the floor">{people.map((person) =>
    <button key={person.id} type="button" className="sf-face" aria-pressed={person.id === selected} onClick={() => onPick(person.id)}>
      <Avatar person={person} /><b>{person.name}</b><span>{machineOf(person.id)}</span>
    </button>)}</div>
}

/** Who did it (or who is taking it): required, one tap on a face, then confirm. */
export function WhoDialog({ title, sub, confirm, people, preselect, busy, error, machineOf, onClose, onConfirm }: {
  title: string; sub: ReactNode; confirm: (name: string) => string; people: FloorPerson[]; preselect?: string; busy: boolean; error: string
  machineOf: (id: string) => string; onClose: () => void; onConfirm: (who: string) => void
}) {
  const [who, setWho] = useState(preselect)
  const name = people.find((person) => person.id === who)?.name
  return <FloorDialog title={title} sub={sub} busy={busy} error={error} onClose={onClose}
    footer={<><button type="button" className="sf-btn sm" onClick={onClose} disabled={busy}>Cancel</button>
      <button type="button" className="sf-btn go sm" disabled={!who || busy} onClick={() => who && onConfirm(who)}><Check size={20} aria-hidden="true" />{busy ? 'Saving…' : name ? confirm(name) : 'Choose who'}</button></>}>
    <Faces people={people} selected={who} onPick={setWho} machineOf={machineOf} />
  </FloorDialog>
}

const ALERTS = new Set(['Machine fault', 'Drawing question'])
const HINTS: Record<string, string> = { Break: 'Tea, lunch', 'Tool change': 'Insert, cutter', Setting: 'Setup, offsets', Material: 'Waiting for stock', 'Machine fault': 'Also alerts PPC',
  'Waiting for QC': 'First-piece check', 'Drawing question': 'Also alerts PPC', Other: 'Anything else' }
/** Why the machine is stopping: one tap puts the job on hold. */
export function HoldDialog({ job, code, reasons, busy, error, onClose, onPick }: { job: PlannedJob; code: string; reasons: string[]; busy: boolean; error: string; onClose: () => void; onPick: (reason: string) => void }) {
  return <FloorDialog title={`Why is ${code} stopping?`} sub={<>{job.partNo} · OP {job.index + 1}. Tap a reason: the job goes on hold at once.</>} busy={busy} error={error} onClose={onClose}
    footer={<button type="button" className="sf-btn sm" onClick={onClose} disabled={busy}>Cancel</button>}>
    <div className="sf-chips">{reasons.map((reason) => <button key={reason} type="button" className={`sf-chip${ALERTS.has(reason) ? ' alarm' : ''}`} disabled={busy} onClick={() => onPick(reason)}>
      {ALERTS.has(reason) ? <AlertTriangle size={22} aria-hidden="true" /> : <Pause size={22} aria-hidden="true" />}<span>{reason}<small>{HINTS[reason] ?? ''}</small></span>
    </button>)}</div>
  </FloorDialog>
}

/** Finished pieces so far: a big counter, never more than the operation before has passed on. */
export function RecordDialog({ job, code, busy, error, onClose, onSave }: { job: PlannedJob; code: string; busy: boolean; error: string; onClose: () => void; onSave: (pieces: number) => void }) {
  const limit = pieceLimit(job)
  const [pieces, setPieces] = useState(Math.min(limit, job.completedPieces + 1))
  const save = useRef<HTMLButtonElement>(null)
  const more = pieces - job.completedPieces
  return <FloorDialog title="Record finished pieces" initialFocus={save} busy={busy} error={error} onClose={onClose}
    sub={<>{job.partNo} · OP {job.index + 1} on {code}. {job.completedPieces} already recorded. Use Finish batch when every piece is done.</>}
    footer={<><button type="button" className="sf-btn sm" onClick={onClose} disabled={busy}>Cancel</button>
      <button ref={save} type="button" className="sf-btn pri sm" disabled={busy || more <= 0} onClick={() => onSave(pieces)}><Check size={20} aria-hidden="true" />{busy ? 'Saving…' : 'Save pieces'}</button></>}>
    <div className="sf-stepper">
      <button type="button" aria-label="One fewer" disabled={pieces <= job.completedPieces + 1} onClick={() => setPieces(pieces - 1)}>−</button>
      <output className="num" aria-live="polite">{pieces}<small>of {job.pieces} pcs done</small></output>
      <button type="button" aria-label="One more" disabled={pieces >= limit} onClick={() => setPieces(pieces + 1)}>+</button>
    </div>
    <p className="sf-review">{limit <= job.completedPieces ? <>No more pieces can be recorded yet: OP {job.index} has passed on {job.completedPieces} so far.</>
      : <>Review: <b>{more}</b> more {more === 1 ? 'piece' : 'pieces'} finished. {limit < job.pieces - 1 ? `OP ${job.index} has passed on ${limit} so far.` : 'They move on to the next operation.'}</>}</p>
  </FloorDialog>
}

export function FinishDialog({ job, code, after, busy, error, onClose, onConfirm }: { job: PlannedJob; code: string; after: string; busy: boolean; error: string; onClose: () => void; onConfirm: () => void }) {
  const last = job.index === job.steps - 1, confirm = useRef<HTMLButtonElement>(null)
  return <FloorDialog title={`Finish ${job.partNo} OP ${job.index + 1}?`} initialFocus={confirm} busy={busy} error={error} onClose={onClose}
    sub={<>All <b>{job.pieces} pcs</b> are done on {code}. {last ? <>This is the last operation: the batch goes to <b>Quality</b> for inspection.</> : <>It moves on to <b>{after}</b>.</>}</>}
    footer={<><button type="button" className="sf-btn sm" onClick={onClose} disabled={busy}>Not yet</button>
      <button ref={confirm} type="button" className="sf-btn go sm" disabled={busy} onClick={onConfirm}><Check size={20} aria-hidden="true" />{busy ? 'Saving…' : last ? 'Finish · send to Quality' : 'Finish batch'}</button></>} />
}

/** Before a job starts: the quick job before it is still open. Was it done, and by whom? */
export function BackflushDialog({ job, quick, person, code, people, busy, error, machineOf, onClose, onDone }: {
  job: PlannedJob; quick: PlannedJob; person: FloorPerson; code: string; people: FloorPerson[]; busy: boolean; error: string
  machineOf: (id: string) => string; onClose: () => void; onDone: (who: string) => void
}) {
  const [answer, setAnswer] = useState<'yes' | 'no'>()
  const [who, setWho] = useState<string>()
  const name = people.find((item) => item.id === who)?.name
  const kind = quickWork(quick.type)
  return <FloorDialog title={`Before ${person.name} starts: was the ${kind} done?`} busy={busy} error={error} onClose={onClose}
    sub={<><b>{quick.type} · OP {quick.index + 1}</b> of {job.partNo} ({job.partName}) is still open in the quick jobs. OP {job.index + 1} on {code} can start once it is done.</>}
    footer={<><button type="button" className="sf-btn sm" onClick={onClose} disabled={busy}>Cancel</button>
      {answer === 'no' ? <button type="button" className="sf-btn sm" onClick={onClose}>Leave it for now</button>
        : <button type="button" className="sf-btn go sm" disabled={answer !== 'yes' || !who || busy} onClick={() => who && onDone(who)}><Play size={20} aria-hidden="true" />{busy ? 'Saving…' : name ? `Mark done by ${name} · start` : 'Choose an answer'}</button>}</>}>
    <div className="sf-split">
      <button type="button" className="sf-choice" aria-pressed={answer === 'yes'} onClick={() => setAnswer('yes')}><b>Yes, it is done</b><span>Mark it done, then start on {code}</span></button>
      <button type="button" className="sf-choice" aria-pressed={answer === 'no'} onClick={() => setAnswer('no')}><b>Not yet</b><span>It stays in the quick jobs for whoever is free</span></button>
    </div>
    {answer === 'yes' && <><p className="sub" style={{ margin: '22px 0 12px' }}>Who did the {kind}?</p><Faces people={people} selected={who} onPick={setWho} machineOf={machineOf} /></>}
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
    <p className="sub" style={{ margin: '22px 0 12px' }}>Who is calling?</p>
    <Faces people={people} selected={who} onPick={setWho} machineOf={machineOf} />
  </FloorDialog>
}

export function SignOutDialog({ busy, onClose, onConfirm }: { busy: boolean; onClose: () => void; onConfirm: () => void }) {
  return <FloorDialog title="Sign this screen out?" sub="Machinists cannot use the screen until PPC signs it in again." busy={busy} onClose={onClose}
    footer={<><button type="button" className="sf-btn sm" onClick={onClose} disabled={busy}>Keep signed in</button><button type="button" className="sf-btn sm" disabled={busy} onClick={onConfirm}><LogOut size={20} aria-hidden="true" />Sign out</button></>} />
}
