import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import { DndContext, DragOverlay, MouseSensor, TouchSensor, useDraggable, useDroppable, useSensor, useSensors, type DragEndEvent, type DragStartEvent } from '@dnd-kit/core'
import { AlertTriangle, ArrowUpRight, Check, ChevronDown, History, LockKeyhole, Plus, Save, X } from 'lucide-react'
import { formatDuration, hoursIssue, isQuickType, MAX_OPERATIONS, normalizeDuration, OPERATION_TYPES } from '../../domain/operations'
import { orderLock } from '../../domain/model'
import { orderLabel } from '../../domain/orders'
import type { Machinist, Part } from '../../domain/types'
import { dialogClass, fieldClass, useModal } from '../../shared/components/Dialog'
import { Pagination, usePagination } from '../../shared/components/Pagination'
import { ScrollableTable } from '../../shared/components/ScrollableTable'
import { FilterChips, FiltersButton, useListFilters, type FilterField } from '../../shared/components/Filters'
import { PageHeading, SearchBox } from '../../shared/components/ui'
import { SheetHistoryPanel } from '../../shared/sheet/SheetHistory'
import { tw } from '../../shared/styles/classes'
import { useDemo } from '../../state/store'
import { getMachinePlan, saveOperationSheet, type MachinePlanView, type PlannedJob } from './machine-plan-api'
import { batchHours, moveRouteStep, routeIssues, savedRoute, suggestOperationResources, type RouteStep } from './operation-route'
import { WorkCountdown } from './WorkCountdown'

type CardState = 'Idle' | 'Active' | 'On hold' | 'Finished'
const cardTone: Record<CardState, string> = {
  Idle: 'border-line bg-surface-soft/70 text-ink-soft',
  Active: 'route-card--active border-positive-ink/50 bg-positive-soft text-ink shadow-[0_12px_30px_-22px_var(--positive-ink)]',
  'On hold': 'border-warning-ink/45 bg-warning-soft/75 text-ink',
  Finished: 'border-[#236348] bg-[#267352] text-white dark:border-[#31775b] dark:bg-[#174935]',
}
const cardState = (step: RouteStep | undefined, job: PlannedJob | undefined): CardState => {
  if (!step) return 'Idle'
  if (job?.status === 'Finished') return 'Finished'
  if (job?.blocker === 'Order is on hold') return 'On hold'
  if (job?.status === 'Running') return 'Active'
  if (job?.status === 'Paused') return 'On hold'
  return 'Idle'
}

const patchRoute = (part: Part, plan: MachinePlanView | null, raw: unknown): RouteStep[] => {
  if (typeof raw !== 'string') return savedRoute(part, plan)
  try { const steps = JSON.parse(raw); return Array.isArray(steps) ? steps as RouteStep[] : savedRoute(part, plan) }
  catch { return savedRoute(part, plan) }
}
/** Work on a job has begun or ended: its machine and machinist stay as they are. */
const assignmentFrozen = (job: PlannedJob | undefined) => job?.status === 'Running' || job?.status === 'Paused' || job?.status === 'Finished'
/** Any job of the part has machine work history: its sequence, operations and times are locked; new operations can still follow. */
const hasWorkHistory = (part: Part, jobs: Record<string, { status: string }> | undefined) => Object.entries(jobs ?? {}).some(([key, job]) => key.startsWith(`${part.id}/`) && job.status !== 'Queued')
/**
 * What a save does to Quality: an operation added after machining handed the batch to Quality withdraws that lot,
 * and the pieces are inspected again after the new operation.
 */
export function qualityWithdrawal(part: Part, before: readonly RouteStep[], after: readonly RouteStep[]) {
  const lots = (part.quality?.lots ?? []).filter((lot) => !lot.voidedAt && !lot.supersededAt && lot.source === 'In-house machining')
  if (!lots.length || after.length <= before.length) return undefined
  const pieces = lots.reduce((sum, lot) => sum + lot.qty, 0), approved = lots.reduce((sum, lot) => sum + (lot.verdict?.counts.ok ?? 0), 0)
  return { qualityRevision: part.quality!.revision, text: `Quality's lot of ${pieces} ${pieces === 1 ? 'piece' : 'pieces'}${approved ? `, ${approved} already approved,` : ' awaiting inspection'} will be withdrawn. The pieces go back to Quality for reinspection after OP${after.length}.` }
}
const assignmentName = (people: Machinist[], id: string | null) => people.find((person) => person.id === id)?.name ?? 'Unassigned'
const machineName = (plan: MachinePlanView | null, id: string | null) => plan?.shopMachines.find((machine) => machine.id === id)?.code ?? 'Unassigned'

function SmartPicker({ label, value, options, onPick, hint, disabled = false }: { label: string; value: string; options: { value: string; label: string; detail?: string }[]; onPick: (value: string) => void; hint?: string; disabled?: boolean }) {
  const [query, setQuery] = useState('')
  const [open, setOpen] = useState(false)
  const chosen = options.find((item) => item.value === value)
  const visible = options.filter((item) => `${item.label} ${item.detail ?? ''}`.toLowerCase().includes(query.toLowerCase()))
  return <div className="min-w-0">
    <label className="mb-1.5 block text-xs font-bold text-ink" htmlFor={`${label.replace(/\W/g, '-')}-search`}>{label}</label>
    <button type="button" disabled={disabled} className={`${fieldClass} flex items-center justify-between gap-2 text-left`} aria-label={`Choose ${label}`} aria-expanded={open} onClick={() => setOpen((current) => !current)}>
      <span className="truncate">{chosen?.label ?? 'Unassigned'}</span><ChevronDown size={15} aria-hidden="true" />
    </button>
    {hint && <p className="mt-1 text-xs text-muted">{hint}</p>}
    {open && <div className="mt-2 rounded-xl border border-line bg-surface p-2 shadow-[0_10px_28px_-16px_#06132c66]">
      <input id={`${label.replace(/\W/g, '-')}-search`} className={`${fieldClass} !min-h-9`} value={query} onChange={(event) => setQuery(event.target.value)} placeholder={`Search ${label.toLowerCase()}`} aria-label={`Search ${label.toLowerCase()}`} />
      <div className="mt-1 max-h-36 overflow-y-auto" role="listbox" aria-label={label}>{visible.map((item) => <button type="button" role="option" aria-selected={value === item.value} key={item.value} className="flex min-h-10 w-full items-center justify-between gap-2 rounded-lg px-2 text-left text-xs text-ink hover:bg-surface-hover focus-visible:outline-2 focus-visible:outline-[var(--focus-line)] aria-selected:bg-accent-soft" onClick={() => { onPick(item.value); setOpen(false); setQuery('') }}><span><strong className="block">{item.label}</strong>{item.detail && <small className="text-muted">{item.detail}</small>}</span>{value === item.value && <Check size={14} className="text-accent" />}</button>)}</div>
      {!visible.length && <p className="p-2 text-xs text-muted">No matching options</p>}
    </div>}
  </div>
}

function CellEditor({ part, index, step, plan, people, routeLocked, onApply, onClose }: { part: Part; index: number; step?: RouteStep; plan: MachinePlanView; people: Machinist[]; routeLocked: boolean; onApply: (step: RouteStep | null) => void; onClose: () => void }) {
  // The route is fixed once machine work started; Queued and Stopped operations can still be reassigned.
  const [type, setType] = useState(step?.type ?? '')
  const [hours, setHours] = useState(step?.hoursPerPiece ?? '')
  const suggested = suggestOperationResources(plan, people, step?.type ?? '')
  const [machineId, setMachineId] = useState<string | null>(step?.machineId ?? suggested.machineId)
  const [machinistId, setMachinistId] = useState<string | null>(step?.machinistId ?? suggested.machinistId)
  const [attempted, setAttempted] = useState(false)
  const initialFocus = useRef<HTMLButtonElement>(null)
  const modal = useModal(onClose, false, initialFocus)
  const machineOptions = plan.shopMachines.filter((item) => item.status === 'Active' && item.type === type || item.id === machineId)
    .map((item) => ({ value: item.id, label: item.code, detail: `${item.type} · ${item.status}` }))
  const peopleOptions = people.filter((item) => !item.removedAt && item.skills.includes(type as Machinist['skills'][number]) || item.id === machinistId)
    .map((item) => ({ value: item.id, label: item.name, detail: item.code }))
  const selectedMachine = plan.shopMachines.find((item) => item.id === machineId)
  const selectedPerson = people.find((item) => item.id === machinistId)
  const machineIssue = machineId && (!selectedMachine || selectedMachine.status !== 'Active' || selectedMachine.type !== type) ? `Choose an active ${type} machine.` : ''
  const personIssue = machinistId && !isQuickType(type) && (!selectedPerson || selectedPerson.removedAt || !selectedPerson.skills.includes(type as Machinist['skills'][number])) ? `Choose a machinist skilled in ${type}.` : ''
  const issue = hours ? hoursIssue(hours) : attempted && !type ? 'Choose an operation.' : undefined
  const total = type && hours && !hoursIssue(hours) ? batchHours(part, { type, hoursPerPiece: hours, machineId, machinistId }) : null
  const apply = () => {
    setAttempted(true)
    if (!type || hoursIssue(hours) || machineIssue || personIssue) return
    onApply({ ...(step?.id ? { id: step.id } : {}), type, hoursPerPiece: hours === step?.hoursPerPiece ? hours : hours ? normalizeDuration(hours) : '', machineId, machinistId: isQuickType(type) ? null : machinistId })
  }
  return <dialog {...modal} className={`${dialogClass} max-w-[560px] !overflow-hidden`} aria-label={`Edit ${part.partNo} OP${index + 1}`}>
    <div className="flex max-h-[calc(90dvh-2.5rem)] min-h-0 flex-col">
      <header className="flex shrink-0 items-start justify-between gap-4 border-b border-line pb-4"><div><h2 className="text-xl font-bold text-ink">OP{index + 1} · {part.partNo}</h2><p className="mt-1 text-sm text-muted">{part.partName} · Time is entered per part.</p></div><button type="button" className={tw('icon-button')} aria-label="Close editor" onClick={onClose}><X size={18} /></button></header>
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto overflow-x-hidden py-4">
        <SmartPicker label="Operation" value={type} disabled={routeLocked} options={[{ value: '', label: 'Choose operation' }, ...OPERATION_TYPES.map((value) => ({ value, label: value }))]} onPick={(value) => { setType(value); setHours(value === type ? hours : ''); const suggested = suggestOperationResources(plan, people, value); setMachineId(suggested.machineId); setMachinistId(suggested.machinistId) }} hint={routeLocked ? 'The route is locked by machine work history. The machine and machinist can still change while this operation waits.' : undefined} />
        <div className="grid gap-4 sm:grid-cols-2"><div><SmartPicker label="Physical machine" value={machineId ?? ''} options={[{ value: '', label: 'Unassigned' }, ...machineOptions]} onPick={(value) => setMachineId(value || null)} hint={!machineOptions.length && type ? `No active ${type} machine` : undefined} />{machineIssue && <p role="alert" className="mt-1 text-xs font-semibold text-danger-ink">{machineIssue}</p>}</div>{isQuickType(type) ? <div><p className="text-xs font-bold text-ink-soft">Machinist</p><p className="mt-1.5 rounded-xl bg-surface-soft px-3 py-2.5 text-sm text-ink-soft"><b className="text-ink">Shared</b> · whoever is free does it. The shop floor marks it done with who did it. A machine is optional.</p></div>
          : <div><SmartPicker label="Machinist" value={machinistId ?? ''} options={[{ value: '', label: 'Unassigned' }, ...peopleOptions]} onPick={(value) => setMachinistId(value || null)} hint={!peopleOptions.length && type ? `No machinist skilled in ${type}` : undefined} />{personIssue && <p role="alert" className="mt-1 text-xs font-semibold text-danger-ink">{personIssue}</p>}</div>}</div>
        <div><label className="mb-1.5 block text-xs font-bold text-ink" htmlFor="operation-time">Time per part</label><div className="relative"><input id="operation-time" className={`${fieldClass} pr-12`} value={hours} disabled={routeLocked} onChange={(event) => setHours(event.target.value)} inputMode="text" placeholder="1:30" aria-invalid={!!issue} aria-describedby={issue ? 'operation-time-error' : 'operation-time-hint'} /><span className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-xs font-semibold text-muted">hr</span></div><p id="operation-time-hint" className="mt-1 text-xs text-muted">Hours:minutes per part. Leave blank if the estimate is not known yet.</p>{issue && <p id="operation-time-error" role="alert" className="mt-1 text-xs font-semibold text-danger-ink">{issue}</p>}</div>
        <div className="rounded-xl bg-surface-soft p-3 text-xs text-ink-soft"><span className="block font-bold text-ink">Operation review</span><span className="mt-1 block">{type || 'Choose operation'} · {machineName(plan, machineId)} · {isQuickType(type) ? 'Shared · whoever is free' : assignmentName(people, machinistId)}</span><span className="mt-1 block tabular-nums">{hours ? `${hours} hr` : 'No estimate'} per part{total !== null ? ` · ${formatDuration(total)} for ${part.quantity * (part.units ?? 1)} pieces` : ''}</span></div>
      </div>
      <footer className="flex shrink-0 flex-wrap justify-between gap-2 border-t border-line pt-4">{step && !routeLocked ? <button type="button" className={tw('button button-secondary')} onClick={() => onApply(null)}>Remove operation</button> : <span />}{<div className="flex gap-2"><button type="button" className={tw('button button-secondary')} onClick={onClose}>Cancel</button><button ref={initialFocus} type="button" className={tw('button button-primary')} onClick={apply}>Apply to sheet</button></div>}</footer>
    </div>
  </dialog>
}

function CardFace({ step, machine, worker, state, job, asOf }: { step: RouteStep; machine?: MachinePlanView['shopMachines'][number]; worker?: Machinist; state: CardState; job?: PlannedJob; asOf?: string }) {
  return <>
    <strong className="block truncate text-[15px] font-extrabold leading-tight tracking-[-.02em]" aria-label={`Machine ${machine?.code ?? 'unassigned'}`}>{machine?.code ?? 'Machine unassigned'}</strong>
    <span className="mt-0.5 block truncate text-[12px] font-semibold leading-tight" aria-label={`Machinist ${worker?.name ?? 'unassigned'}`}>{worker?.name ?? 'Machinist unassigned'}</span>
    <div className="mt-2 flex min-w-0 items-center justify-between gap-1.5 border-t border-current/15 pt-1.5 text-[10px] font-semibold"><span className="min-w-0 truncate opacity-75">{step.type}</span><span className="shrink-0">{job?.blocker === 'Order is on hold' ? 'On hold' : job?.blocker ? 'Blocked' : job?.status === 'Running' ? 'Running' : job?.status === 'Paused' ? 'Paused' : job?.status === 'Stopped' ? 'Stopped' : state === 'Finished' ? 'Finished' : 'Queued'}</span></div>
    {job?.blocker && job.blocker !== 'Order is on hold' && <span className="mt-1 flex min-w-0 items-center gap-1 text-[10px] font-semibold text-warning-ink" title={job.blocker}><AlertTriangle size={11} className="shrink-0" aria-hidden="true" /><span className="truncate">{job.blocker}</span></span>}
    <div className="mt-auto flex min-w-0 items-end justify-between gap-1.5 pt-1.5 text-[10px] tabular-nums"><span className="font-medium opacity-70">{step.hoursPerPiece ? `${normalizeDuration(step.hoursPerPiece)} hr` : '—'}</span>{job?.status === 'Running' && <WorkCountdown job={job} asOf={asOf} className="truncate font-bold" />}</div>
  </>
}

function RouteCell({ part, index, step, stepCount, canAdd, plan, people, job, draft, rowPending, locked, editDisabled, busy, onEdit, onMove }: { part: Part; index: number; step?: RouteStep; stepCount: number; canAdd: boolean; plan: MachinePlanView | null; people: Machinist[]; job?: PlannedJob; draft: boolean; rowPending: boolean; locked: boolean; editDisabled: boolean; busy: boolean; onEdit: () => void; onMove: (to: number) => void }) {
  const clickTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const drag = useDraggable({ id: `${part.id}:${index}`, disabled: !step || rowPending || locked || busy })
  const drop = useDroppable({ id: `${part.id}:${index}`, disabled: locked || busy })
  const setNode = (node: HTMLDivElement | null) => { drop.setNodeRef(node); drag.setNodeRef(node) }
  const state = cardState(step, job)
  const machine = plan?.shopMachines.find((item) => item.id === step?.machineId)
  const worker = people.find((item) => item.id === step?.machinistId)
  const canMove = !!step && !rowPending && !locked && !busy
  const canEdit = !busy && !editDisabled && (!!step || canAdd)
  useEffect(() => () => { if (clickTimer.current) clearTimeout(clickTimer.current) }, [])
  const click = (detail: number) => {
    if (!canEdit || drag.isDragging || detail > 1) return
    if (clickTimer.current) clearTimeout(clickTimer.current)
    clickTimer.current = setTimeout(() => { clickTimer.current = null; onEdit() }, 280)
  }
  return <div
    ref={setNode} data-operation-cell={`${part.id}:${index}`} data-step-id={step?.id} data-card-state={state}
    {...(step ? drag.attributes : {})} {...(canMove ? drag.listeners : {})}
    role="button" tabIndex={canEdit || canMove ? 0 : -1} aria-disabled={!canEdit}
    aria-label={step ? `Edit ${part.partNo} OP${index + 1}, ${job?.status ?? state}` : canAdd ? `Add operation to ${part.partNo} at OP${index + 1}` : `Unused OP${index + 1} slot`}
    aria-keyshortcuts={canMove ? 'Alt+ArrowLeft Alt+ArrowRight' : undefined}
    onMouseDownCapture={(event) => { if (event.detail >= 2 && clickTimer.current) { clearTimeout(clickTimer.current); clickTimer.current = null } }}
    onClick={(event) => click(event.detail)}
    onDoubleClick={() => { if (clickTimer.current) clearTimeout(clickTimer.current); clickTimer.current = null }}
    onKeyDown={(event) => { if ((event.key === 'Enter' || event.key === ' ') && canEdit) { event.preventDefault(); if (clickTimer.current) clearTimeout(clickTimer.current); onEdit() } else if (canMove && event.altKey && (event.key === 'ArrowLeft' || event.key === 'ArrowRight')) { event.preventDefault(); const target = index + (event.key === 'ArrowRight' ? 1 : -1); if (target >= 0 && target < stepCount) onMove(target) } }}
    className={`group relative flex min-h-[116px] min-w-0 flex-col overflow-hidden rounded-[13px] border px-3 py-2.5 text-left transition-[background-color,border-color,box-shadow,opacity,transform] duration-200 ease-out focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-line)] motion-reduce:transition-none ${step ? cardTone[state] : canAdd ? 'border-dashed border-accent/35 bg-accent-soft/30 text-accent' : 'border-transparent bg-surface-soft/25 text-muted'} ${draft ? 'ring-1 ring-accent/50' : ''} ${canEdit ? 'cursor-pointer hover:-translate-y-0.5 motion-reduce:hover:translate-y-0 hover:shadow-[0_12px_26px_-17px_#06132c88]' : 'cursor-default'} ${canMove ? 'touch-none active:cursor-grabbing' : ''} ${drop.isOver ? '!border-accent !ring-2 !ring-accent/35 before:absolute before:inset-y-3 before:-left-px before:w-1 before:rounded-full before:bg-accent' : ''} ${drag.isDragging ? 'opacity-30' : ''}`}
  >
    {step ? <CardFace step={step} machine={machine} worker={worker} state={state} job={job} asOf={plan?.asOf} /> : canAdd ? <span className="m-auto flex flex-col items-center gap-1.5 text-center"><span className="grid size-7 place-items-center rounded-full bg-accent text-white"><Plus size={15} aria-hidden="true" /></span><strong className="text-[11px] font-semibold">Add operation</strong></span> : null}
  </div>
}

function SaveReview({ rows, plan, people, busy, error, onSave, onClose }: { rows: { part: Part; before: RouteStep[]; after: RouteStep[] }[]; plan: MachinePlanView | null; people: Machinist[]; busy: boolean; error: string; onSave: () => void; onClose: () => void }) {
  const confirm = useRef<HTMLButtonElement>(null)
  const modal = useModal(onClose, busy, confirm)
  return <dialog {...modal} className={`${dialogClass} max-w-[660px] !overflow-hidden`} aria-label="Review operation changes"><div className="flex max-h-[calc(90dvh-2.5rem)] min-h-0 flex-col"><header className="flex shrink-0 items-start justify-between gap-3 border-b border-line pb-4"><div><h2 className="text-xl font-bold text-ink">Review operation changes</h2><p className="mt-1 text-sm text-muted">{rows.length} {rows.length === 1 ? 'part' : 'parts'} · The route, machine, machinist, and time will save together.</p></div><button type="button" className={tw('icon-button')} aria-label="Close review" onClick={onClose} disabled={busy}><X size={18} /></button></header><div className="min-h-0 flex-1 space-y-3 overflow-y-auto overflow-x-hidden py-4">{rows.map(({ part, before, after }) => { const withdrawal = qualityWithdrawal(part, before, after); return <section key={part.id} className={`rounded-xl p-3 ${withdrawal ? 'border border-warning-ink/40 bg-warning-soft/60' : 'bg-surface-soft'}`}><h3 className="text-sm font-bold text-ink">{part.partNo} · {part.partName}</h3>{withdrawal && <p role="note" className="mt-2 flex gap-2 text-xs font-semibold text-warning-ink"><AlertTriangle size={14} className="mt-px shrink-0" aria-hidden="true" />{withdrawal.text}</p>}<ol className="mt-2 space-y-1.5">{after.map((step, index) => <li key={step.id ?? index} className="flex flex-wrap justify-between gap-x-3 text-xs text-ink-soft"><strong className="text-ink">OP{index + 1} {step.type}</strong><span>{machineName(plan, step.machineId)} · {assignmentName(people, step.machinistId)} · {step.hoursPerPiece ? `${normalizeDuration(step.hoursPerPiece)} hr` : 'No time'} / part</span></li>)}</ol>{!after.length && <p className="mt-2 text-xs text-muted">All operations removed.</p>}</section> })}</div>{error && <p role="alert" className="mb-3 rounded-lg bg-danger-soft p-3 text-xs text-danger-ink">{error}</p>}<footer className="flex shrink-0 justify-end gap-2 border-t border-line pt-4"><button type="button" className={tw('button button-secondary')} onClick={onClose} disabled={busy}>Keep editing</button><button ref={confirm} type="button" className={tw('button button-primary')} onClick={onSave} disabled={busy}><Save size={15} />{busy ? 'Saving…' : 'Save changes'}</button></footer></div></dialog>
}

export function OperationPlanningPage() {
  const { state, drafts, setPatches, clearPatches, refresh, notify } = useDemo()
  const [plan, setPlan] = useState<MachinePlanView | null>(null)
  const [error, setError] = useState('')
  const [search, setSearch] = useState('')
  const [editor, setEditor] = useState<{ partId: string; index: number } | null>(null)
  const [review, setReview] = useState(false)
  const [busy, setBusy] = useState(false)
  const [history, setHistory] = useState(false)
  const [moving, setMoving] = useState<Record<string, RouteStep[]>>({})
  const [activeDrag, setActiveDrag] = useState<{ partId: string; index: number } | null>(null)
  const previousPositions = useRef(new Map<string, DOMRect>())
  const suppressClickUntil = useRef(0)
  const [params] = useSearchParams()
  const reducedMotion = typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
  const focusId = params.get('part')
  const order = state.selectedMachineCode
  const lock = orderLock(state.machines, order)
  const patches = drafts.Operations.patches
  useEffect(() => { let live = true; getMachinePlan().then((value) => { if (live) setPlan(value) }).catch((failure) => { if (live) setError(failure.message) }); return () => { live = false } }, [state.parts])
  const all = state.parts.filter((part) => part.machineCode === order && part.kind === 'MFG' && part.drawing && part.ppc.route === 'In-house')
  const routeFor = (part: Part) => moving[part.id] ?? patchRoute(part, plan, patches[part.id]?.route)
  const searched = all.filter((part) => `${part.partNo} ${part.partName} ${routeFor(part).map((step) => step.type).join(' ')}`.toLowerCase().includes(search.toLowerCase().trim()))
  const filterFields: FilterField<Part>[] = [
    { key: 'operation', label: 'Operation', values: (part) => routeFor(part).map((step) => step.type) },
    { key: 'machine', label: 'Machine', values: (part) => routeFor(part).map((step) => machineName(plan, step.machineId)) },
    { key: 'status', label: 'Work status', order: ['Active', 'On hold', 'Idle', 'Finished'], values: (part) => routeFor(part).map((step) => cardState(step, plan?.jobs.find((job) => job.partId === part.id && job.stepId === step.id))) },
  ]
  const filters = useListFilters(filterFields, searched)
  const filtered = filters.apply(searched)
  const paging = usePagination(filtered, `${order}:${search}:${JSON.stringify(filters.selected)}`)
  const rememberPositions = () => {
    previousPositions.current = new Map([...document.querySelectorAll<HTMLElement>('[data-step-id]')].filter((node) => node.dataset.stepId).map((node) => [node.dataset.stepId!, node.getBoundingClientRect()]))
  }
  useLayoutEffect(() => {
    if (!previousPositions.current.size) return
    if (!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
      for (const node of document.querySelectorAll<HTMLElement>('[data-step-id]')) {
        const before = previousPositions.current.get(node.dataset.stepId ?? '')
        if (!before) continue
        const now = node.getBoundingClientRect()
        const dx = before.left - now.left
        if (Math.abs(dx) > 1) node.animate?.([{ transform: `translateX(${dx}px)`, opacity: .72 }, { transform: 'translateX(0)', opacity: 1 }], { duration: 360, easing: 'cubic-bezier(.2,.8,.2,1)' })
      }
    }
    previousPositions.current.clear()
  }, [moving])
  const pending = all.filter((part) => typeof patches[part.id]?.route === 'string')
  const changed = pending.map((part) => ({ part, before: savedRoute(part, plan), after: routeFor(part) }))
  const editPart = editor && all.find((part) => part.id === editor.partId)
  const updateRoute = (part: Part, steps: RouteStep[]) => {
    const next = { ...patches }
    if (JSON.stringify(steps) === JSON.stringify(savedRoute(part, plan))) delete next[part.id]
    else next[part.id] = { route: JSON.stringify(steps) }
    setPatches('Operations', next)
    setEditor(null)
  }
  const payload = (part: Part, steps: RouteStep[]) => {
    const withdrawal = qualityWithdrawal(part, savedRoute(part, plan), steps)
    return { partId: part.id, partRevision: part.revision ?? 0, steps, ...(withdrawal ? { reinspect: { qualityRevision: withdrawal.qualityRevision } } : {}) }
  }
  const save = async () => {
    if (!plan || busy || !changed.length) return
    const issues = changed.flatMap(({ after }) => routeIssues(after))
    if (issues.length) { setError(issues[0]); return }
    setBusy(true); setError('')
    try {
      const result = await saveOperationSheet({ parts: changed.map(({ part, after }) => payload(part, after)) })
      setPlan(result.plan); clearPatches('Operations'); setReview(false); await refresh(); notify('success', 'Operation changes saved together with assignments.')
    } catch (failure) { setError(failure instanceof Error ? failure.message : 'Could not save operation changes. Refresh and review again.') }
    finally { setBusy(false) }
  }
  const move = async (part: Part, from: number, to: number) => {
    if (!plan || busy || patches[part.id] || Object.keys(moving).length || hasWorkHistory(part, state.machineJobs)) return
    const saved = savedRoute(part, plan), steps = moveRouteStep(saved, from, to)
    // Dropped on an empty slot or back in place: nothing to save.
    if (steps.every((step, index) => step.id === saved[index]?.id)) return
    rememberPositions(); setMoving({ [part.id]: steps }); setBusy(true); setError('')
    try {
      const result = await saveOperationSheet({ parts: [payload(part, steps)] })
      setPlan(result.plan); await refresh(); notify('success', `${part.partNo} operation sequence saved.`)
    } catch (failure) { rememberPositions(); setError(failure instanceof Error ? failure.message : 'Could not save the new sequence. The cards have returned to their saved positions.'); await refresh().catch(() => undefined) }
    finally { setMoving({}); setBusy(false) }
  }
  const sensors = useSensors(useSensor(MouseSensor, { activationConstraint: { delay: 360, tolerance: 7 }, bypassActivationConstraint: ({ event }) => (event as MouseEvent).detail >= 2 }), useSensor(TouchSensor, { activationConstraint: { delay: 380, tolerance: 9 } }))
  const started = (event: DragStartEvent) => {
    suppressClickUntil.current = Date.now() + 700
    const [partId, index] = String(event.active.id).split(':')
    setActiveDrag({ partId, index: Number(index) })
  }
  const dropped = (event: DragEndEvent) => {
    suppressClickUntil.current = Date.now() + 700
    setActiveDrag(null)
    if (!event.over) return
    const [sourcePart, sourceIndex] = String(event.active.id).split(':')
    const [targetPart, targetIndex] = String(event.over.id).split(':')
    if (sourcePart !== targetPart || sourceIndex === targetIndex) return
    const part = all.find((item) => item.id === sourcePart)
    if (part) void move(part, Number(sourceIndex), Number(targetIndex))
  }
  return <>
    <PageHeading eyebrow={`PPC / PLAN / ${orderLabel(order)}`} title="Operation planning" description="Plan each part across OP1–OP5. Select the operation, physical machine, machinist and time per part in one cell." aside={<Link to="/ppc/machines" className={tw('button button-secondary')}><ArrowUpRight size={15} /> Machine planning</Link>} />
    {error && <p role="alert" className="mb-4 rounded-xl bg-danger-soft p-3 text-sm text-danger-ink">{error}</p>}
    <section className={`${tw('surface table-surface')} min-w-0`} aria-label="Operation route sheet">
      <header className="border-b border-line bg-surface px-4 py-4 md:px-5"><div className="flex min-w-0 flex-col gap-3 lg:flex-row lg:items-center lg:justify-between"><div className="min-w-0"><div className="flex flex-wrap items-baseline gap-2"><h2 className="text-[19px] font-extrabold tracking-[-.03em] text-ink">Operation route sheet</h2><span className="rounded-full bg-surface-soft px-2 py-0.5 text-[11px] font-bold tabular-nums text-ink-soft">{filtered.length} parts</span></div><p className="mt-1 text-xs text-muted">Click to plan · double click or hold to move saved steps · started steps stay fixed · time is per part.</p></div><div className="flex min-w-0 flex-wrap items-center gap-2 lg:justify-end"><div className="min-w-[180px] flex-1 sm:w-[240px] sm:flex-none"><SearchBox value={search} onChange={setSearch} placeholder="Search part or operation" /></div><FiltersButton filters={filters} /><button type="button" className={tw('button button-secondary')} aria-pressed={history} onClick={() => setHistory((value) => !value)}><History size={15} /> History</button><button type="button" className={tw('button button-primary')} disabled={!pending.length || busy || !plan} onClick={() => { setError(''); setReview(true) }}><Save size={15} />Save changes{pending.length ? ` (${pending.length})` : ''}</button></div></div><div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-line/70 pt-2.5 text-[10px] font-semibold text-muted"><span className="uppercase tracking-[.12em]">Work states</span>{(['Idle', 'Active', 'On hold', 'Finished'] as const).map((state) => <span key={state} className="inline-flex items-center gap-1.5"><span className={`size-2 rounded-full ${state === 'Idle' ? 'bg-muted/50' : state === 'Active' ? 'bg-positive-ink' : state === 'On hold' ? 'bg-warning-ink' : 'bg-[#267352]'}`} />{state === 'Active' ? 'Running' : state === 'On hold' ? 'Paused / On hold' : state === 'Idle' ? 'Waiting' : state}</span>)}<span className="ml-auto hidden text-muted/80 md:inline">Alt + ← / → moves a focused saved card</span></div>{filters.active > 0 && <div className="mt-3"><FilterChips filters={filters} /></div>}</header>
      {lock && <p className="border-b border-line bg-warning-soft px-4 py-2 text-xs font-semibold text-warning-ink"><LockKeyhole size={13} className="mr-1 inline" />{lock.reason}</p>}
      <DndContext sensors={sensors} onDragStart={started} onDragCancel={() => { suppressClickUntil.current = Date.now() + 700; setActiveDrag(null) }} onDragEnd={dropped}>
        <ScrollableTable><table className="w-full min-w-[1165px] table-fixed border-separate border-spacing-0 text-left text-xs sm:min-w-[1240px]"><colgroup><col className="w-[165px] sm:w-[240px]" />{Array.from({ length: MAX_OPERATIONS }, (_, index) => <col key={index} className="w-[200px]" />)}</colgroup><thead><tr className="bg-surface-soft text-[11px] font-extrabold text-ink-soft"><th className="sticky left-0 z-20 border-b border-r border-line bg-surface-soft px-4 py-3">Part no. / part name</th>{Array.from({ length: MAX_OPERATIONS }, (_, index) => <th key={index} className="border-b border-r border-line px-2 py-3 text-center">OP{index + 1}</th>)}</tr></thead><tbody>{paging.rows.map((part) => {
          const steps = routeFor(part), isDraft = !!patches[part.id], partLocked = !!lock || hasWorkHistory(part, state.machineJobs)
          return <tr key={part.id} data-part-row={part.id} className={part.id === focusId ? 'bg-accent-soft/30' : 'bg-surface'}><th scope="row" className="sticky left-0 z-10 border-b border-r border-line bg-inherit px-4 py-2.5 align-top"><span className="block truncate text-[13px] font-extrabold text-ink" title={part.partNo}>{part.partNo}</span><span className="mt-1 block whitespace-normal break-words text-xs font-medium text-ink-soft">{part.partName}</span>{partLocked && <span className="mt-2 inline-flex items-center gap-1 text-[10px] font-semibold text-warning-ink"><LockKeyhole size={11} />Sequence locked by work history; waiting OPs can be reassigned or a next OP added</span>}{isDraft && <span className="mt-2 block text-[10px] font-bold text-accent">Unsaved changes</span>}</th>{Array.from({ length: MAX_OPERATIONS }, (_, index) => {
            const step = steps[index], job = step?.id ? plan?.jobs.find((item) => item.partId === part.id && item.stepId === step.id) : undefined
            return <td key={index} className="border-b border-r border-line p-1.5 align-top"><RouteCell part={part} index={index} step={step} stepCount={steps.length} canAdd={index === steps.length} plan={plan} people={state.machinists ?? []} job={job} draft={isDraft && JSON.stringify(step) !== JSON.stringify(savedRoute(part, plan)[index])} rowPending={isDraft} locked={partLocked} editDisabled={!!lock || assignmentFrozen(job)} busy={busy} onEdit={() => { if (Date.now() >= suppressClickUntil.current) setEditor({ partId: part.id, index }) }} onMove={(to) => void move(part, index, to)} /></td>
          })}</tr>
        })}</tbody></table>{!paging.rows.length && <div className="p-8 text-center text-sm text-muted">{all.length ? 'No parts match this search or filter.' : 'No in-house parts are ready for operation planning on this order.'}</div>}</ScrollableTable>
        <DragOverlay dropAnimation={reducedMotion ? null : { duration: 220, easing: 'cubic-bezier(.2,.8,.2,1)' }}>{activeDrag && (() => { const part = all.find((item) => item.id === activeDrag.partId); const step = part && routeFor(part)[activeDrag.index]; const job = step?.id ? plan?.jobs.find((item) => item.partId === part?.id && item.stepId === step.id) : undefined; if (!step) return null; return <div className={`route-card--lifted flex min-h-[116px] w-[188px] flex-col rounded-[13px] border px-3 py-2.5 shadow-[0_28px_60px_-22px_#06132cbb] ${cardTone[cardState(step, job)]}`}><CardFace step={step} machine={plan?.shopMachines.find((item) => item.id === step.machineId)} worker={state.machinists?.find((item) => item.id === step.machinistId)} state={cardState(step, job)} job={job} asOf={plan?.asOf} /></div> })()}</DragOverlay>
      </DndContext><Pagination {...paging} />
    </section>
    {history && <SheetHistoryPanel sheet="PPC" fields={(field) => /^Operation [1-5] (machine|operation|hr\/part)$/.test(field)} onJump={(id) => { const part = all.find((item) => item.id === id); if (part) { setSearch(part.partNo); setHistory(false) } }} onClose={() => setHistory(false)} />}
    {editPart && editor && plan && <CellEditor key={`${editor.partId}:${editor.index}`} part={editPart} index={editor.index} step={routeFor(editPart)[editor.index]} plan={plan} people={state.machinists ?? []} routeLocked={!!routeFor(editPart)[editor.index]?.id && hasWorkHistory(editPart, state.machineJobs)} onClose={() => setEditor(null)} onApply={(step) => { const steps = [...routeFor(editPart)]; if (step) steps[editor.index] = step; else steps.splice(editor.index, 1); updateRoute(editPart, steps) }} />}
    {review && <SaveReview rows={changed} plan={plan} people={state.machinists ?? []} busy={busy} error={error} onSave={() => void save()} onClose={() => setReview(false)} />}
  </>
}
