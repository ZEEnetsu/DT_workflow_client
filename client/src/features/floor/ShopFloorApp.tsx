import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from 'react'
import { AlertTriangle, CheckCircle2, ChevronDown, FileText, Hand, Megaphone, Moon, MoreHorizontal, Play, Sun, ThumbsUp } from 'lucide-react'
import { ChevronMark } from '../../shared/components/Brand'
import { PdfViewer } from '../../shared/components/PdfViewer'
import { useAuth } from '../../state/auth'
import { deviceMode, useDevice } from '../device/DeviceContext'
import { useDeviceHeartbeat } from '../device/device-session'
import type { PlannedJob } from '../ppc/machine-plan-api'
import { callPpc, getFloor, markDone, takeJob, undoAction, type FloorPerson, type FloorResult, type FloorView } from './floor-api'
import { Avatar, CallDialog, DoneDialog, Qty, SignOutDialog, TakeDialog } from './FloorDialogs'
import { doneBlocker, machineBlocks, machinesOf, nextStep, quickBlocks, type FloorBlock } from './floor-model'
import { Mark } from '../../shared/ui/Status'

const POLL_MS = 10_000, UNDO_SECONDS = 10
/** A dialog left open on the shared screen closes by itself after this long without a touch. */
const IDLE_CLOSE_MS = 60_000
const THEME_KEY = 'denso-tech-color-mode'
type Dialog = { kind: 'done' | 'take'; job: PlannedJob; block: FloorBlock } | { kind: 'call' } | { kind: 'signout' }
interface Toast { id: number; text: ReactNode; eventId?: string; warn?: boolean; seconds: number }
const errorText = (failure: unknown) => failure instanceof Error ? failure.message : 'The screen could not reach the server.'

function Clock() {
  const [now, setNow] = useState(() => new Date())
  useEffect(() => { const timer = window.setInterval(() => setNow(new Date()), 1000); return () => window.clearInterval(timer) }, [])
  return <div className="sf-clock"><b className="num">{now.toLocaleTimeString('en-GB', { timeZone: 'Asia/Kolkata', hour12: false })}</b>
    <span>{now.toLocaleDateString('en-GB', { timeZone: 'Asia/Kolkata', weekday: 'long', day: 'numeric', month: 'long' })}</span></div>
}

/** How many rows of a scrolling list sit below what shows, so the block can say "+3 more". */
function useHiddenBelow(list: RefObject<HTMLUListElement | null>, count: number) {
  const [hidden, setHidden] = useState(0)
  useEffect(() => {
    const element = list.current
    if (!element) return
    const measure = () => {
      const bottom = element.scrollTop + element.clientHeight
      // A row cut off at the bottom counts as hidden: the hint sits over it.
      setHidden([...element.children].filter((row) => { const item = row as HTMLElement; return item.offsetTop + item.offsetHeight > bottom + 1 }).length)
    }
    measure()
    element.addEventListener('scroll', measure, { passive: true })
    const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(measure)
    observer?.observe(element)
    return () => { element.removeEventListener('scroll', measure); observer?.disconnect() }
  }, [list, count])
  return hidden
}

function JobRow({ job, index, off, busy, onDone, onTake, onDrawing }: { job: PlannedJob; index: number; off?: string; busy: boolean; onDone: () => void; onTake: () => void; onDrawing: () => void }) {
  const taking = !!job.quick && (job.status === 'Queued' || job.status === 'Paused' && job.holdReason === 'Shift end')
  const why = off ?? (taking ? job.blocker || job.startMinutes !== 0 || job.arriveMinutes ? job.blocker ?? 'Waiting for machine' : undefined : doneBlocker(job))
  return <li className={`sf-row p-${job.priority.toLowerCase()}`} style={{ '--i': Math.min(index, 8) } as CSSProperties}>
    <div className="sf-row-main">
      <b className="sf-pn num">{job.partNo}</b>
      <span className="sf-pname">{job.partName}</span>
      {(job.priority !== 'Normal' || why || !!job.drawingRev) && <span className="sf-row-tags">
        {job.priority !== 'Normal' && <span className={`sf-pri ${job.priority.toLowerCase()}`}>{job.priority}</span>}
        {!!job.drawingRev && <span className="sf-pri rev">Rev {job.drawingRev}</span>}
        {why && <span className="sf-why">{why}</span>}
      </span>}
    </div>
    <Qty pieces={job.pieces} />
    {job.drawingId ? <button type="button" className="sf-icon-btn" onClick={onDrawing} aria-label={`Drawing of ${job.partNo}`}><FileText size={22} aria-hidden="true" /></button>
      : <span className="sf-icon-gap" aria-hidden="true" />}
    <button type="button" className={`sf-thumb-btn${taking ? ' take' : ''}`} disabled={busy || !!why} onClick={taking ? onTake : onDone} title={why ?? (taking ? 'Take job' : 'Done')}
      aria-label={`${taking ? 'Take job' : 'Mark done'}: ${job.partNo} ${job.partName}`}>{taking ? <><Play size={22} aria-hidden="true" /><span>Take job</span></> : <ThumbsUp size={28} aria-hidden="true" />}</button>
  </li>
}

function Block({ block, busy, onDone, onTake, onDrawing }: { block: FloorBlock; busy: boolean; onDone: (job: PlannedJob) => void; onTake: (job: PlannedJob) => void; onDrawing: (job: PlannedJob) => void }) {
  const list = useRef<HTMLUListElement>(null)
  const hidden = useHiddenBelow(list, block.jobs.length)
  const count = `${block.jobs.length} ${block.jobs.length === 1 ? 'part' : 'parts'}`
  const machinist = block.machine?.machinistId ? { id: block.machine.machinistId, name: block.machine.machinistName ?? 'Machinist' } : undefined
  const label = block.quick ? `${block.title}, quick job, anyone free, ${count}` : `${block.title}, ${block.type}, ${machinist?.name ?? 'no machinist'}, ${count}`
  return <section className={`sf-block${block.quick ? ' quick' : ''}${block.off ? ` off ${block.off === 'Out of service' ? 'oos' : 'nomc'}` : ''}`} aria-label={label}>
    <header className="sf-bh">
      <div className="sf-bh-top">
        {block.quick && <span className="sf-qicon"><Hand size={20} aria-hidden="true" /></span>}
        <h2 className={block.quick ? '' : 'num'}>{block.title}</h2>
        {block.off === 'Out of service' && <span className="sf-tag oos">Out of service</span>}
        <span className="sf-count num">{count}</span>
      </div>
      <div className="sf-bh-sub">
        {block.quick ? <span>Anyone free · take a job to start its timer</span>
          : <><span className="sf-bh-type">{block.type}</span>
            {machinist ? <span className="sf-bh-who"><Avatar person={machinist} size="sm" /><b>{machinist.name}</b></span>
              : <span className="sf-bh-none"><AlertTriangle size={16} aria-hidden="true" />No machinist · PPC sets one in Machine settings</span>}</>}
      </div>
    </header>
    <div className="sf-bbody">
      {block.jobs.length ? <ul ref={list} className="sf-list" tabIndex={0} aria-label={`Parts at ${block.title}`}>
        {block.jobs.map((job, index) => <JobRow key={job.key} job={job} index={index} off={block.off} busy={busy} onDone={() => onDone(job)} onTake={() => onTake(job)} onDrawing={() => onDrawing(job)} />)}
      </ul> : <div className="sf-empty"><CheckCircle2 size={30} aria-hidden="true" /><span>Nothing here now</span></div>}
      {hidden > 0 && <><div className="sf-fade" aria-hidden="true" />
        <button type="button" className="sf-more" onClick={() => list.current?.scrollBy({ top: list.current.clientHeight * 0.8, behavior: 'smooth' })}>
          +{hidden} more<ChevronDown size={18} aria-hidden="true" /></button></>}
    </div>
  </section>
}

/** The shared floor screen: regular work starts automatically; a free worker takes a quick job. */
export function ShopFloorApp() {
  const { logout } = useAuth()
  const { check } = useDevice()
  useDeviceHeartbeat(deviceMode(check), true)
  const [view, setView] = useState<FloorView | null>(null)
  const [offline, setOffline] = useState(false), [loadError, setLoadError] = useState('')
  const [dialog, setDialog] = useState<Dialog | null>(null), [dialogError, setDialogError] = useState('')
  const [busy, setBusy] = useState(false)
  const [drawing, setDrawing] = useState<PlannedJob | null>(null)
  const [toasts, setToasts] = useState<Toast[]>([])
  const [menu, setMenu] = useState(false)
  const [theme, setTheme] = useState<'light' | 'dark'>(() => { try { return localStorage.getItem(THEME_KEY) === 'dark' ? 'dark' : 'light' } catch { return 'light' } })
  const lastTouch = useRef(Date.now()), busyNow = useRef(false)
  busyNow.current = busy

  useEffect(() => { document.documentElement.dataset.theme = theme; try { localStorage.setItem(THEME_KEY, theme) } catch { /* kept for this visit only */ } }, [theme])
  const refresh = useCallback(async () => {
    try { setView(await getFloor()); setOffline(false); setLoadError('') }
    catch (failure) { setOffline(true); setLoadError(errorText(failure)) }
  }, [])
  useEffect(() => { void refresh(); const timer = window.setInterval(() => void refresh(), POLL_MS); return () => window.clearInterval(timer) }, [refresh])
  // A dialog, drawing or menu left open closes by itself, so the next person finds the whole floor.
  useEffect(() => {
    const touch = () => { lastTouch.current = Date.now() }
    for (const type of ['pointerdown', 'keydown', 'wheel'] as const) document.addEventListener(type, touch, { passive: true })
    const timer = window.setInterval(() => {
      if (busyNow.current || Date.now() - lastTouch.current < IDLE_CLOSE_MS) return
      setDialog(null); setDrawing(null); setMenu(false)
    }, 5000)
    return () => { for (const type of ['pointerdown', 'keydown', 'wheel'] as const) document.removeEventListener(type, touch); window.clearInterval(timer) }
  }, [])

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
  const openDialog = (next: Dialog) => { setDialogError(''); setDialog(next) }

  const blocks = useMemo(() => view ? { machines: machineBlocks(view), quick: quickBlocks(view) } : undefined, [view])
  const people = view?.people ?? []
  const availablePeople = view ? people.filter((person) => !view.jobs.some((job) => (job.status === 'Running' || job.status === 'Paused' && job.holdReason !== 'Shift end')
    && (job.machinistId === person.id || job.takenBy === person.id))) : []
  const machineOf = useCallback((id: string) => view ? machinesOf(view, id) : '', [view])

  if (!view || !blocks) return <main className="sf grid place-items-center" role="status">
    <div className="sf-card"><h2>{loadError ? 'The screen cannot reach the server' : 'Loading the shop floor…'}</h2>{loadError && <p>{loadError} It tries again every 10 seconds.</p>}</div>
  </main>

  const block = (item: FloorBlock) => <Block key={item.key} block={item} busy={busy || offline} onDone={(job) => openDialog({ kind: 'done', job, block: item })} onTake={(job) => openDialog({ kind: 'take', job, block: item })} onDrawing={setDrawing} />
  const done = dialog?.kind === 'done' ? dialog : undefined
  const take = dialog?.kind === 'take' ? dialog : undefined
  const doneMachinist: FloorPerson | undefined = done?.block.machine?.machinistId
    ? { id: done.block.machine.machinistId, code: '', name: done.block.machine.machinistName ?? 'Machinist' } : undefined

  return <div className="sf">
    <header className="sf-bar">
      <div className="sf-brand"><ChevronMark /><div><b>JOB FLOOR</b><small>DENSO TECH · SHOP SCREEN</small></div></div>
      <Clock />
      <div className="sf-bar-r">
        <span className={`sf-online${offline ? ' off' : ''}`}><i />{offline ? 'Offline' : 'Online'}</span>
        <button type="button" className="sf-call" onClick={() => openDialog({ kind: 'call' })}><Megaphone size={20} aria-hidden="true" />Call PPC</button>
        <button type="button" className="sf-menu-btn" aria-label="Screen settings" aria-expanded={menu} onClick={() => setMenu(!menu)}><MoreHorizontal size={22} /></button>
      </div>
      {menu && <div className="sf-menu" role="menu">
        <button type="button" role="menuitem" onClick={() => { setTheme(theme === 'dark' ? 'light' : 'dark'); setMenu(false) }}>{theme === 'dark' ? <Sun size={18} aria-hidden="true" /> : <Moon size={18} aria-hidden="true" />}{theme === 'dark' ? 'Light mode' : 'Dark mode'}</button>
        <button type="button" role="menuitem" onClick={() => { setMenu(false); openDialog({ kind: 'signout' }) }}>Sign this screen out…</button>
      </div>}
    </header>
    {offline && <div className="sf-banner error" role="alert"><AlertTriangle size={22} aria-hidden="true" />The screen lost the server. Thumbs-up is paused until it is back; it tries again every 10 seconds.</div>}

    <main className="sf-floor">
      {blocks.machines.length > 0 && <div className="sf-grid">{blocks.machines.map(block)}</div>}
      <div className="sf-grid">{blocks.quick.map(block)}</div>
    </main>

    {done && (() => {
      const next = nextStep(view, done.job), where = done.block.title
      return <DoneDialog job={done.job} where={where} machinist={doneMachinist} people={people} next={next} busy={busy} error={dialogError} onClose={() => setDialog(null)}
        onConfirm={(who) => void run(() => markDone({ key: done.job.key, machinistId: who, expectedStatus: done.job.status }),
          <><b>{done.job.partNo}</b> done {done.block.quick ? `at ${where} by ${people.find((item) => item.id === who)?.name ?? 'them'}` : `on ${where}`}{next.quality ? ' · sent to Quality' : ` · next ${next.text}`}</>)} />
    })()}
    {take && <TakeDialog job={take.job} where={take.block.title} people={availablePeople} machineOf={machineOf} busy={busy} error={dialogError} onClose={() => setDialog(null)}
      onConfirm={(who) => void run(() => takeJob({ key: take.job.key, machinistId: who, expectedStatus: take.job.status }), <><b>{take.job.partNo}</b> started on {take.block.title}</>)} />}
    {dialog?.kind === 'call' && <CallDialog reasons={view.callReasons} people={people} busy={busy} error={dialogError} machineOf={machineOf} onClose={() => setDialog(null)}
      onSend={(reason, who) => { setBusy(true); setDialogError(''); callPpc({ machinistId: who, reason }).then(() => { setDialog(null); toast(<>PPC alerted · <b>{reason}</b> · {people.find((item) => item.id === who)?.name}</>) }).catch((failure) => setDialogError(errorText(failure))).finally(() => setBusy(false)) }} />}
    {dialog?.kind === 'signout' && <SignOutDialog busy={busy} onClose={() => setDialog(null)} onConfirm={() => void logout()} />}
    {drawing?.drawingId && <PdfViewer attachment={{ id: drawing.drawingId, name: `${drawing.partNo} drawing`, type: 'PDF', attachedAt: '' }} onClose={() => setDrawing(null)} />}

    <div className="ui-toasts sf-toasts" role="status" aria-live="polite">{toasts.map((item) => <div key={item.id} className="ui-toast" data-s={item.warn ? 'todo' : 'done'} style={{ '--t': `${item.seconds}s` } as CSSProperties}>
      <Mark signal={item.warn ? 'todo' : 'done'} /><span>{item.text}</span>{item.eventId && <button type="button" onClick={() => void undo(item)}>Undo</button>}<i />
    </div>)}</div>
  </div>
}
