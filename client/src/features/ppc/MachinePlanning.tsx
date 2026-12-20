import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useNavigate, useParams, useSearchParams } from 'react-router'
import { I } from '../../shared/ui/icons'
import { isQuickType } from '../../domain/operations'
import type { ShopMachine } from '../../domain/types'
import { useDemo } from '../../state/store'
import { CalendarDialog, DAYS, MachineSettingsDialog } from './MachineDialogs'
import { EmergencyDialog } from './EmergencyDialog'
import { MachineJobDrawer } from './MachineJobDrawer'
import { getMachinePlan, previewMachineMove, previewSequenceReset, resetSequence, saveMachineMove, type MachinePlanView, type PlannedJob } from './machine-plan-api'
import { MACHINE_STATE, MachineRail } from './MachineRail'
import { beforeKeyFor, CHIPS, filterRows, hm, laneOf, movable, NEEDS_MACHINE, QUICK_POOL, railOf, rowOf, sheetRows, SOON_HOURS, type Chip, type SheetRow } from './machine-sheet'
import { SequenceDialog } from './SequenceDialog'
import { BOX_SIGNAL, SheetView } from './SheetView'
import { clearRows, restoreRows, shake, useSequenceDrag, type SequenceDrop } from './useSequenceDrag'
import { TIMELINE_HOURS, TimelineView, type TimelineHours } from './TimelineView'
import { formatPlanDate } from './work-time'
import { Select } from '../../shared/ui/Select'
import { Mark, Status, type Signal } from '../../shared/ui/Status'
import { StatusLine } from '../../shared/frame/page-frame'
import { createLoadedAt } from '../../shared/hooks/loaded-at'
import { tw } from '../../shared/styles/classes'
import { Button } from '../../shared/ui/Button'
import { Switch } from '../../shared/ui/Choice'
import { CountTabs } from '../../shared/ui/CountTabs'
import { Message } from '../../shared/ui/Message'
import { Updated } from '../../shared/ui/SheetPage'
import { Window } from '../../shared/ui/Window'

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
  { key: 'sheet', label: 'Sheet', icon: <I.rows size={15} aria-hidden="true" />, shortcut: '1' },
  { key: 'timeline', label: 'Timeline', icon: <I.gantt size={15} aria-hidden="true" />, shortcut: '2' },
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
    {VIEWS.map((view) => <button key={view.key} type="button" role="tab" data-view={view.key} aria-selected={mode === view.key} aria-controls="mp-canvas" title={`${view.label} (${view.shortcut})`} onClick={() => onChoose(view.key)}>{view.icon}<span>{view.label}</span></button>)}
  </div>
}

const LEGEND: { state: keyof typeof BOX_SIGNAL; word: string; note: string }[] = [
  { state: 'waiting', word: 'Waiting', note: 'Planned hours' }, { state: 'running', word: 'Running', note: 'Gets shorter every second' },
  { state: 'paused', word: 'On hold', note: 'Paused on the machine' }, { state: 'stopped', word: 'Stopped', note: 'Stopped before the batch was done' },
  { state: 'finished', word: 'Finished', note: 'Hours worked' }, { state: 'blocked', word: 'Blocked', note: 'Hatching means blocked and nothing else' },
]
const KEYS: [string[], string][] = [[['←', '→'], 'Machine'], [['↑', '↓'], 'Row'], [['Enter'], 'Details'], [['Alt', '↑', '↓'], 'Resequence'], [['1', '2'], 'Sheet or Timeline'], [['/'], 'Search']]

/** A sample operation box: running and on hold show part of the time left as their fill. */
function LegendBox({ state, extra = '', left = 45, time = '1:30', badge }: { state: keyof typeof BOX_SIGNAL; extra?: string; left?: number; time?: string; badge?: string }) {
  const filled = state === 'running' || state === 'paused'
  return <span className={`mp-box s-${state}${extra}`} aria-hidden="true">
    <span className="in">{filled && <i className="fill" style={{ clipPath: `inset(0 ${left}% 0 0)` }} />}</span>
    {state === 'finished' && <I.check size={13} />}{state === 'paused' && <I.pause size={13} />}<span className="t num">{time}</span>
    {badge && <b className="ovb num">{badge}</b>}
  </span>
}

/** What the colours of the boxes mean, and the keys of the page. */
function LegendWindow({ onClose }: { onClose: () => void }) {
  return <Window size="s" title="Colours and shortcuts" closeLabel="Close colours and shortcuts" onClose={onClose} actions={<Button onClick={onClose}>Close</Button>}>
    <div className="mp-legend">
      <h3>Operation boxes</h3>
      <ul>{LEGEND.map((item) => <li key={item.state}><LegendBox state={item.state} /><span><Status signal={BOX_SIGNAL[item.state]}>{item.word}</Status><small>{item.note}</small></span></li>)}
        <li><LegendBox state="waiting" extra=" is-mc" /><span><b>This machine's operation</b><small>Blue ring</small></span></li>
        <li><LegendBox state="running" extra=" is-over" left={100} time="0:00" badge="+12m" /><span><b>Over time</b><small>A red line; the time counts up</small></span></li>
      </ul>
      <h3>Keys</h3>
      <ul className="mp-keys">{KEYS.map(([keys, what]) => <li key={what}><span>{keys.map((key) => <kbd key={key}>{key}</kbd>)}</span>{what}</li>)}</ul>
    </div>
  </Window>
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
  const [editing, setEditing] = useState<ShopMachine | null>(null), [hours, setHours] = useState(false), [legend, setLegend] = useState(false)
  const loadedAt = useMemo(createLoadedAt, [])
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
  const modal = !!(review || emergency || editing || hours || legend)
  useEffect(() => { if (view) loadedAt.touch() }, [view, loadedAt])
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
      toast(review.kind === 'move' ? <><I.lock size={12} aria-hidden="true" />Sequence locked on <b>{code}</b></> : <><b>{code}</b> is back on the automatic ranking</>)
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
  const viewProps = { rows, code, asOf: view?.asOf, codeOf, focusKey, openKey, enter, rootRef: canvasView, skipFlip, canDrag, onOpen: setOpenKey, onFocusRow: setFocusKey,
    onEmergency: (job: PlannedJob, action: 'Start' | 'Stop') => setEmergency({ job, action }) }
  // The head says what the machine does now; the two lists without a machine say what they hold.
  const headState: { word: string; signal: Signal } | undefined = needs ? { word: 'Operations without a machine', signal: 'problem' } : pool ? { word: 'Done by whoever is free', signal: 'idle' } : stats ? MACHINE_STATE[stats.state] : undefined
  const figures: [string, string, string?][] = [
    ['In queue', String(stats?.count ?? 0)], ['Load', `${hm(stats?.loadMinutes ?? 0)} hr`, 'Time still to run, plus setup'],
    ['OP1', `${hm(stats?.op1Minutes ?? 0)} hr`, `Time still to run on ${code} for every part's first operation: remaining time plus setup. 0:00 when no OP1 is on this machine.`],
    ['OP2 to OP10', `${hm(stats?.restMinutes ?? 0)} hr`, `Time still to run on ${code} for every part's second to tenth operation: remaining time plus setup.`],
    ['Next arrival', stats?.nextArrival !== undefined ? `${hm(stats.nextArrival)} hr` : '—'],
  ]
  const refresh = () => void load().then(() => toast('Plan refreshed')).catch((failure) => setError(errorText(failure, 'Could not refresh.')))
  const allOpen = view ? view.jobs.filter((job) => job.status !== 'Finished').length : 0
  return <>
    <div ref={page} className="mp-page">
      <h1 className="sr-only">Machine planning</h1>
      {(error || view?.issue) && <div className="mp-notes">
        {error && <Message closeLabel="Dismiss error" onClose={() => setError('')}>{error}</Message>}
        {view?.issue && <Message signal="todo">{view.issue}</Message>}
      </div>}
      {!view ? <div className="mp-empty" role="status"><b>Loading machine plan…</b></div>
        : !rail?.ids.length ? <div className="mp-empty"><b>No physical machines yet</b><span>The Director adds machines. Each one then gets its own operation queue here.</span></div>
        : <>
          <MachineRail rail={rail} selected={machineId} onChoose={choose} />
          <header className="mp-head" aria-label={`Machine ${code}`}>
            <div className="mp-hn"><h2>{code}</h2><p>{headState && <Status signal={headState.signal}>{headState.word}</Status>}{!needs && !pool && <span>{summary?.machinistName ?? (detail && isQuickType(detail.type) ? 'Shared machine' : 'No machinist')}</span>}</p></div>
            <dl className="mp-mstats">{figures.map(([label, value, title]) => <div key={label} className="mp-ms" title={title}><dt>{label}</dt><dd className="num">{value}</dd></div>)}</dl>
            <div className="mp-tools">
              <ViewTabs mode={mode} onChoose={setMode} />
              <Button kind="quiet" icon={I.cog} className="mp-set" onClick={() => detail && setEditing(detail)} disabled={!detail} title={detail ? `Machinist, setup time and availability of ${detail.code}` : 'Choose a physical machine first'}>Machine settings</Button>
              <button type="button" className={tw('icon-button')} aria-label="Working hours" title="Working hours" onClick={() => setHours(true)}><I.cal size={18} aria-hidden="true" /></button>
              <button type="button" className={tw('icon-button')} aria-label="Refresh" title="Refresh" onClick={refresh}><I.turn size={18} aria-hidden="true" /></button>
              <button type="button" className={tw('icon-button')} aria-label="Colours and shortcuts" title="Colours and shortcuts" onClick={() => setLegend(true)}><I.help size={18} aria-hidden="true" /></button>
            </div>
          </header>
          <section className="mp-body" aria-label={`Operations on ${code}`}>
            <div className="mp-fbar">
              <CountTabs label="Smart filters" value={prefs.chip} onChange={(chip) => setPrefs((current) => ({ ...current, chip }))}
                tabs={CHIPS.map((chip) => ({ key: chip.key, label: chip.label, count: counts[chip.key], signal: chip.key === 'blocked' || chip.key === 'over' ? 'problem' as const : undefined }))} />
              {prefs.chip === 'soon' && <Select className={`${tw('field-control')} mp-sel`} aria-label="Arrival window" value={prefs.soonHours} onChange={(event) => setPrefs((current) => ({ ...current, soonHours: Number(event.target.value), chip: 'soon' }))}>{SOON_HOURS.map((hoursOption) => <option key={hoursOption} value={hoursOption}>Within {hoursOption} hours</option>)}</Select>}
              <div className="mp-fbar-r">
                {summary?.sequence && <span className="mp-seq"><I.lock size={13} aria-hidden="true" />Custom sequence<button type="button" className="ui-link" onClick={() => void askReset()} disabled={busy} title={`Set by ${summary.sequence.by}, ${formatPlanDate(summary.sequence.at)}. Go back to the automatic ranking.`}>Reset</button></span>}
                {(machinists.length > 1 || machinistId) && <Select className={`${tw('field-control')} mp-sel`} aria-label="Machinist" value={machinistId} onChange={(event) => setMachinistId(event.target.value)}><option value="">All machinists</option>{machinists.map(([person, name]) => <option key={person} value={person}>{name}</option>)}</Select>}
                <Switch className="mp-done" checked={prefs.showDone} onChange={() => setPrefs((current) => ({ ...current, showDone: !current.showDone }))}>Done <b className="num">{counts.done}</b></Switch>
                <label className={tw('search-box')}><I.search size={16} aria-hidden="true" /><input ref={searchBox} value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Part, material, machinist" aria-label="Search operations" autoComplete="off" />{!search && <kbd aria-hidden="true">/</kbd>}</label>
              </div>
            </div>
            <main id="mp-canvas" className="mp-canvas" aria-busy={busy}>
              {!rows.length ? <div className="mp-empty"><b>No operations here</b><span>{filtering ? 'Nothing matches these filters. Try “All” or clear the search.' : counts.done ? `Everything routed to ${code} is finished. Turn on “Done” to see it.` : `No work is routed to ${code}.`}</span></div>
                : mode === 'timeline' ? <TimelineView key={`${machineId}|${mode}`} {...viewProps} hours={prefs.timelineHours} onHours={(timelineHours) => setPrefs((current) => ({ ...current, timelineHours }))}
                  calendar={view.calendar} lane={needs || pool || !machineId ? undefined : laneOf(view, machineId)} laneNote={summary?.sequence ? 'Custom sequence' : 'Automatic ranking'} />
                : <SheetView key={`${machineId}|${mode}`} {...viewProps} />}
            </main>
          </section>
          <StatusLine side="note"><span className="mp-foot">{rows.length} of {openCount + (prefs.showDone ? counts.done : 0)} shown · {allOpen} on all machines · working hours {view.calendar ? `${view.calendar.start}–${view.calendar.end}, ${view.calendar.days.map((day) => DAYS[day]).join(' ')}` : 'default shift'}{summary?.setupMinutes ? ` · ${hm(summary.setupMinutes)} hr setup before each waiting job` : ''} · {needs ? 'Assign a machine to plan these operations' : pool ? 'Quick jobs need no machine or machinist: the shop floor marks them done' : summary?.sequence ? `Custom sequence on ${code} · set by ${summary.sequence.by}, ${formatPlanDate(summary.sequence.at)}` : 'Automatic ranking · start → priority → due day → arrival → remaining'}</span></StatusLine>
          <Updated at={loadedAt} />
        </>}
    </div>
    {drawerRow && view && <MachineJobDrawer row={drawerRow} view={view} asOf={view.asOf} codeOf={codeOf} onClose={() => setOpenKey(null)}
      onSettings={(machine) => { const target = view.shopMachines.find((item) => item.id === machine); if (target) { setOpenKey(null); setEditing(target) } }}
      onEmergency={(job, action) => setEmergency({ job, action })} onSaved={(result, message) => { setView(result); toast(message) }} />}
    {editing && view && <MachineSettingsDialog machine={editing} view={view} people={people} onClose={() => setEditing(null)} onSaved={(result, message) => { setView(result); setEditing(null); toast(message) }} />}
    {hours && view && <CalendarDialog calendar={view.calendar ?? { start: '09:00', end: '18:00', days: [1, 2, 3, 4, 5, 6] }} onClose={() => setHours(false)} onSaved={(result) => { setView(result); setHours(false); toast('Working hours saved and the plan recalculated') }} />}
    {emergency && <EmergencyDialog job={emergency.job} action={emergency.action} code={codeOf(emergency.job.machineId)} onClose={() => setEmergency(null)} onDone={(result, message) => { setView(result); setEmergency(null); toast(message) }} />}
    {legend && <LegendWindow onClose={() => setLegend(false)} />}
    {review && machineId && <SequenceDialog kind={review.kind} before={review.before} after={review.after} machineId={machineId} code={code} moved={review.key} busy={busy} error={reviewError} onCancel={cancelReview} onConfirm={() => void confirmReview()} />}
    <div className="ui-toasts mp-toasts" role="status" aria-live="polite">{toasts.map((item) => <div key={item.id} className="ui-toast" data-s={item.warn ? 'todo' : 'done'}><Mark signal={item.warn ? 'todo' : 'done'} /><span>{item.text}</span></div>)}</div>
  </>
}
