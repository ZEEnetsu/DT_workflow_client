import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { AlertTriangle, ArrowRight, Check, ChevronLeft, Clock3, FileText, Hand, Megaphone, Moon, MoreHorizontal, Pause, Play, Plus, Sun } from 'lucide-react'
import { ChevronMark } from '../../shared/components/Brand'
import { PdfViewer } from '../../shared/components/PdfViewer'
import { useAuth } from '../../state/auth'
import { deviceMode, useDevice } from '../device/DeviceContext'
import { useDeviceHeartbeat } from '../device/device-session'
import type { PlannedJob } from '../ppc/machine-plan-api'
import { hm, hms } from '../ppc/machine-sheet'
import { useWorkClock } from '../ppc/OpStrip'
import { callPpc, floorAction, getFloor, quickAction, undoAction, type FloorPerson, type FloorResult, type FloorView } from './floor-api'
import { Avatar, BackflushDialog, CallDialog, FinishDialog, HoldDialog, RecordDialog, SignOutDialog, WhoDialog } from './FloorDialogs'
import { machineOf, minutesToShiftEnd, plannedOf, quickArrived, quickBefore, quickBoard, quickWork, splitPeople, startableOf, waitReason, type Urgency } from './floor-model'

const POLL_MS = 10_000, IDLE_SECONDS = 20, UNDO_SECONDS = 10
const THEME_KEY = 'denso-tech-color-mode'
type Screen = { kind: 'home' } | { kind: 'person'; id: string } | { kind: 'quick' }
type Dialog =
  | { kind: 'hold' | 'record' | 'finish'; job: PlannedJob; person: FloorPerson }
  | { kind: 'backflush'; job: PlannedJob; quick: PlannedJob; person: FloorPerson }
  | { kind: 'take' | 'done'; job: PlannedJob }
  | { kind: 'call' } | { kind: 'signout' }
interface Toast { id: number; text: ReactNode; eventId?: string; warn?: boolean; seconds: number }
const errorText = (failure: unknown) => failure instanceof Error ? failure.message : 'The screen could not reach the server.'
const minutesSince = (iso?: string) => iso ? Math.max(0, (Date.now() - Date.parse(iso)) / 60_000) : 0
const forTime = (iso?: string) => { const minutes = Math.floor(minutesSince(iso)); return minutes < 60 ? `${minutes} min` : `${hm(minutes)} hr` }
const ago = (iso: string) => { const minutes = Math.floor(minutesSince(iso)); return minutes < 1 ? 'just now' : minutes < 60 ? `${minutes} min ago` : `${hm(minutes)} hr ago` }

/** The live clock of work on a machine: time left (or over), and how far along it is. */
function useJobClock(job: PlannedJob, asOf?: string) {
  const clock = useWorkClock(job, asOf)
  const over = clock.over > 0
  return { over, text: over ? `+${hms(clock.over)}` : hms(clock.left), progress: job.estimateMinutes ? Math.min(1, 1 - clock.share) : 0 }
}

function Tile({ person, view, index, codeOf, onOpen }: { person: FloorPerson; view: FloorView; index: number; codeOf: (id?: string) => string; onOpen: () => void }) {
  const { current, queue } = plannedOf(view, person.id), next = startableOf(view, person.id)
  const machine = machineOf(view, person.id)
  const tone = current ? current.status === 'Running' ? current.overrun ? 's-over' : 's-run' : 's-hold' : next ? 's-ready' : queue.length ? 's-wait' : 's-none'
  return <button type="button" className={`sf-tile ${tone}`} style={{ '--i': index } as CSSProperties}
    aria-label={`${person.name}${machine ? `, ${codeOf(machine)}` : ''}`} onClick={onOpen}>
    <div className="sf-t-top"><Avatar person={person} /><div><div className="sf-t-name">{person.name}</div><div className="sf-t-mc">{machine ? codeOf(machine) : 'No machine yet'}</div></div></div>
    {current?.status === 'Running' ? <RunningTile job={current} asOf={view.asOf} />
      : current ? <>
        <span className="sf-state hold"><Pause size={14} aria-hidden="true" />On hold</span>
        <div className="sf-t-job">{current.partNo} · OP {current.index + 1}<span>{current.holdReason ?? 'Paused'}</span></div>
        <div className="sf-t-big num">{forTime(current.heldAt)}<small>on hold</small></div>
        <div className="sf-t-foot"><span>{current.completedPieces} of {current.pieces} pcs</span></div>
      </>
      : next ? <>
        <span className="sf-state ready">Ready to start</span>
        <div className="sf-t-job">{next.partNo} · OP {next.index + 1}<span>{next.partName} · {next.pieces} pcs · {hm(next.estimateMinutes)} hr</span></div>
        <span className="sf-t-cta">Tap to start <ArrowRight size={20} aria-hidden="true" /></span>
      </>
      : queue.length ? <>
        <span className="sf-state wait">Waiting for work</span>
        <div className="sf-t-job">Next: {queue[0].partNo}<span>{waitReason(view, queue[0], codeOf)}</span></div>
      </>
      : <><span className="sf-state none">No work</span><div className="sf-t-job">Nothing assigned<span>PPC has not planned work for {person.name} yet</span></div></>}
  </button>
}
function RunningTile({ job, asOf }: { job: PlannedJob; asOf?: string }) {
  const clock = useJobClock(job, asOf)
  return <>
    <span className={`sf-state ${clock.over ? 'over' : 'run'}`}><i className="sf-dot" />{clock.over ? 'Over time' : 'Running'}</span>
    <div className="sf-t-job">{job.partNo} · OP {job.index + 1}<span>{job.partName} · {job.pieces} pcs</span></div>
    <div className="sf-t-big num">{clock.text}<small>{clock.over ? 'over' : 'left'}</small></div>
    <div className={`sf-prog${clock.over ? ' over' : ''}`}><i style={{ transform: `scaleX(${clock.progress.toFixed(3)})` }} /></div>
    <div className="sf-t-foot"><span>{job.completedPieces} of {job.pieces} pcs</span><span>{hm(job.estimateMinutes)} hr job</span></div>
  </>
}

function NowCard({ person, view, codeOf, busy, onStart, onDialog, onResume, onDrawing }: {
  person: FloorPerson; view: FloorView; codeOf: (id?: string) => string; busy: boolean
  onStart: (job: PlannedJob) => void; onDialog: (kind: 'hold' | 'record' | 'finish', job: PlannedJob) => void; onResume: (job: PlannedJob) => void; onDrawing: (job: PlannedJob) => void
}) {
  const { current, queue } = plannedOf(view, person.id), next = startableOf(view, person.id)
  if (!current) return <section className="sf-now s-idle" aria-label="Now">
    <div className="sf-eyebrow">{machineOf(view, person.id) ? `${codeOf(machineOf(view, person.id))} is free` : 'No machine yet'}</div>
    {next ? <>
      <div className="sf-now-top"><div><h2>{next.partNo}</h2><div className="sf-meta">{next.partName} · OP {next.index + 1} of {next.steps} · {next.pieces} pcs{next.material ? ` · ${next.material}` : ''}</div></div><Drawing job={next} onDrawing={onDrawing} /></div>
      <div className="sf-facts"><span><b className="num">{hm(next.estimateMinutes)} hr</b>planned time</span><span><b className="num">{next.completedPieces} / {next.pieces}</b>pcs done</span><span><b>{next.modelName}</b>machine</span></div>
      <button type="button" className="sf-btn go" style={{ minHeight: 84, fontSize: 24 }} disabled={busy} onClick={() => onStart(next)}><Play size={24} aria-hidden="true" />Start {next.partNo}</button>
    </> : <><h2>No job can start yet</h2><div className="sf-meta">{queue[0] ? `Next: ${queue[0].partNo} · ${waitReason(view, queue[0], codeOf)}.` : 'PPC has not planned more work for this machine.'}</div></>}
  </section>
  return <RunningCard job={current} view={view} codeOf={codeOf} busy={busy} onDialog={onDialog} onResume={onResume} onDrawing={onDrawing} />
}
function RunningCard({ job, view, codeOf, busy, onDialog, onResume, onDrawing }: {
  job: PlannedJob; view: FloorView; codeOf: (id?: string) => string; busy: boolean
  onDialog: (kind: 'hold' | 'record' | 'finish', job: PlannedJob) => void; onResume: (job: PlannedJob) => void; onDrawing: (job: PlannedJob) => void
}) {
  const clock = useJobClock(job, view.asOf), running = job.status === 'Running'
  const next = view.jobs.find((item) => item.partId === job.partId && item.index === job.index + 1)
  return <section className={`sf-now ${!running ? 's-hold' : clock.over ? 's-over' : 's-run'}`} aria-label="Now">
    <div className="sf-now-top"><div>
      <span className={`sf-state ${!running ? 'hold' : clock.over ? 'over' : 'run'}`}>{running ? <><i className="sf-dot" />{clock.over ? 'Over time' : `Running on ${codeOf(job.machineId)}`}</> : `On hold · ${job.holdReason ?? 'paused'}${clock.over ? ' · over time' : ''}`}</span>
      <h2>{job.partNo}</h2><div className="sf-meta">{job.partName} · OP {job.index + 1} of {job.steps}{job.material ? ` · ${job.material}` : ''} · {job.modelName}</div>
    </div><Drawing job={job} onDrawing={onDrawing} /></div>
    <div className="sf-big-time num"><b role="timer">{clock.text}</b><span>{clock.over ? 'over the planned' : 'left of'} {hm(job.estimateMinutes)} hr{!running && job.heldAt ? ` · on hold ${forTime(job.heldAt)}` : ''}</span></div>
    <div className={`sf-prog${!running ? ' hold' : clock.over ? ' over' : ''}`}><i style={{ transform: `scaleX(${clock.progress.toFixed(3)})` }} /></div>
    <div className="sf-facts"><span><b className="num">{job.completedPieces} / {job.pieces}</b>pcs done</span><span><b>{next ? next.quick ? next.type : `OP ${next.index + 1}${next.machineId ? ` · ${codeOf(next.machineId)}` : ''}` : 'Quality'}</b>goes next</span></div>
    <div className="sf-acts">
      <button type="button" className="sf-btn" disabled={busy} onClick={() => onDialog('record', job)}><Plus size={22} aria-hidden="true" />Record pieces</button>
      {running ? <button type="button" className="sf-btn hold" disabled={busy} onClick={() => onDialog('hold', job)}><Pause size={22} aria-hidden="true" />Hold</button>
        : <button type="button" className="sf-btn pri" disabled={busy} onClick={() => onResume(job)}><Play size={22} aria-hidden="true" />Resume</button>}
      <button type="button" className="sf-btn go" disabled={busy} onClick={() => onDialog('finish', job)}><Check size={22} aria-hidden="true" />Finish batch</button>
    </div>
  </section>
}
function Drawing({ job, onDrawing }: { job: PlannedJob; onDrawing: (job: PlannedJob) => void }) {
  return <button type="button" className="sf-thumb" disabled={!job.drawingId} onClick={() => onDrawing(job)} aria-label={`View drawing of ${job.partNo}`}><FileText size={36} aria-hidden="true" />{job.drawingId ? 'View drawing' : 'No drawing'}</button>
}

function QueueList({ person, view, codeOf, busy, onStart, onDrawing }: { person: FloorPerson; view: FloorView; codeOf: (id?: string) => string; busy: boolean; onStart: (job: PlannedJob) => void; onDrawing: (job: PlannedJob) => void }) {
  const { current, queue } = plannedOf(view, person.id), next = startableOf(view, person.id)
  const machine = machineOf(view, person.id)
  return <section className="sf-queue" aria-label="Up next">
    <h3>Up next{machine ? ` on ${codeOf(machine)}` : ''}</h3><p>In PPC's order. Only the first ready job can start{current ? ', once this one is finished' : ''}.</p>
    {queue.length ? queue.map((job, index) => <div key={job.key} className={`sf-qi${index === 0 ? ' first' : ''}`}>
      <span className="pos num">{index + 1}</span>
      <div><b>{job.partNo} · OP {job.index + 1}</b><span>{job.partName} · {job.pieces} pcs · {hm(job.estimateMinutes)} hr</span>
        <span className={`why${job.blocker || quickBefore(view, job) || job.arriveMinutes ? ' warn' : ''}`}>{job === next ? quickBefore(view, job) ? `${quickBefore(view, job)!.type} not marked done yet: you will be asked` : 'Ready' : waitReason(view, job, codeOf)}</span></div>
      <div className="sf-qi-acts">
        <button type="button" className="sf-icon-btn" disabled={!job.drawingId} onClick={() => onDrawing(job)} aria-label={`Drawing of ${job.partNo}`}><FileText size={22} aria-hidden="true" /></button>
        {job === next && <button type="button" className="sf-btn go sm" disabled={busy} onClick={() => onStart(job)}><Play size={20} aria-hidden="true" />Start</button>}
      </div>
    </div>) : <div className="sf-qi"><span /><div><b>Nothing else planned</b><span>PPC adds work from the machine plan.</span></div></div>}
  </section>
}

function QuickCard({ job, urgency, index, codeOf, busy, onTake, onLeave, onDone, onDrawing }: {
  job: PlannedJob; urgency?: Urgency; index: number; codeOf: (id?: string) => string; busy: boolean
  onTake: () => void; onLeave: () => void; onDone: () => void; onDrawing: () => void
}) {
  return <article className={`sf-qcard${urgency ? ` u-${urgency.level}` : ''}${job.claimedBy ? ' claimed' : ''}`} style={{ '--i': index } as CSSProperties} aria-label={`${job.type} · ${job.partNo}`}>
    {urgency && <span className={`sf-flag u-${urgency.level}`}>{urgency.level === 'wait' ? <AlertTriangle size={15} aria-hidden="true" /> : <Clock3 size={15} aria-hidden="true" />}{urgency.text}</span>}
    <div className="pn"><b className="num">{job.partNo}</b><span>OP {job.index + 1}</span></div>
    <div className="nm">{job.partName} · {job.pieces} pcs · about {hm(job.remainingMinutes)} hr{job.machineId ? ` · ${codeOf(job.machineId)}` : ''}</div>
    {job.claimedBy && <div className="on"><Avatar person={{ id: job.claimedBy, name: job.claimedByName ?? '?' }} size="sm" /><span>{job.claimedByName} is on it · {forTime(job.claimedAt)}</span></div>}
    <div className="row">
      <button type="button" className="sf-icon-btn" disabled={!job.drawingId} onClick={onDrawing} aria-label={`Drawing of ${job.partNo}`}><FileText size={20} aria-hidden="true" /></button>
      {job.claimedBy ? <button type="button" className="sf-btn xs" disabled={busy} onClick={onLeave}>Leave it</button>
        : <button type="button" className="sf-btn xs" disabled={busy} onClick={onTake}><Hand size={18} aria-hidden="true" />Take it</button>}
      <button type="button" className="sf-btn go xs" disabled={busy} onClick={onDone}><Check size={18} aria-hidden="true" />Done</button>
    </div>
  </article>
}

/**
 * The shop-floor screen: one account on one big screen. Machinists tap their name to start, hold and finish their own
 * planned work; anyone free takes quick jobs and marks them done with who did it. It returns to the names after 20
 * seconds without a touch, and every action can be undone for a few seconds.
 */
export function ShopFloorApp() {
  const { logout } = useAuth()
  const { check } = useDevice()
  useDeviceHeartbeat(deviceMode(check), true)
  const [view, setView] = useState<FloorView | null>(null)
  const [offline, setOffline] = useState(false), [loadError, setLoadError] = useState('')
  const [screen, setScreen] = useState<Screen>({ kind: 'home' })
  const [dialog, setDialog] = useState<Dialog | null>(null), [dialogError, setDialogError] = useState('')
  const [busy, setBusy] = useState(false)
  const [drawing, setDrawing] = useState<PlannedJob | null>(null)
  const [toasts, setToasts] = useState<Toast[]>([])
  const [menu, setMenu] = useState(false), [dismissed, setDismissed] = useState('')
  const [now, setNow] = useState(() => Date.now())
  const [theme, setTheme] = useState<'light' | 'dark'>(() => { try { return localStorage.getItem(THEME_KEY) === 'dark' ? 'dark' : 'light' } catch { return 'light' } })
  const lastTouch = useRef(Date.now())

  useEffect(() => { document.documentElement.dataset.theme = theme; try { localStorage.setItem(THEME_KEY, theme) } catch { /* kept for this visit only */ } }, [theme])
  const refresh = useCallback(async () => {
    try { setView(await getFloor()); setOffline(false); setLoadError('') }
    catch (failure) { setOffline(true); setLoadError(errorText(failure)) }
  }, [])
  useEffect(() => { void refresh(); const timer = window.setInterval(() => void refresh(), POLL_MS); return () => window.clearInterval(timer) }, [refresh])
  useEffect(() => {
    const touch = () => { lastTouch.current = Date.now() }
    for (const type of ['pointerdown', 'keydown', 'wheel'] as const) document.addEventListener(type, touch, { passive: true })
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => { for (const type of ['pointerdown', 'keydown', 'wheel'] as const) document.removeEventListener(type, touch); window.clearInterval(timer) }
  }, [])
  // Back to the names after a short while without a touch, so the next person finds the home screen.
  const idleLeft = dialog || drawing || menu ? IDLE_SECONDS : Math.max(0, IDLE_SECONDS - Math.floor((now - lastTouch.current) / 1000))
  useEffect(() => { if (dialog || drawing || menu) lastTouch.current = Date.now() }, [now, dialog, drawing, menu])
  useEffect(() => { if (screen.kind !== 'home' && idleLeft <= 0) { setScreen({ kind: 'home' }); setMenu(false) } }, [idleLeft, screen.kind])

  const codes = useMemo(() => new Map(view?.machines.map((machine) => [machine.id, machine.code]) ?? []), [view])
  const codeOf = useCallback((id?: string) => id ? codes.get(id) ?? 'Machine' : 'No machine', [codes])
  const people = view?.people ?? []
  const personMachine = useCallback((id: string) => { const person = people.find((item) => item.id === id); const machine = view && person?.planned ? machineOf(view, id) : undefined; return machine ? codeOf(machine) : 'Quick jobs' }, [people, view, codeOf])

  const toast = useCallback((text: ReactNode, options: { eventId?: string; warn?: boolean; seconds?: number } = {}) => {
    const id = Date.now() + Math.random(), seconds = options.seconds ?? (options.eventId ? UNDO_SECONDS : 5)
    // Only the latest action can be undone: older toasts lose their Undo button.
    setToasts((current) => [...current.slice(-2).map((item) => options.eventId ? { ...item, eventId: undefined } : item), { id, text, eventId: options.eventId, warn: options.warn, seconds }])
    window.setTimeout(() => setToasts((current) => current.filter((item) => item.id !== id)), seconds * 1000)
  }, [])
  const undo = async (item: Toast) => {
    setToasts((current) => current.filter((entry) => entry.id !== item.id))
    try { setView((await undoAction(item.eventId!)).view); toast('Undone', { seconds: 3 }) }
    catch (failure) { toast(errorText(failure), { warn: true }); void refresh() }
  }
  /** One write to the server: the screen redraws from its answer, and offers Undo when the server allows it. */
  const run = async (work: () => Promise<FloorResult>, message: ReactNode) => {
    setBusy(true); setDialogError('')
    try {
      const result = await work()
      setView(result.view); setDialog(null)
      toast(message, result.undoable && result.eventId ? { eventId: result.eventId } : {})
    } catch (failure) {
      if (dialog) setDialogError(errorText(failure)); else toast(errorText(failure), { warn: true })
      void refresh()
    } finally { setBusy(false) }
  }

  const person = screen.kind === 'person' ? people.find((item) => item.id === screen.id) : undefined
  const start = (job: PlannedJob, who: FloorPerson) => {
    const quick = view && quickBefore(view, job)
    if (quick) { setDialogError(''); setDialog({ kind: 'backflush', job, quick, person: who }); return }
    void run(() => floorAction({ key: job.key, machinistId: who.id, action: 'Start', expectedStatus: job.status }), <><Play aria-hidden="true" /><b>{job.partNo}</b> started on {codeOf(job.machineId)}</>)
  }
  const openDialog = (next: Dialog) => { setDialogError(''); setDialog(next) }

  if (!view) return <main className="sf grid place-items-center" role="status">
    <div className="sf-card" style={{ maxWidth: 520, textAlign: 'center' }}><h2 style={{ margin: 0 }}>{loadError ? 'The screen cannot reach the server' : 'Loading the shop floor…'}</h2>{loadError && <p className="sf-meta">{loadError} It tries again every 10 seconds.</p>}</div>
  </main>

  const clock = new Date(now)
  const toEnd = minutesToShiftEnd(view.calendar, clock)
  const shiftEnded = view.jobs.filter((job) => job.holdReason === 'Shift end' && job.status === 'Paused').length
  const banner = toEnd !== undefined && toEnd <= 10 ? 'warn' : shiftEnded && dismissed !== `ended:${shiftEnded}` ? 'ended' : undefined
  const { planned, helpers } = splitPeople(people)
  const board = quickBoard(view, codeOf)
  const urgent = board.flatMap((column) => column.jobs.filter((item) => item.urgency?.level === 'wait').map((item) => ({ ...item, type: column.type })))
  const backButton = <button type="button" className="sf-back" onClick={() => setScreen({ kind: 'home' })}><ChevronLeft size={24} aria-hidden="true" /><span>Back<small>Closes in {idleLeft}s</small></span></button>

  return <div className="sf">
    <header className="sf-bar">
      <div className="sf-brand"><ChevronMark /><div><b>JOB FLOOR</b><small>DENSO TECH · SHOP SCREEN</small></div></div>
      <div className="sf-clock"><b className="num">{clock.toLocaleTimeString('en-GB', { timeZone: 'Asia/Kolkata', hour12: false })}</b><span>{clock.toLocaleDateString('en-GB', { timeZone: 'Asia/Kolkata', weekday: 'long', day: 'numeric', month: 'long' })}</span></div>
      <div className="sf-bar-r">
        <span className="sf-shift num">Shift {view.calendar.start}–{view.calendar.end}{toEnd !== undefined ? ` · auto-hold in ${hm(toEnd)}` : ' · outside shift'}</span>
        <span className={`sf-online${offline ? ' off' : ''}`}><i />{offline ? 'Offline' : 'Online'}</span>
        <button type="button" className="sf-call" onClick={() => openDialog({ kind: 'call' })}><Megaphone size={20} aria-hidden="true" />Call PPC</button>
        <button type="button" className="sf-menu-btn" aria-label="Screen settings" aria-expanded={menu} onClick={() => setMenu(!menu)}><MoreHorizontal size={22} /></button>
      </div>
      {menu && <div className="sf-menu" role="menu">
        <button type="button" role="menuitem" onClick={() => { setTheme(theme === 'dark' ? 'light' : 'dark'); setMenu(false) }}>{theme === 'dark' ? <Sun size={18} aria-hidden="true" /> : <Moon size={18} aria-hidden="true" />}{theme === 'dark' ? 'Light mode' : 'Dark mode'}</button>
        <button type="button" role="menuitem" onClick={() => { setMenu(false); openDialog({ kind: 'signout' }) }}>Sign this screen out…</button>
      </div>}
    </header>
    {offline && <div className="sf-banner error" role="alert"><AlertTriangle size={22} aria-hidden="true" />The screen lost the server. Actions are paused until it is back; it tries again every 10 seconds.</div>}
    {banner === 'warn' && <div className="sf-banner warn"><Clock3 size={22} aria-hidden="true" />The shift ends at {view.calendar.end}. Running jobs go on hold by themselves then; record your pieces now.</div>}
    {banner === 'ended' && <div className="sf-banner ended"><Pause size={22} aria-hidden="true" />{shiftEnded} {shiftEnded === 1 ? 'job was' : 'jobs were'} put on hold at the end of the shift. Tap Resume when work starts again.<button type="button" className="sf-btn xs" style={{ marginLeft: 'auto' }} onClick={() => setDismissed(`ended:${shiftEnded}`)}>OK</button></div>}

    {screen.kind === 'home' && <div className="sf-home">
      <section aria-label="Machinists">
        <div className="sf-sec-h"><h2>Tap your name</h2><p>Planned machines · one machinist each</p></div>
        <div className="sf-tiles">{planned.map((item, index) => <Tile key={item.id} person={item} view={view} index={index} codeOf={codeOf} onOpen={() => setScreen({ kind: 'person', id: item.id })} />)}</div>
        {helpers.length > 0 && <div className="sf-helpers">{helpers.map((item) => <Avatar key={item.id} person={item} size="sm" />)}<span><b>{helpers.map((item) => item.name).join(', ')}</b> and anyone free take the quick jobs.</span></div>}
      </section>
      <aside className="sf-side">
        <section className="sf-card" aria-label="Quick jobs">
          <div className="sf-card-h"><h2>Quick jobs</h2><span>anyone free · no fixed person</span></div>
          {board.map((column) => <div key={column.type} className="sf-qrow"><span className="sf-qicon"><Hand size={20} aria-hidden="true" /></span><b>{column.type}</b><em className="num"><b>{column.jobs.length}</b>{hm(column.minutes)} hr</em></div>)}
          {urgent.map((item) => <div key={item.job.key} className="sf-alert"><AlertTriangle size={22} aria-hidden="true" /><span><b>{item.type} · {item.job.partNo}</b><br />{item.urgency!.text}</span></div>)}
          <button type="button" className="sf-btn pri" style={{ width: '100%', marginTop: 16 }} onClick={() => setScreen({ kind: 'quick' })}>Open quick jobs · {board.reduce((sum, column) => sum + column.jobs.length, 0)} <ArrowRight size={20} aria-hidden="true" /></button>
        </section>
        <section className="sf-card" aria-label="Latest on the floor">
          <div className="sf-card-h"><h2>Latest on the floor</h2></div>
          <ul className="sf-feed">{view.feed.slice(0, 6).map((entry) => <li key={`${entry.at}${entry.what}`}><span><b>{entry.who.replace(/ · shop floor$/, '')}</b> {entry.what}</span><time>{ago(entry.at)}</time></li>)}{!view.feed.length && <li>Nothing yet today.</li>}</ul>
        </section>
      </aside>
    </div>}

    {screen.kind === 'person' && person && <div className="sf-view">
      <div className="sf-vhead">{backButton}<div className="sf-who"><Avatar person={person} size="lg" /><div><h1>{person.name}</h1><p>{person.code}{machineOf(view, person.id) ? ` · ${codeOf(machineOf(view, person.id))}` : ''}</p></div></div></div>
      <div className="sf-pgrid">
        <NowCard person={person} view={view} codeOf={codeOf} busy={busy || offline} onStart={(job) => start(job, person)} onDrawing={setDrawing}
          onDialog={(kind, job) => openDialog({ kind, job, person })}
          onResume={(job) => void run(() => floorAction({ key: job.key, machinistId: person.id, action: 'Resume', expectedStatus: job.status }), <><Play aria-hidden="true" /><b>{job.partNo}</b> running again on {codeOf(job.machineId)}</>)} />
        <QueueList person={person} view={view} codeOf={codeOf} busy={busy || offline} onStart={(job) => start(job, person)} onDrawing={setDrawing} />
      </div>
    </div>}

    {screen.kind === 'quick' && <div className="sf-view">
      <div className="sf-vhead">{backButton}<div className="sf-who"><div><h1>Quick jobs</h1><p>Whoever is free · most urgent first · tap Take it so nobody doubles up</p></div></div></div>
      <div className="sf-board">{board.map((column) => <section key={column.type} className="sf-col" aria-label={column.type}>
        <div className="sf-col-h"><span className="sf-qicon"><Hand size={20} aria-hidden="true" /></span><b>{column.type}</b><span className="cnt num">{column.jobs.length} · {hm(column.minutes)} hr</span></div>
        {column.jobs.length ? column.jobs.map(({ job, urgency }, index) => <QuickCard key={job.key} job={job} urgency={urgency} index={index} codeOf={codeOf} busy={busy || offline}
          onTake={() => openDialog({ kind: 'take', job })} onDone={() => openDialog({ kind: 'done', job })} onDrawing={() => setDrawing(job)}
          onLeave={() => void run(() => quickAction({ key: job.key, machinistId: job.claimedBy!, action: 'Leave' }), <>{job.partNo} is free for anyone again</>)} />)
          : <div className="sf-qempty">Nothing waiting</div>}
      </section>)}</div>
    </div>}

    {dialog?.kind === 'hold' && <HoldDialog job={dialog.job} code={codeOf(dialog.job.machineId)} reasons={view.holdReasons} busy={busy} error={dialogError} onClose={() => setDialog(null)}
      onPick={(reason) => void run(() => floorAction({ key: dialog.job.key, machinistId: dialog.person.id, action: 'Pause', expectedStatus: dialog.job.status, holdReason: reason }), <>{codeOf(dialog.job.machineId)} on hold · <b>{reason}</b>{reason === 'Machine fault' || reason === 'Drawing question' ? ' · PPC alerted' : ''}</>)} />}
    {dialog?.kind === 'record' && <RecordDialog job={dialog.job} code={codeOf(dialog.job.machineId)} busy={busy} error={dialogError} onClose={() => setDialog(null)}
      onSave={(pieces) => void run(() => floorAction({ key: dialog.job.key, machinistId: dialog.person.id, action: 'Record', expectedStatus: dialog.job.status, completedPieces: pieces }), <><b>{pieces} of {dialog.job.pieces}</b> pcs recorded · {dialog.job.partNo}</>)} />}
    {dialog?.kind === 'finish' && (() => { const next = view.jobs.find((item) => item.partId === dialog.job.partId && item.index === dialog.job.index + 1)
      return <FinishDialog job={dialog.job} code={codeOf(dialog.job.machineId)} after={next ? next.quick ? `${next.type} in the quick jobs` : `OP ${next.index + 1}${next.machineId ? ` on ${codeOf(next.machineId)}` : ''}` : 'Quality'} busy={busy} error={dialogError} onClose={() => setDialog(null)}
        onConfirm={() => void run(() => floorAction({ key: dialog.job.key, machinistId: dialog.person.id, action: 'Finish', expectedStatus: dialog.job.status }), <><Check aria-hidden="true" /><b>{dialog.job.partNo}</b> OP {dialog.job.index + 1} finished{dialog.job.index === dialog.job.steps - 1 ? ' · sent to Quality' : ''}</>)} /> })()}
    {dialog?.kind === 'backflush' && <BackflushDialog job={dialog.job} quick={dialog.quick} person={dialog.person} code={codeOf(dialog.job.machineId)} people={people} busy={busy} error={dialogError} machineOf={personMachine} onClose={() => setDialog(null)}
      onDone={(who) => void run(async () => {
        await quickAction({ key: dialog.quick.key, machinistId: who, action: 'Done' })
        return floorAction({ key: dialog.job.key, machinistId: dialog.person.id, action: 'Start', expectedStatus: dialog.job.status })
      }, <><Check aria-hidden="true" />{dialog.quick.type} done by <b>{people.find((item) => item.id === who)?.name}</b> · <b>{dialog.job.partNo}</b> started on {codeOf(dialog.job.machineId)}</>)} />}
    {(dialog?.kind === 'take' || dialog?.kind === 'done') && <WhoDialog people={people} busy={busy} error={dialogError} machineOf={personMachine} onClose={() => setDialog(null)}
      title={dialog.kind === 'take' ? `Who is taking the ${quickWork(dialog.job.type)}?` : `Who did the ${quickWork(dialog.job.type)}?`}
      sub={dialog.kind === 'take' ? <>{dialog.job.partNo} · {dialog.job.partName} · {dialog.job.pieces} pcs. Others will see you are on it.</> : <><b>{dialog.job.partNo}</b> · {dialog.job.partName} · OP {dialog.job.index + 1} · {dialog.job.pieces} pcs. Required: every operation is traced to a person.{!quickArrived(view, dialog.job) ? ' The operation before is not finished yet.' : ''}</>}
      confirm={(name) => dialog.kind === 'take' ? `${name} takes it` : `Done by ${name}`} preselect={dialog.kind === 'done' ? dialog.job.claimedBy : undefined}
      onConfirm={(who) => void run(() => quickAction({ key: dialog.job.key, machinistId: who, action: dialog.kind === 'take' ? 'Take' : 'Done' }),
        dialog.kind === 'take' ? <><b>{people.find((item) => item.id === who)?.name}</b> is on {dialog.job.type} · {dialog.job.partNo}</> : <><Check aria-hidden="true" /><b>{dialog.job.type}</b> done by <b>{people.find((item) => item.id === who)?.name}</b> · {dialog.job.partNo}{dialog.job.index === dialog.job.steps - 1 ? ' · sent to Quality' : ''}</>)} />}
    {dialog?.kind === 'call' && <CallDialog reasons={view.callReasons} people={people} busy={busy} error={dialogError} machineOf={personMachine} onClose={() => setDialog(null)}
      onSend={(reason, who) => { setBusy(true); setDialogError(''); callPpc({ machinistId: who, reason }).then(() => { setDialog(null); toast(<>PPC alerted · <b>{reason}</b> · {people.find((item) => item.id === who)?.name}</>) }).catch((failure) => setDialogError(errorText(failure))).finally(() => setBusy(false)) }} />}
    {dialog?.kind === 'signout' && <SignOutDialog busy={busy} onClose={() => setDialog(null)} onConfirm={() => void logout()} />}
    {drawing?.drawingId && <PdfViewer attachment={{ id: drawing.drawingId, name: `${drawing.partNo} drawing`, type: 'PDF', attachedAt: '' }} onClose={() => setDrawing(null)} />}

    <div className="sf-toasts" role="status" aria-live="polite">{toasts.map((item) => <div key={item.id} className={`sf-toast${item.warn ? ' warn' : ''}`} style={{ '--t': `${item.seconds}s` } as CSSProperties}>
      <span>{item.text}</span>{item.eventId && <button type="button" onClick={() => void undo(item)}>Undo</button>}<i />
    </div>)}</div>
  </div>
}
