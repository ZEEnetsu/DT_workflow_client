import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import { DndContext, DragOverlay, MouseSensor, TouchSensor, useDraggable, useDroppable, useSensor, useSensors, type DragEndEvent, type DragStartEvent } from '@dnd-kit/core'
import { AlertTriangle, ArrowUpRight, GripVertical, History, LockKeyhole, Plus, RotateCcw, Save, Undo2, X } from 'lucide-react'
import { durationHours, formatDuration, hoursIssue, isQuickType, MAX_OPERATIONS, normalizeDuration, OPERATION_TYPES } from '../../domain/operations'
import { orderLock } from '../../domain/model'
import { orderLabel } from '../../domain/orders'
import type { Part } from '../../domain/types'
import { dialogClass, useModal } from '../../shared/components/Dialog'
import { Pagination, usePagination } from '../../shared/components/Pagination'
import { ScrollableTable } from '../../shared/components/ScrollableTable'
import { FilterChips, FiltersButton, useListFilters, type FilterField } from '../../shared/components/Filters'
import { BusyIcon, PageHeading, SearchBox, StatusBadge } from '../../shared/components/ui'
import { SheetHistoryPanel } from '../../shared/sheet/SheetHistory'
import { tw } from '../../shared/styles/classes'
import { useDemo, type PatchMap } from '../../state/store'
import { getMachinePlan, saveOperationSheet, type MachinePlanView, type PlannedJob } from './machine-plan-api'
import { batchHours, moveRouteStep, routeIssues, savedRoute, suggestMachine, type RouteStep } from './operation-route'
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
const stateWord = (job: PlannedJob | undefined, state: CardState) => job?.blocker === 'Order is on hold' ? 'On hold' : job?.status === 'Running' ? 'Running' : job?.status === 'Paused' ? 'Paused'
  : job?.status === 'Stopped' ? 'Stopped' : state === 'Finished' ? 'Finished' : job?.blocker ? 'Blocked' : 'Waiting'
const dotTone: Record<string, string> = { Running: 'bg-positive-ink', Paused: 'bg-warning-ink', 'On hold': 'bg-warning-ink', Stopped: 'bg-warning-ink', Finished: 'bg-white', Blocked: 'bg-danger-ink', Waiting: 'bg-muted/60' }

const patchRoute = (part: Part, plan: MachinePlanView | null, raw: unknown): RouteStep[] => {
  if (typeof raw !== 'string') return savedRoute(part, plan)
  try { const steps = JSON.parse(raw); return Array.isArray(steps) ? steps as RouteStep[] : savedRoute(part, plan) }
  catch { return savedRoute(part, plan) }
}
/** Work on a job has begun or ended: its machine stays as it is. */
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
const machineCode = (plan: MachinePlanView | null, id: string | null) => plan?.shopMachines.find((machine) => machine.id === id)?.code
/** Who runs a machine: its machinist from Machine settings. */
const runnerOf = (plan: MachinePlanView | null, id: string | null) => plan?.machines.find((machine) => machine.id === id)?.machinistName
const machineLabel = (plan: MachinePlanView | null, step: Pick<RouteStep, 'type' | 'machineId'>) => {
  const code = machineCode(plan, step.machineId)
  if (!code) return isQuickType(step.type) ? 'Any machine' : 'No machine'
  return isQuickType(step.type) ? `${code} · shared` : `${code} · ${runnerOf(plan, step.machineId) ?? 'no machinist'}`
}
/** A step's problems, shown beside its fields. */
function stepIssues(plan: MachinePlanView | null, step: RouteStep) {
  const machine = plan?.shopMachines.find((item) => item.id === step.machineId)
  return {
    hours: step.hoursPerPiece ? hoursIssue(step.hoursPerPiece) : undefined,
    machine: step.machineId && plan && (!machine || machine.status !== 'Active' || machine.type !== step.type) ? `Choose an active ${step.type} machine.` : undefined,
  }
}
const sameStep = (a?: RouteStep, b?: RouteStep) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null)

const control = 'h-9 w-full min-w-0 rounded-lg bg-input px-2 text-[12.5px] font-semibold text-ink outline outline-1 outline-line transition-[outline-color,box-shadow] focus:outline-accent focus:shadow-[0_0_0_3px_var(--accent-soft)] disabled:cursor-not-allowed disabled:opacity-60 aria-[invalid=true]:!outline-danger-ink aria-[invalid=true]:shadow-[0_0_0_2px_var(--danger-soft)]'
const miniLabel = 'mb-0.5 block text-[9.5px] font-extrabold uppercase tracking-[.12em] text-muted'
const fieldError = 'mt-1 block text-[10.5px] font-semibold leading-snug text-danger-ink'

/** Hours per part, kept locally while typed and written to the sheet when the field is left (or Enter). */
function TimeField({ id, value, disabled, pieces, invalid, onCommit }: { id: string; value: string; disabled: boolean; pieces: number; invalid?: string; onCommit: (value: string) => void }) {
  const [text, setText] = useState(value)
  const [editing, setEditing] = useState(false)
  useEffect(() => { if (!editing) setText(value) }, [value, editing])
  const issue = editing ? (text ? hoursIssue(text) : undefined) : invalid
  const hours = text && !hoursIssue(text) ? durationHours(text.trim()) : undefined
  const commit = () => { setEditing(false); const next = text.trim(); if (next !== value) onCommit(next && !hoursIssue(next) ? normalizeDuration(next) : next) }
  return <div>
    <label className={miniLabel} htmlFor={id}>Time / part</label>
    <div className="flex items-center gap-2">
      <div className="relative w-[84px] shrink-0"><input id={id} className={`${control} pr-7 tabular-nums`} value={text} disabled={disabled} inputMode="text" placeholder="1:30" autoComplete="off"
        aria-invalid={!!issue} aria-describedby={issue ? `${id}-error` : undefined}
        onFocus={() => setEditing(true)} onChange={(event) => setText(event.target.value)} onBlur={commit}
        onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); (event.target as HTMLInputElement).blur() } else if (event.key === 'Escape') { setText(value); setEditing(false) } }} />
        <span className="pointer-events-none absolute inset-y-0 right-2 flex items-center text-[10px] font-bold text-muted">hr</span></div>
      <span className="min-w-0 text-[10.5px] font-semibold leading-tight tabular-nums text-muted">{hours ? <>= <b className="text-ink">{formatDuration(hours * pieces)}</b><br />{pieces} pcs</> : `${pieces} pcs`}</span>
    </div>
    {issue && <span id={`${id}-error`} role="alert" className={fieldError}>{issue}</span>}
  </div>
}

/** The machine select: active machines of the operation's type, each with the machinist who runs it. */
function MachineField({ id, step, plan, disabled, invalid, onPick }: { id: string; step: RouteStep; plan: MachinePlanView | null; disabled: boolean; invalid?: string; onPick: (machineId: string | null) => void }) {
  const options = (plan?.shopMachines ?? []).filter((machine) => machine.type === step.type && (machine.status === 'Active' || machine.id === step.machineId))
  return <div>
    <label className={miniLabel} htmlFor={id}>Machine</label>
    <select id={id} className={control} value={step.machineId ?? ''} disabled={disabled} aria-invalid={!!invalid} aria-describedby={invalid ? `${id}-error` : undefined} onChange={(event) => onPick(event.target.value || null)}>
      <option value="">{isQuickType(step.type) ? 'Any machine (optional)' : options.length ? 'Choose a machine' : `No ${step.type} machine yet`}</option>
      {options.map((machine) => <option key={machine.id} value={machine.id}>{machineLabel(plan, { type: step.type, machineId: machine.id })}{machine.status !== 'Active' ? ' · out of service' : ''}</option>)}
    </select>
    {invalid && <span id={`${id}-error`} role="alert" className={fieldError}>{invalid}</span>}
  </div>
}

/** What a started or finished operation shows: its state, machine, who runs it and its time. */
function WorkFace({ step, plan, job, state }: { step: RouteStep; plan: MachinePlanView | null; job?: PlannedJob; state: CardState }) {
  return <>
    <strong className="mt-1 block truncate text-[14px] font-extrabold leading-tight tracking-[-.02em]">{step.type}</strong>
    <span className="mt-0.5 block truncate text-[12px] font-semibold" aria-label={`Machine ${machineCode(plan, step.machineId) ?? 'unassigned'}`}>{machineLabel(plan, step)}</span>
    {state === 'Finished' && job?.workedBy?.length ? <span className="mt-0.5 block truncate text-[10.5px] opacity-80">Worked by {job.workedBy.join(', ')}</span> : null}
    <div className="mt-auto flex min-w-0 items-end justify-between gap-1.5 pt-2 text-[10.5px] tabular-nums"><span className="font-medium opacity-75">{step.hoursPerPiece ? `${normalizeDuration(step.hoursPerPiece)} hr / part` : 'No time'}</span>{job?.status === 'Running' && <WorkCountdown job={job} asOf={plan?.asOf} className="truncate font-bold" />}</div>
  </>
}

interface CellProps {
  part: Part; index: number; step?: RouteStep; stepCount: number; plan: MachinePlanView | null; job?: PlannedJob
  /** The step differs from the saved one. */
  draft: boolean; rowPending: boolean; orderLocked: boolean; history: boolean; busy: boolean
  onChange: (step: RouteStep) => void; onRemove: () => void; onAdd: (type: string) => void; onMove: (to: number) => void
}

/** One OP cell, edited in place: operation, machine and time per part. Started work is shown, not edited. */
function OpCell({ part, index, step, stepCount, plan, job, draft, rowPending, orderLocked, history, busy, onChange, onRemove, onAdd, onMove }: CellProps) {
  const id = useId()
  // Edits wait for the machine plan: a route drafted without it would lose its saved machines.
  const waiting = busy || !plan
  const state = cardState(step, job)
  const frozen = !!step && (orderLocked || assignmentFrozen(job))
  // A saved step of a part with machine work history keeps its operation and time; its machine can change while it waits.
  const routeLocked = !!step?.id && history
  const canMove = !!step?.id && !rowPending && !history && !orderLocked && !busy && !!plan
  const drag = useDraggable({ id: `${part.id}:${index}`, disabled: !canMove })
  const drop = useDroppable({ id: `${part.id}:${index}`, disabled: orderLocked || busy || index >= stepCount })
  const setNode = (node: HTMLDivElement | null) => { drop.setNodeRef(node); drag.setNodeRef(node) }
  const op = `OP${index + 1}`
  const base = 'group relative flex min-h-[156px] min-w-0 flex-col rounded-[13px] border px-2.5 py-2 text-left transition-[background-color,border-color,box-shadow,opacity] duration-200 ease-out motion-reduce:transition-none'
  const over = drop.isOver ? '!border-accent !ring-2 !ring-accent/35' : ''
  if (!step) {
    const canAdd = index === stepCount && !orderLocked && stepCount < MAX_OPERATIONS
    if (!canAdd) return <div ref={setNode} data-operation-cell={`${part.id}:${index}`} data-card-state="Empty" aria-hidden="true" className={`${base} min-h-[156px] border-transparent bg-surface-soft/25 ${over}`} />
    return <div ref={setNode} data-operation-cell={`${part.id}:${index}`} data-card-state="Add" role="group" aria-label={`Add ${op} to ${part.partNo}`} className={`${base} items-stretch justify-center border-dashed border-accent/40 bg-accent-soft/25 text-accent focus-within:border-accent ${over}`}>
      <span className="mb-2 flex items-center justify-center gap-1.5 text-[11px] font-extrabold"><span className="grid size-6 place-items-center rounded-full bg-accent text-white"><Plus size={14} aria-hidden="true" /></span>Add operation</span>
      <label className="sr-only" htmlFor={`${id}-add`}>Add {op} operation to {part.partNo}</label>
      <select id={`${id}-add`} className={control} value="" disabled={waiting} onChange={(event) => { if (event.target.value) onAdd(event.target.value) }}>
        <option value="">Choose operation…</option>
        {OPERATION_TYPES.map((type) => <option key={type} value={type}>{type}{isQuickType(type) ? ' (quick)' : ''}</option>)}
      </select>
    </div>
  }
  const word = stateWord(job, state)
  const issues = stepIssues(plan, step)
  const head = <div className="mb-1.5 flex min-w-0 items-center gap-1.5">
    <span className="rounded-md bg-surface/70 px-1.5 py-0.5 text-[10.5px] font-extrabold tabular-nums text-ink ring-1 ring-line/70">{op}</span>
    <span className="inline-flex min-w-0 items-center gap-1 text-[10.5px] font-bold" title={job?.blocker}><i className={`size-1.5 shrink-0 rounded-full ${dotTone[word]}`} aria-hidden="true" /><span className="truncate">{word}</span></span>
    {draft && !frozen && <span className="ml-auto shrink-0 rounded bg-accent px-1 py-px text-[9px] font-extrabold uppercase tracking-wide text-white">{step.id ? 'Edited' : 'New'}</span>}
    <span className={`${draft && !frozen ? '' : 'ml-auto'} flex shrink-0 items-center`}>
      {canMove && <button type="button" ref={drag.setActivatorNodeRef} {...drag.listeners} {...drag.attributes} aria-roledescription="draggable operation" aria-label={`Move ${part.partNo} ${op}. Drag, or Alt+Left and Alt+Right`} title="Drag to move · Alt+← / Alt+→"
        className="grid size-6 cursor-grab touch-none place-items-center rounded-md text-muted hover:bg-surface-hover hover:text-ink focus-visible:outline-2 focus-visible:outline-[var(--focus-line)] active:cursor-grabbing"
        onKeyDown={(event) => { if (event.altKey && (event.key === 'ArrowLeft' || event.key === 'ArrowRight')) { event.preventDefault(); event.stopPropagation(); const target = index + (event.key === 'ArrowRight' ? 1 : -1); if (target >= 0 && target < stepCount) onMove(target) } }}><GripVertical size={14} aria-hidden="true" /></button>}
      {!frozen && !routeLocked && <button type="button" className="grid size-6 place-items-center rounded-md text-muted hover:bg-danger-soft hover:text-danger-ink focus-visible:outline-2 focus-visible:outline-[var(--focus-line)]" aria-label={`Remove ${op} from ${part.partNo}`} title="Remove operation" disabled={waiting} onClick={onRemove}><X size={14} aria-hidden="true" /></button>}
      {(frozen || routeLocked) && <LockKeyhole size={12} className="mx-1 opacity-60" aria-label="Locked by machine work" />}
    </span>
  </div>
  if (frozen) return <div ref={setNode} data-operation-cell={`${part.id}:${index}`} data-step-id={step.id} data-card-state={state} role="group" aria-label={`${part.partNo} ${op}, ${word}`} aria-disabled="true"
    className={`${base} ${cardTone[state]} ${over}`}>{head}<WorkFace step={step} plan={plan} job={job} state={state} /></div>
  return <div ref={setNode} data-operation-cell={`${part.id}:${index}`} data-step-id={step.id} data-card-state={state} role="group" aria-label={`${part.partNo} ${op}, ${word}`}
    className={`${base} ${cardTone[state]} gap-1.5 ${draft ? 'ring-2 ring-accent/45' : ''} ${over} ${drag.isDragging ? 'opacity-30' : ''}`}>
    {head}
    <div>
      <label className={miniLabel} htmlFor={`${id}-type`}>Operation</label>
      <select id={`${id}-type`} className={control} value={step.type} disabled={routeLocked || waiting} title={routeLocked ? 'Locked by machine work history' : undefined}
        onChange={(event) => { const type = event.target.value; if (type !== step.type) onChange({ ...(step.id ? { id: step.id } : {}), type, hoursPerPiece: '', machineId: suggestMachine(plan, type) }) }}>
        {OPERATION_TYPES.map((type) => <option key={type} value={type}>{type}{isQuickType(type) ? ' (quick)' : ''}</option>)}
      </select>
    </div>
    <MachineField id={`${id}-machine`} step={step} plan={plan} disabled={waiting} invalid={issues.machine} onPick={(machineId) => onChange({ ...step, machineId })} />
    <TimeField id={`${id}-time`} value={step.hoursPerPiece} disabled={routeLocked || waiting} pieces={part.quantity * (part.units ?? 1)} invalid={issues.hours} onCommit={(hoursPerPiece) => onChange({ ...step, hoursPerPiece })} />
    {job?.blocker && job.blocker !== 'Order is on hold' && <span className="flex min-w-0 items-center gap-1 text-[10.5px] font-semibold text-warning-ink" title={job.blocker}><AlertTriangle size={11} className="shrink-0" aria-hidden="true" /><span className="truncate">{job.blocker}</span></span>}
  </div>
}

function SaveReview({ rows, plan, busy, error, onSave, onClose }: { rows: { part: Part; before: RouteStep[]; after: RouteStep[] }[]; plan: MachinePlanView | null; busy: boolean; error: string; onSave: () => void; onClose: () => void }) {
  const confirm = useRef<HTMLButtonElement>(null)
  const modal = useModal(onClose, busy, confirm)
  const steps = rows.reduce((sum, row) => sum + row.after.filter((step, index) => !sameStep(step, row.before[index])).length + Math.max(0, row.before.length - row.after.length), 0)
  return <dialog {...modal} className={`${dialogClass} max-w-[660px] !overflow-hidden`} aria-label="Review operation changes"><div className="flex max-h-[calc(90dvh-2.5rem)] min-h-0 flex-col">
    <header className="flex shrink-0 items-start justify-between gap-3 border-b border-line pb-4"><div><p className="text-xs font-bold uppercase tracking-widest text-accent">Operation planning</p><h2 className="mt-1 text-xl font-bold text-ink">Review operation changes</h2><p className="mt-1 text-sm text-muted">{rows.length} {rows.length === 1 ? 'part' : 'parts'} · {steps} {steps === 1 ? 'operation' : 'operations'} changed. Operations, machines and times save together; each machine's machinist runs its work.</p></div><button type="button" className={tw('icon-button')} aria-label="Close review" onClick={onClose} disabled={busy}><X size={18} /></button></header>
    <div className="min-h-0 flex-1 space-y-3 overflow-y-auto overflow-x-hidden py-4">{rows.map(({ part, before, after }) => {
      const withdrawal = qualityWithdrawal(part, before, after), removed = before.filter((step) => !after.some((item) => item.id && item.id === step.id))
      return <section key={part.id} className={`rounded-xl p-3 ${withdrawal ? 'border border-warning-ink/40 bg-warning-soft/60' : 'bg-surface-soft'}`}>
        <h3 className="text-sm font-bold text-ink">{part.partNo} · {part.partName}</h3>
        {withdrawal && <p role="note" className="mt-2 flex gap-2 text-xs font-semibold text-warning-ink"><AlertTriangle size={14} className="mt-px shrink-0" aria-hidden="true" />{withdrawal.text}</p>}
        <ol className="mt-2 space-y-1.5">{after.map((step, index) => { const changed = !sameStep(step, before[index]); return <li key={step.id ?? `new-${index}`} className={`flex flex-wrap items-baseline justify-between gap-x-3 text-xs ${changed ? 'text-ink' : 'text-muted'}`}>
          <span className="flex items-baseline gap-1.5"><strong className="tabular-nums">OP{index + 1}</strong><span>{step.type}</span>{changed && <StatusBadge tone="blue">{step.id ? 'Changed' : 'New'}</StatusBadge>}</span>
          <span className="tabular-nums">{machineLabel(plan, step)} · {step.hoursPerPiece ? `${normalizeDuration(step.hoursPerPiece)} hr` : 'No time'} / part</span></li> })}</ol>
        {removed.map((step) => <p key={step.id} className="mt-1.5 text-xs text-danger-ink line-through">{step.type} · {machineLabel(plan, step)}</p>)}
        {!after.length && <p className="mt-2 text-xs text-muted">All operations removed.</p>}
      </section>
    })}</div>
    {error && <p role="alert" className="mb-3 rounded-lg bg-danger-soft p-3 text-xs text-danger-ink">{error}</p>}
    <footer className="flex shrink-0 justify-end gap-2 border-t border-line pt-4"><button type="button" className={tw('button button-secondary')} onClick={onClose} disabled={busy}>Keep editing</button><button ref={confirm} type="button" className={tw('button button-primary')} onClick={onSave} disabled={busy}><BusyIcon busy={busy} icon={Save} />{busy ? 'Saving…' : 'Save changes'}</button></footer>
  </div></dialog>
}

/**
 * PPC's operation planning: every in-house part of the order with its route of up to ten operations, edited in place.
 * Each operation is one cell (operation, machine and time per part); the machine's machinist runs it. Edits stay in
 * the sheet until Save, which shows one review; a saved operation can be dragged to another position at once.
 */
export function OperationPlanningPage() {
  const { state, drafts, setPatches, clearPatches, refresh, notify } = useDemo()
  const [plan, setPlan] = useState<MachinePlanView | null>(null)
  const [error, setError] = useState('')
  const [search, setSearch] = useState('')
  const [review, setReview] = useState(false)
  const [busy, setBusy] = useState(false)
  const [history, setHistory] = useState(false)
  const [moving, setMoving] = useState<Record<string, RouteStep[]>>({})
  const [activeDrag, setActiveDrag] = useState<{ partId: string; index: number } | null>(null)
  const [undo, setUndo] = useState<PatchMap[]>([])
  const previousPositions = useRef(new Map<string, DOMRect>())
  const [params] = useSearchParams()
  const reducedMotion = typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
  const focusId = params.get('part')
  const order = state.selectedMachineCode
  const lock = orderLock(state.machines, order)
  const patches = drafts.Operations.patches
  useEffect(() => { let live = true; getMachinePlan().then((value) => { if (live) setPlan(value) }).catch((failure) => { if (live) setError(failure.message) }); return () => { live = false } }, [state.parts])
  const all = state.parts.filter((part) => part.machineCode === order && part.kind === 'MFG' && part.drawing && part.ppc.route === 'In-house')
  const routeFor = (part: Part) => moving[part.id] ?? patchRoute(part, plan, patches[part.id]?.route)
  const jobOf = (part: Part, step?: RouteStep) => step?.id ? plan?.jobs.find((item) => item.partId === part.id && item.stepId === step.id) : undefined
  // Columns up to the longest route in the order plus its next free slot: at least OP1–OP5, at most OP10.
  const columns = Math.min(MAX_OPERATIONS, Math.max(5, ...all.map((part) => routeFor(part).length + 1)))
  const searched = all.filter((part) => `${part.partNo} ${part.partName} ${routeFor(part).map((step) => `${step.type} ${machineCode(plan, step.machineId) ?? ''}`).join(' ')}`.toLowerCase().includes(search.toLowerCase().trim()))
  const filterFields: FilterField<Part>[] = [
    { key: 'operation', label: 'Operation', values: (part) => routeFor(part).map((step) => step.type) },
    { key: 'machine', label: 'Machine', values: (part) => routeFor(part).map((step) => machineCode(plan, step.machineId) ?? 'Unassigned') },
    { key: 'status', label: 'Work status', order: ['Active', 'On hold', 'Idle', 'Finished'], values: (part) => routeFor(part).map((step) => cardState(step, jobOf(part, step))) },
  ]
  const filters = useListFilters(filterFields, searched)
  const filtered = filters.apply(searched)
  const paging = usePagination(filtered, `${order}:${search}:${JSON.stringify(filters.selected)}`)
  const rememberPositions = () => {
    previousPositions.current = new Map([...document.querySelectorAll<HTMLElement>('[data-step-id]')].filter((node) => node.dataset.stepId).map((node) => [node.dataset.stepId!, node.getBoundingClientRect()]))
  }
  useLayoutEffect(() => {
    if (!previousPositions.current.size) return
    if (!reducedMotion) {
      for (const node of document.querySelectorAll<HTMLElement>('[data-step-id]')) {
        const before = previousPositions.current.get(node.dataset.stepId ?? '')
        if (!before) continue
        const dx = before.left - node.getBoundingClientRect().left
        if (Math.abs(dx) > 1) node.animate?.([{ transform: `translateX(${dx}px)`, opacity: .72 }, { transform: 'translateX(0)', opacity: 1 }], { duration: 360, easing: 'cubic-bezier(.2,.8,.2,1)' })
      }
    }
    previousPositions.current.clear()
  }, [moving, reducedMotion])
  const pending = all.filter((part) => typeof patches[part.id]?.route === 'string')
  const changed = pending.map((part) => ({ part, before: savedRoute(part, plan), after: routeFor(part) }))
  const issueCount = changed.reduce((sum, { after }) => sum + after.filter((step) => { const issues = stepIssues(plan, step); return issues.hours || issues.machine }).length, 0)
  const updateRoute = (part: Part, steps: RouteStep[]) => {
    const next = { ...patches }
    if (JSON.stringify(steps) === JSON.stringify(savedRoute(part, plan))) delete next[part.id]
    else next[part.id] = { route: JSON.stringify(steps) }
    setUndo((stack) => [...stack.slice(-49), patches])
    setPatches('Operations', next)
  }
  const discard = () => { setUndo([]); clearPatches('Operations'); setError('') }
  const undoLast = () => { const last = undo.at(-1); if (!last) return; setUndo((stack) => stack.slice(0, -1)); setPatches('Operations', last) }
  const payload = (part: Part, steps: RouteStep[]) => {
    const withdrawal = qualityWithdrawal(part, savedRoute(part, plan), steps)
    return { partId: part.id, partRevision: part.revision ?? 0, steps: steps.map(({ id, type, hoursPerPiece, machineId }) => ({ ...(id ? { id } : {}), type, hoursPerPiece, machineId })), ...(withdrawal ? { reinspect: { qualityRevision: withdrawal.qualityRevision } } : {}) }
  }
  const openReview = () => {
    if (!pending.length || busy || !plan) return
    const issues = changed.flatMap(({ after }) => routeIssues(after))
    if (issueCount || issues.length) { setError(issues[0] ?? 'Fix the highlighted cells before saving.'); return }
    setError(''); setReview(true)
  }
  const reviewRef = useRef(openReview)
  reviewRef.current = openReview
  useEffect(() => {
    if (!pending.length) return
    const onKey = (event: KeyboardEvent) => { if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') { event.preventDefault(); reviewRef.current() } }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [pending.length > 0])
  const save = async () => {
    if (!plan || busy || !changed.length) return
    setBusy(true); setError('')
    try {
      const result = await saveOperationSheet({ parts: changed.map(({ part, after }) => payload(part, after)) })
      setPlan(result.plan); clearPatches('Operations'); setUndo([]); setReview(false); await refresh(); notify('success', 'Operation changes saved.')
    } catch (failure) { setError(failure instanceof Error ? failure.message : 'Could not save operation changes. Refresh and review again.') }
    finally { setBusy(false) }
  }
  const move = async (part: Part, from: number, to: number) => {
    if (!plan || busy || patches[part.id] || Object.keys(moving).length || hasWorkHistory(part, state.machineJobs)) return
    const saved = savedRoute(part, plan), steps = moveRouteStep(saved, from, to)
    // Dropped back in place: nothing to save.
    if (steps.every((step, index) => step.id === saved[index]?.id)) return
    rememberPositions(); setMoving({ [part.id]: steps }); setBusy(true); setError('')
    try {
      const result = await saveOperationSheet({ parts: [payload(part, steps)] })
      setPlan(result.plan); await refresh(); notify('success', `${part.partNo} operation sequence saved.`)
    } catch (failure) { rememberPositions(); setError(failure instanceof Error ? failure.message : 'Could not save the new sequence. The operations have returned to their saved positions.'); await refresh().catch(() => undefined) }
    finally { setMoving({}); setBusy(false) }
  }
  // Only the grip starts a drag, so a short move is enough; touch waits a moment so the sheet still scrolls.
  const sensors = useSensors(useSensor(MouseSensor, { activationConstraint: { distance: 5 } }), useSensor(TouchSensor, { activationConstraint: { delay: 220, tolerance: 8 } }))
  const started = (event: DragStartEvent) => { const [partId, index] = String(event.active.id).split(':'); setActiveDrag({ partId, index: Number(index) }) }
  const dropped = (event: DragEndEvent) => {
    setActiveDrag(null)
    if (!event.over) return
    const [sourcePart, sourceIndex] = String(event.active.id).split(':')
    const [targetPart, targetIndex] = String(event.over.id).split(':')
    if (sourcePart !== targetPart || sourceIndex === targetIndex) return
    const part = all.find((item) => item.id === sourcePart)
    if (part) void move(part, Number(sourceIndex), Number(targetIndex))
  }
  const dragged = activeDrag && all.find((item) => item.id === activeDrag.partId)
  const draggedStep = dragged ? routeFor(dragged)[activeDrag.index] : undefined
  return <>
    <PageHeading eyebrow={`PPC / PLAN / ${orderLabel(order)}`} title="Operation planning" aside={<Link to="/ppc/machines" className={tw('button button-secondary')}><ArrowUpRight size={15} /> Machine planning</Link>} />
    {error && <p role="alert" className="mb-4 rounded-xl bg-danger-soft p-3 text-sm text-danger-ink">{error}</p>}
    <section className={`${tw('surface table-surface')} min-w-0`} aria-label="Operation route sheet">
      <header className="border-b border-line bg-surface px-4 py-4 md:px-5">
        <div className="flex min-w-0 flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div className="min-w-0"><div className="flex flex-wrap items-baseline gap-2"><h2 className="text-[19px] font-extrabold tracking-[-.03em] text-ink">Operation route sheet</h2><span className="rounded-full bg-surface-soft px-2 py-0.5 text-[11px] font-bold tabular-nums text-ink-soft">{filtered.length} parts</span><span className="rounded-full bg-surface-soft px-2 py-0.5 text-[11px] font-bold text-ink-soft">Up to OP{MAX_OPERATIONS}</span></div></div>
          <div className="flex min-w-0 flex-wrap items-center gap-2 lg:justify-end">
            <div className="min-w-[180px] flex-1 sm:w-[240px] sm:flex-none"><SearchBox value={search} onChange={setSearch} placeholder="Search part, operation or machine" /></div>
            <FiltersButton filters={filters} />
            <button type="button" className={tw('button button-secondary')} aria-pressed={history} onClick={() => setHistory((value) => !value)}><History size={15} /> History</button>
            {pending.length > 0 && <div className={tw('sheet-save')} role="group" aria-label="Unsaved operation changes">
              <span className={tw('sheet-save-count')}><i aria-hidden="true" />{pending.length} {pending.length === 1 ? 'part' : 'parts'} unsaved</span>
              {issueCount > 0 && <StatusBadge tone="red">{issueCount} to fix</StatusBadge>}
              <button className={tw('sheet-save-ghost')} type="button" disabled={!undo.length || busy} onClick={undoLast} title="Undo the last edit"><Undo2 size={15} aria-hidden="true" /><span>Undo</span></button>
              <button className={tw('sheet-save-ghost')} type="button" disabled={busy} onClick={discard}><RotateCcw size={15} aria-hidden="true" /><span>Discard</span></button>
              <button className={tw('button button-primary')} type="button" disabled={busy || !plan || issueCount > 0} title={issueCount ? 'Fix the highlighted cells first' : 'Review and save (Ctrl+S)'} onClick={openReview}><BusyIcon busy={busy} icon={Save} />{`Save (${pending.length})`}</button>
            </div>}
          </div>
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-line/70 pt-2.5 text-[10px] font-semibold text-muted">
          <span className="uppercase tracking-[.12em]">Work states</span>
          {(['Waiting', 'Running', 'Paused', 'Blocked', 'Finished'] as const).map((word) => <span key={word} className="inline-flex items-center gap-1.5"><span className={`size-2 rounded-full ${word === 'Finished' ? 'bg-[#267352]' : dotTone[word]}`} />{word}</span>)}
          <span className="ml-auto hidden text-muted/80 md:inline">Edit in the cells · Save (Ctrl+S) reviews every change · drag ⠿ or Alt + ← / → moves a saved operation</span>
        </div>
        {filters.active > 0 && <div className="mt-3"><FilterChips filters={filters} /></div>}
      </header>
      {lock && <p className="border-b border-line bg-warning-soft px-4 py-2 text-xs font-semibold text-warning-ink"><LockKeyhole size={13} className="mr-1 inline" />{lock.reason}</p>}
      <DndContext sensors={sensors} onDragStart={started} onDragCancel={() => setActiveDrag(null)} onDragEnd={dropped}>
        <ScrollableTable><table className="w-full table-fixed border-separate border-spacing-0 text-left text-xs" style={{ minWidth: `${190 + columns * 214}px` }}>
          <colgroup><col className="w-[136px] sm:w-[220px]" />{Array.from({ length: columns }, (_, index) => <col key={index} className="w-[214px]" />)}</colgroup>
          <thead><tr className="bg-surface-soft text-[11px] font-extrabold text-ink-soft"><th className="sticky left-0 z-20 border-b border-r border-line bg-surface-soft px-3 py-3 sm:px-4">Part no. / part name</th>{Array.from({ length: columns }, (_, index) => <th key={index} className="border-b border-r border-line px-2 py-3 text-center">OP{index + 1}</th>)}</tr></thead>
          <tbody>{paging.rows.map((part) => {
            const steps = routeFor(part), saved = savedRoute(part, plan), isDraft = !!patches[part.id], worked = hasWorkHistory(part, state.machineJobs)
            const pieces = part.quantity * (part.units ?? 1)
            const total = steps.reduce((sum, step) => sum + (batchHours(part, step) ?? 0), 0), missing = steps.filter((step) => !step.hoursPerPiece).length
            const change = (index: number, step: RouteStep) => { const next = [...steps]; next[index] = step; updateRoute(part, next) }
            return <tr key={part.id} data-part-row={part.id} className={part.id === focusId ? 'bg-accent-soft/30' : 'bg-surface'}>
              <th scope="row" className="sticky left-0 z-10 border-b border-r border-line bg-inherit px-3 py-2.5 align-top font-normal sm:px-4">
                <span className="block truncate text-[13px] font-extrabold text-ink" title={part.partNo}>{part.partNo}</span>
                <span className="mt-1 block whitespace-normal break-words text-xs font-medium text-ink-soft">{part.partName}</span>
                <span className="mt-2 flex flex-wrap gap-1 text-[10.5px] font-bold tabular-nums text-muted"><span className="rounded bg-surface-soft px-1.5 py-0.5">{pieces} pcs</span><span className="rounded bg-surface-soft px-1.5 py-0.5">{steps.length} {steps.length === 1 ? 'OP' : 'OPs'}</span>{total > 0 && <span className="rounded bg-surface-soft px-1.5 py-0.5" title="Batch time of the operations with a time">{formatDuration(total)}</span>}{missing > 0 && <span className="rounded bg-warning-soft px-1.5 py-0.5 text-warning-ink">{missing} without time</span>}</span>
                {worked && <span className="mt-2 inline-flex items-start gap-1 text-[10px] font-semibold leading-snug text-warning-ink"><LockKeyhole size={11} className="mt-px shrink-0" />Sequence locked by work history; waiting OPs can change machine or a next OP be added</span>}
                {isDraft && <span className="mt-2 block text-[10px] font-bold text-accent">Unsaved changes</span>}
              </th>
              {Array.from({ length: columns }, (_, index) => {
                const step = steps[index]
                return <td key={index} className="border-b border-r border-line p-1.5 align-top"><OpCell part={part} index={index} step={step} stepCount={steps.length} plan={plan} job={jobOf(part, step)}
                  draft={!!step && !sameStep(step, saved[index])} rowPending={isDraft} orderLocked={!!lock} history={worked} busy={busy}
                  onChange={(next) => change(index, next)} onRemove={() => updateRoute(part, steps.filter((_, position) => position !== index))}
                  onAdd={(type) => updateRoute(part, [...steps, { type, hoursPerPiece: '', machineId: suggestMachine(plan, type) }])} onMove={(to) => void move(part, index, to)} /></td>
              })}
            </tr>
          })}</tbody>
        </table>{!paging.rows.length && <div className="p-8 text-center text-sm text-muted">{all.length ? 'No parts match this search or filter.' : 'No in-house parts are ready for operation planning on this order.'}</div>}</ScrollableTable>
        <DragOverlay dropAnimation={reducedMotion ? null : { duration: 220, easing: 'cubic-bezier(.2,.8,.2,1)' }}>{dragged && draggedStep && <div className={`route-card--lifted flex min-h-[120px] w-[200px] flex-col rounded-[13px] border px-3 py-2.5 shadow-[0_28px_60px_-22px_#06132cbb] ${cardTone[cardState(draggedStep, jobOf(dragged, draggedStep))]}`}><span className="text-[10.5px] font-extrabold">OP{activeDrag.index + 1}</span><WorkFace step={draggedStep} plan={plan} job={jobOf(dragged, draggedStep)} state={cardState(draggedStep, jobOf(dragged, draggedStep))} /></div>}</DragOverlay>
      </DndContext><Pagination {...paging} />
    </section>
    {history && <SheetHistoryPanel sheet="PPC" fields={(field) => /^Operation ([1-9]|10) (machine|operation|hr\/part)$/.test(field)} onJump={(id) => { const part = all.find((item) => item.id === id); if (part) { setSearch(part.partNo); setHistory(false) } }} onClose={() => setHistory(false)} />}
    {review && <SaveReview rows={changed} plan={plan} busy={busy} error={error} onSave={() => void save()} onClose={() => setReview(false)} />}
  </>
}
