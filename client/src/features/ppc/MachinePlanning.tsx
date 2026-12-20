import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useNavigate, useParams, useSearchParams } from 'react-router'
import { ArrowDownUp, CalendarClock, ChartGantt, ListFilter, Lock, RefreshCcw, Rows3, Search, Settings2 } from 'lucide-react'
import type { ShopMachine } from '../../domain/types'
import { useDemo } from '../../state/store'
import { CalendarDialog, DAYS, MachineSettingsDialog } from './MachineDialogs'
import { EmergencyDialog } from './EmergencyDialog'
import { MachineJobDrawer } from './MachineJobDrawer'
import { getMachinePlan, previewMachineMove, previewSequenceReset, resetSequence, saveMachineMove, type MachinePlanView, type PlannedJob } from './machine-plan-api'
import { MachineRail } from './MachineRail'
import { beforeKeyFor, CHIPS, filterRows, hm, laneOf, movable, NEEDS_MACHINE, QUICK_POOL, railOf, rowOf, sheetRows, SOON_HOURS, type Chip, type SheetRow } from './machine-sheet'
import { SequenceDialog } from './SequenceDialog'
import { SheetView } from './SheetView'
import { clearRows, restoreRows, shake, useSequenceDrag, type SequenceDrop } from './useSequenceDrag'
import { TIMELINE_HOURS, TimelineView, type TimelineHours } from './TimelineView'
import { formatPlanDate } from './work-time'
import { Select } from '../../shared/ui/Select'
import { Mark } from '../../shared/ui/Status'

type ViewMode = 'sheet' | 'timeline'
/** The Timeline replaced the Waterfall: an old preference or link for it opens the Timeline. */
const viewOf = (value: unknown): ViewMode | undefined => value === 'timeline' || value === 'waterfall' ? 'timeline' : value === 'sheet' ? 'sheet' : undefined
interface Prefs { view: ViewMode; chip: Chip; soonHours: number; showDone: boolean; timelineHours: TimelineHours }
const PREFS = 'mp.v1'
const DEFAULT_PREFS: Prefs = { view: 'sheet', chip: 'all', soonHours: 4, showDone: false, timelineHours: 24 }
/** The planner's last view, filter, arrival window and timeline range, kept in this browser only. */
function loadPrefs(): Prefs {
  try {
    const saved = JSON.parse(localStorage.getItem(PREFS) ?? '{}') as Partial<Record<keyof Prefs, unknown>>
    return { view: viewOf(saved.view) ?? 'sheet', chip: CHIPS.some((chip) => chip.key === saved.chip) ? saved.chip as Chip : 'all',
      soonHours: (SOON_HOURS as readonly unknown[]).includes(saved.soonHours) ? saved.soonHours as number : 4, showDone: saved.showDone === true,
      timelineHours: (TIMELINE_HOURS as readonly unknown[]).includes(saved.timelineHours) ? saved.timelineHours as TimelineHours : 24 }
  } catch { return DEFAULT_PREFS }
}
const VIEWS: { key: ViewMode; label: string; icon: ReactNode; shortcut: string }[] = [
  { key: 'sheet', label: 'Sheet', icon: <Rows3 size={15} aria-hidden="true" />, shortcut: '1' },
  { key: 'timeline', label: 'Timeline', icon: <ChartGantt size={15} aria-hidden="true" />, shortcut: '2' },
]
interface Review { kind: 'move' | 'reset'; before: MachinePlanView; after: MachinePlanView; token: string; key?: string; beforeKey?: string | null; rows: HTMLElement[] }
interface Toast { id: number; text: ReactNode; warn?: boolean }
const errorText = (failure: unknown, fallback: string) => failure instanceof Error ? failure.message : fallback

/** Segmented tabs with a sliding indicator under the chosen one. */
function ViewTabs({ mode, onChoose }: { mode: ViewMode; onChoose: (mode: ViewMode) => void }) {
  const list = useRef<HTMLDivElement>(null), mark = useRef<HTMLElement>(null)
  useLayoutEffect(() => {
    const tab = list.current?.querySelector<HTMLElement>(`[data-view="${mode}"]`)
    if (!tab || !mark.current) return
    mark.current.style.width = `${tab.offsetWidth}px`
    mark.current.style.transform = `translateX(${tab.offsetLeft - 3}px)`
  }, [mode])
  return <div ref={list} className="mp-seg" role="tablist" aria-label="Views">
    <i ref={mark} className="mp-seg-ind" aria-hidden="true" />
    {VIEWS.map((view) => <button key={view.key} type="button" role="tab" data-view={view.key} aria-selected={mode === view.key} aria-controls="mp-canvas" onClick={() => onChoose(view.key)}>{view.icon}{view.label}<kbd>{view.shortcut}</kbd></button>)}
  </div>
}

export function MachinePlanningPage() {
  const { id } = useParams(), navigate = useNavigate(), [params, setParams] = useSearchParams()
  const { state } = useDemo()
  const people = state.machinists ?? []
  const [view, setView] = useState<MachinePlanView | null>(null)
  const [error, setError] = useState('')
  const [prefs, setPrefs] = useState(loadPrefs)
  const mode: ViewMode = viewOf(params.get('view')) ?? prefs.view
  const [search, setSearch] = useState(''), [machinistId, setMachinistId] = useState('')
  const [openKey, setOpenKey] = useState<string | null>(null), [focusKey, setFocusKey] = useState<string>()
  const [editing, setEditing] = useState<ShopMachine | null>(null), [hours, setHours] = useState(false)
  const [review, setReview] = useState<Review | null>(null), [reviewError, setReviewError] = useState('')
  const [emergency, setEmergency] = useState<{ job: PlannedJob; action: 'Start' | 'Stop' } | null>(null)
  const [busy, setBusy] = useState(false)
  const [enter, setEnter] = useState<'r' | 'l' | 'fade' | undefined>('fade')
  const [toasts, setToasts] = useState<Toast[]>([])
  const [flash, setFlash] = useState<string>()
  // A drag or a move awaiting its review holds the sheet still: no refresh moves rows under it.
  const holding = useRef(false), skipFlip = useRef(false)
  const page = useRef<HTMLDivElement>(null), canvasView = useRef<HTMLDivElement>(null), searchBox = useRef<HTMLInputElement>(null)

  const toast = useCallback((text: ReactNode, warn = false) => {
    const next = Date.now() + Math.random()
    setToasts((current) => [...current.slice(-2), { id: next, text, warn }])
    window.setTimeout(() => setToasts((current) => current.filter((item) => item.id !== next)), 2800)
  }, [])
  const load = useCallback(async () => { const result = await getMachinePlan(); setView(result); return result }, [])
  useEffect(() => { let live = true; getMachinePlan().then((result) => { if (live) setView(result) }).catch((failure) => { if (live) setError(errorText(failure, 'Could not load the machine plan.')) }); return () => { live = false } }, [])
  const modal = !!(review || emergency || editing || hours)
  useEffect(() => {
    if (modal) return
    const timer = window.setInterval(() => { if (!holding.current) void load().catch(() => {}) }, 20000)
    return () => window.clearInterval(timer)
  }, [modal, load])
  useEffect(() => { try { localStorage.setItem(PREFS, JSON.stringify(prefs)) } catch { /* this browser keeps no preferences */ } }, [prefs])
  useEffect(() => { if (!enter) return; const timer = window.setTimeout(() => setEnter(undefined), 750); return () => window.clearTimeout(timer) }, [enter])

  const rail = useMemo(() => view ? railOf(view) : undefined, [view])
  const machineId = rail ? (id && rail.ids.includes(id) ? id : rail.ids[0]) : undefined
  const needs = machineId === NEEDS_MACHINE, pool = machineId === QUICK_POOL
  const summary = view?.machines.find((machine) => machine.id === machineId)
  const detail = view?.shopMachines.find((machine) => machine.id === machineId)
  const code = needs ? 'Needs machine' : pool ? 'Quick jobs' : summary?.code ?? ''
  const codes = useMemo(() => new Map(view?.machines.map((machine) => [machine.id, machine.code]) ?? []), [view])
  const codeOf = useCallback((machine?: string) => machine ? codes.get(machine) ?? 'Unknown machine' : 'No machine', [codes])
  const allRows = useMemo(() => view && machineId ? sheetRows(view, machineId) : [], [view, machineId])
  const { rows, counts } = filterRows(allRows, { chip: prefs.chip, soonHours: prefs.soonHours, machinistId, search, showDone: prefs.showDone })
  const stats = needs ? rail?.needs : pool ? rail?.pool : rail?.groups.flatMap((group) => group.machines).find((machine) => machine.id === machineId)
  const machinists = useMemo(() => [...new Map(allRows.filter((row) => row.job.machinistId).map((row) => [row.job.machinistId!, row.job.machinistName ?? 'Machinist'])).entries()].sort((a, b) => a[1].localeCompare(b[1])), [allRows])
  const drawerRow = view && openKey ? rowOf(view, openKey) : undefined
  const canDrag = useCallback((row: SheetRow) => !needs && !pool && !busy && movable(row.job), [needs, pool, busy])

  const choose = (next: string) => {
    if (!rail || next === machineId) return
    setEnter(rail.ids.indexOf(next) > rail.ids.indexOf(machineId ?? '') ? 'r' : 'l')
    setMachinistId(''); setFocusKey(undefined)
    navigate({ pathname: `/ppc/machines/${next}`, search: params.toString() ? `?${params}` : '' })
  }
  const setMode = (next: ViewMode) => {
    if (next === mode) return
    setEnter('fade'); setPrefs((current) => ({ ...current, view: next }))
    setParams((current) => { const copy = new URLSearchParams(current); copy.set('view', next); return copy }, { replace: true })
  }

  // ---- Resequencing: drag or Alt+↑/↓ → server preview → review → lock ----
  const onLocked = useCallback((row: HTMLElement) => {
    shake(row)
    toast(row.classList.contains('c-running') || row.classList.contains('c-paused') ? 'This part is on the machine now · its slot stays first' : row.classList.contains('c-blocked') ? 'Blocked work keeps its place until it is cleared' : 'Only waiting work can move past this row', true)
  }, [toast])
  const onDrop = useCallback(async ({ moved, order, rows: shifted }: SequenceDrop) => {
    if (!view || !machineId) { restoreRows(shifted); return }
    const before = beforeKeyFor(moved, order, allRows)
    if (before === undefined) { restoreRows(shifted); return }
    const token = summary?.queueToken ?? ''
    holding.current = true
    setBusy(true); setReviewError('')
    try { setReview({ kind: 'move', ...await previewMachineMove({ token, key: moved, before }), token, key: moved, beforeKey: before, rows: shifted }) }
    catch (failure) { restoreRows(shifted); holding.current = false; toast(errorText(failure, 'Could not preview this sequence.'), true); void load().catch(() => {}) }
    finally { setBusy(false) }
  }, [view, machineId, allRows, summary, toast, load])
  const { keyboardMove } = useSequenceDrag(canvasView, { enabled: !needs && !busy && !review, onDrop: (drop) => void onDrop(drop), onLocked }, `${machineId}|${mode}|${!!view}|${rows.length > 0}`)
  const askReset = async () => {
    if (!summary) return
    setBusy(true); setReviewError('')
    try { setReview({ kind: 'reset', ...await previewSequenceReset({ machineId: summary.id, token: summary.queueToken ?? '' }), token: summary.queueToken ?? '', rows: [] }) }
    catch (failure) { toast(errorText(failure, 'Could not preview the reset.'), true); void load().catch(() => {}) }
    finally { setBusy(false) }
  }
  const cancelReview = () => {
    if (!review) return
    restoreRows(review.rows); setReview(null); holding.current = false
    if (reviewError) void load().catch(() => {})
    setReviewError('')
  }
  const confirmReview = async () => {
    if (!review || !summary) return
    setBusy(true); setReviewError('')
    try {
      const result = review.kind === 'move' ? await saveMachineMove({ token: review.token, key: review.key!, before: review.beforeKey ?? null }) : await resetSequence({ machineId: summary.id, token: review.token })
      // The rows already stand in the new order: drop the shift as the page redraws them there.
      clearRows(review.rows); skipFlip.current = review.kind === 'move'
      setView(result); setReview(null); holding.current = false
      if (review.key) setFlash(review.key)
      toast(review.kind === 'move' ? <><Lock size={12} aria-hidden="true" />Sequence locked on <b>{code}</b></> : <><b>{code}</b> is back on the automatic ranking</>)
    } catch (failure) { setReviewError(errorText(failure, 'Could not save the sequence.')) } finally { setBusy(false) }
  }
  useEffect(() => {
    if (!flash) return
    const row = canvasView.current?.querySelector<HTMLElement>(`[data-key="${flash}"]`)
    row?.classList.add('mp-row-moved')
    const timer = window.setTimeout(() => { row?.classList.remove('mp-row-moved'); setFlash(undefined) }, 1900)
    return () => window.clearTimeout(timer)
  }, [flash])

  // ---- Keyboard: ←/→ machine, ↑/↓ row, Alt+↑/↓ resequence, 1–2 views, / search ----
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (modal || openKey || event.defaultPrevented || event.ctrlKey || event.metaKey) return
      const target = event.target as HTMLElement
      const typing = !!target.closest?.('input, select, textarea, [contenteditable="true"]')
      const inside = target === document.body || !!page.current?.contains(target)
      if (!inside) return
      if (event.key === '/' && !typing) { event.preventDefault(); searchBox.current?.focus(); return }
      if (typing) return
      const row = target.closest?.<HTMLElement>('[data-row]')
      if (event.altKey) {
        if (row && (event.key === 'ArrowUp' || event.key === 'ArrowDown')) { event.preventDefault(); keyboardMove(row.dataset.key ?? '', event.key === 'ArrowUp' ? -1 : 1) }
        return
      }
      if ((event.key === 'ArrowLeft' || event.key === 'ArrowRight') && rail && machineId) {
        event.preventDefault()
        const index = rail.ids.indexOf(machineId), next = rail.ids[(index + (event.key === 'ArrowRight' ? 1 : -1) + rail.ids.length) % rail.ids.length]
        choose(next)
        return
      }
      if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
        const list = [...canvasView.current?.querySelectorAll<HTMLElement>('[data-row]') ?? []]
        if (!list.length || (!row && target !== document.body)) return
        event.preventDefault()
        const index = row ? list.indexOf(row) : -1
        list[Math.max(0, Math.min(list.length - 1, index < 0 ? 0 : index + (event.key === 'ArrowDown' ? 1 : -1)))].focus()
        return
      }
      if (event.key === '1' || event.key === '2') { event.preventDefault(); setMode(event.key === '1' ? 'sheet' : 'timeline') }
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  })

  const filtering = !!search.trim() || !!machinistId || prefs.chip !== 'all'
  const openCount = allRows.filter((row) => row.cls !== 'done').length
  const viewProps = { rows, code, asOf: view?.asOf, codeOf, focusKey, enter, rootRef: canvasView, skipFlip, canDrag, onOpen: setOpenKey, onFocusRow: setFocusKey,
    onEmergency: (job: PlannedJob, action: 'Start' | 'Stop') => setEmergency({ job, action }) }
  return <>
    {error && <p role="alert" className="mb-4 rounded-xl bg-danger-soft p-3 text-body text-danger-ink">{error}</p>}
    {view?.issue && <p role="alert" className="mb-4 rounded-xl bg-warning-soft p-3 text-body text-warning-ink">{view.issue}</p>}
    <div ref={page} className="mp-page">
      <section className="mp mp-head" aria-label="Machine planning">
        <header className="mp-top">
          <div className="mp-ttl"><h1>Machine planning</h1><span className="mp-pill num">{view ? `${view.jobs.filter((job) => job.status !== 'Finished').length} operations` : 'Loading…'}</span></div>
          <div className="mp-tools">
            <button type="button" className="mp-btn" onClick={() => setHours(true)} disabled={!view}><CalendarClock size={14} aria-hidden="true" />Working hours</button>
            <button type="button" className="mp-btn pri" onClick={() => detail && setEditing(detail)} disabled={!detail} title={detail ? `Machinist, setup time and availability of ${detail.code}` : 'Choose a physical machine first'}><Settings2 size={14} aria-hidden="true" />Machine settings</button>
          </div>
        </header>
        <div className="mp-legend">
          <div className="mp-lg"><span className="mp-cap">Work states</span><span><i className="mp-lgd" />Waiting</span><span><i className="mp-lgd s-running" />Running</span><span><i className="mp-lgd s-paused" />On hold</span><span><i className="mp-lgd s-stopped" />Stopped</span><span><i className="mp-lgd s-finished" />Finished</span><span><i className="mp-lgd s-blocked" />Blocked</span><span className="sep" /><span><i className="mp-lgm" />This machine's OP</span><span><i className="mp-lga" />Active OP</span><span><i className="mp-lgo">+m</i>Overrun</span></div>
          <div className="mp-keys"><kbd>←</kbd><kbd>→</kbd> machine · <kbd>↑</kbd><kbd>↓</kbd> row · <kbd>Enter</kbd> details · <kbd>Alt</kbd>+<kbd>↑</kbd><kbd>↓</kbd> resequence · <kbd>1</kbd>–<kbd>2</kbd> views · <kbd>/</kbd> search</div>
        </div>
      </section>
      {!view ? <section className="mp"><div className="mp-empty" role="status"><b>Loading machine plan…</b></div></section>
        : !rail?.ids.length ? <section className="mp"><div className="mp-empty"><b>No physical machines yet</b><span>The Director adds machines. Each one then gets its own operation queue here.</span></div></section>
        : <>
          <MachineRail rail={rail} selected={machineId} onChoose={choose} />
          <section className="mp mp-body" aria-label={`Operations on ${code}`}>
            <div className="mp-viewbar">
              <div className="mp-viewbar-l">
                <ViewTabs mode={mode} onChoose={setMode} />
                <label className="mp-search"><Search size={14} aria-hidden="true" /><input ref={searchBox} value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search part, name, material or machinist" aria-label="Search operations" autoComplete="off" /><kbd>/</kbd></label>
                <button type="button" className="mp-btn icon" aria-label="Refresh" title="Refresh" onClick={() => void load().then(() => toast('Plan refreshed')).catch((failure) => setError(errorText(failure, 'Could not refresh.')))}><RefreshCcw size={14} /></button>
              </div>
              <div className="mp-mstats">
                <div className="mp-ms name"><span>Machine</span><b>{code}</b></div>
                <div className="mp-ms"><span>In queue</span><b className="num">{stats?.count ?? 0}</b></div>
                <div className="mp-ms"><span>Load</span><b className="num">{hm(stats?.loadMinutes ?? 0)} hr</b></div>
                <div className="mp-ms op" title={`Time still to run on ${code} for every part's first operation: remaining time plus setup. 0:00 when no OP1 is on this machine.`}><span>OP1</span><b className="num">{hm(stats?.op1Minutes ?? 0)} hr</b></div>
                <div className="mp-ms op" title={`Time still to run on ${code} for every part's second to tenth operation: remaining time plus setup.`}><span>OP2–OP10</span><b className="num">{hm(stats?.restMinutes ?? 0)} hr</b></div>
                <div className="mp-ms"><span>Next arrival</span><b className="num">{stats?.nextArrival !== undefined ? `${hm(stats.nextArrival)} hr` : '—'}</b></div>
              </div>
            </div>
            <div className="mp-fbar">
              <span className="mp-flabel"><ListFilter size={13} aria-hidden="true" />Smart filters</span>
              <div className="mp-chips" role="group" aria-label="Smart filters">
                {CHIPS.map((chip) => {
                  const button = <button key={chip.key} type="button" className={`mp-chip${chip.key === 'over' ? ' k-over' : chip.key === 'blocked' ? ' k-blocked' : ''}${counts[chip.key] ? '' : ' zero'}`} aria-pressed={prefs.chip === chip.key}
                    onClick={() => setPrefs((current) => ({ ...current, chip: chip.key }))}>{chip.label} <b className="num">{counts[chip.key]}</b></button>
                  return chip.key === 'soon' ? <span key={chip.key} className="mp-chip-grp">{button}<Select aria-label="Arrival window" value={prefs.soonHours} onChange={(event) => setPrefs((current) => ({ ...current, soonHours: Number(event.target.value), chip: 'soon' }))}>{SOON_HOURS.map((hoursOption) => <option key={hoursOption} value={hoursOption}>≤ {hoursOption}h</option>)}</Select></span> : button
                })}
              </div>
              <div className="mp-fbar-r">
                <Select className="mp-sel" aria-label="Machinist" value={machinistId} onChange={(event) => setMachinistId(event.target.value)}><option value="">All machinists</option>{machinists.map(([person, name]) => <option key={person} value={person}>{name}</option>)}</Select>
                {summary?.sequence && <button type="button" className="mp-chip mp-seqchip" onClick={() => void askReset()} disabled={busy} title={`Set by ${summary.sequence.by}, ${formatPlanDate(summary.sequence.at)}. Click to go back to the automatic ranking.`}><ArrowDownUp size={12} aria-hidden="true" />Custom sequence · Reset</button>}
                <button type="button" className={`mp-chip${counts.done ? '' : ' zero'}`} aria-pressed={prefs.showDone} onClick={() => setPrefs((current) => ({ ...current, showDone: !current.showDone }))}>Done <b className="num">{counts.done}</b></button>
              </div>
            </div>
            <main id="mp-canvas" className="mp-canvas" aria-busy={busy}>
              {!rows.length ? <div className="mp-empty"><b>No operations here</b><span>{filtering ? 'Nothing matches these filters. Try “All” or clear the search.' : counts.done ? `Everything routed to ${code} is finished. Turn on “Done” to see it.` : `No work is routed to ${code}.`}</span></div>
                : mode === 'timeline' ? <TimelineView key={`${machineId}|${mode}`} {...viewProps} hours={prefs.timelineHours} onHours={(timelineHours) => setPrefs((current) => ({ ...current, timelineHours }))}
                  calendar={view.calendar} lane={needs || pool || !machineId ? undefined : laneOf(view, machineId)} laneNote={summary?.sequence ? 'Custom sequence' : 'Automatic ranking'} />
                : <SheetView key={`${machineId}|${mode}`} {...viewProps} />}
            </main>
            <footer className="mp-foot">
              <span>{rows.length} of {openCount + (prefs.showDone ? counts.done : 0)} shown · working hours {view.calendar ? `${view.calendar.start}–${view.calendar.end}, ${view.calendar.days.map((day) => DAYS[day]).join(' ')}` : 'default shift'}{summary?.setupMinutes ? ` · ${hm(summary.setupMinutes)} hr setup before each waiting job` : ''}</span>
              <span>{needs ? 'Assign a machine to plan these operations' : pool ? 'Quick jobs need no machine or machinist: the shop floor marks them done' : summary?.sequence ? `Custom sequence on ${code} · set by ${summary.sequence.by}, ${formatPlanDate(summary.sequence.at)}` : 'Automatic ranking · start → priority → due day → arrival → remaining'}</span>
            </footer>
          </section>
        </>}
    </div>
    {drawerRow && view && <MachineJobDrawer row={drawerRow} view={view} asOf={view.asOf} codeOf={codeOf} onClose={() => setOpenKey(null)}
      onSettings={(machine) => { const target = view.shopMachines.find((item) => item.id === machine); if (target) { setOpenKey(null); setEditing(target) } }}
      onEmergency={(job, action) => setEmergency({ job, action })} onSaved={(result, message) => { setView(result); toast(message) }} />}
    {editing && view && <MachineSettingsDialog machine={editing} view={view} people={people} onClose={() => setEditing(null)} onSaved={(result, message) => { setView(result); setEditing(null); toast(message) }} />}
    {hours && view && <CalendarDialog calendar={view.calendar ?? { start: '09:00', end: '18:00', days: [1, 2, 3, 4, 5, 6] }} onClose={() => setHours(false)} onSaved={(result) => { setView(result); setHours(false); toast('Working hours saved and the plan recalculated') }} />}
    {emergency && <EmergencyDialog job={emergency.job} action={emergency.action} code={codeOf(emergency.job.machineId)} onClose={() => setEmergency(null)} onDone={(result, message) => { setView(result); setEmergency(null); toast(message) }} />}
    {review && machineId && <SequenceDialog kind={review.kind} before={review.before} after={review.after} machineId={machineId} code={code} moved={review.key} busy={busy} error={reviewError} onCancel={cancelReview} onConfirm={() => void confirmReview()} />}
    <div className="ui-toasts mp-toasts" role="status" aria-live="polite">{toasts.map((item) => <div key={item.id} className="ui-toast" data-s={item.warn ? 'todo' : 'done'}><Mark signal={item.warn ? 'todo' : 'done'} /><span>{item.text}</span></div>)}</div>
  </>
}
