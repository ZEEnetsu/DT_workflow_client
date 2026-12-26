import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router'
import { DndContext, DragOverlay, MouseSensor, TouchSensor, useDraggable, useDroppable, useSensor, useSensors, type DragEndEvent, type DragStartEvent } from '@dnd-kit/core'
import { I } from '../../shared/ui/icons'
import { durationHours, formatDuration, hoursIssue, isQuickType, MAX_OPERATIONS, normalizeDuration, OPERATION_TYPES } from '../../domain/operations'
import { groupPartsByAssembly } from '../../domain/grouping'
import { orderLock } from '../../domain/model'
import { assemblyLabel } from '../../domain/orders'
import type { MachineJob, Part } from '../../domain/types'
import { Pagination, usePagination } from '../../shared/components/Pagination'
import { useListFilters, type FilterField } from '../../shared/components/Filters'
import { StatusBadge } from '../../shared/components/ui'
import { StatusLine } from '../../shared/frame/page-frame'
import { useOnChange } from '../../shared/hooks/useOnChange'
import { SheetHistoryPanel } from '../../shared/sheet/SheetHistory'
import { tw } from '../../shared/styles/classes'
import { Button } from '../../shared/ui/Button'
import { CountTabs } from '../../shared/ui/CountTabs'
import { Message } from '../../shared/ui/Message'
import { PartCell } from '../../shared/ui/PartCell'
import { Select } from '../../shared/ui/Select'
import { SheetPage } from '../../shared/ui/SheetPage'
import { GroupRow, SheetState, SheetTable, useFolds } from '../../shared/ui/SheetTable'
import { SortHead, useSheetSort } from '../../shared/sheet/sort'
import { useDetailsBeside, useSideButton } from '../../shared/ui/SidePanel'
import { Mark, Note, type Signal } from '../../shared/ui/Status'
import { Window } from '../../shared/ui/Window'
import { useDemo, type PatchMap } from '../../state/store'
import { getMachinePlan, saveOperationSheet, type MachinePlanView, type PlannedJob } from './machine-plan-api'
import { batchHours, moveRouteStep, routeIssues, savedRoute, suggestMachine, type RouteStep } from './operation-route'
import { PartDrawer } from './PartDrawer'
import { WorkCountdown } from './WorkCountdown'

type CardState = 'Idle' | 'Active' | 'On hold' | 'Finished'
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
/** Each work state's shape and colour: a box is only coloured once work began or something waits for PPC. */
const WORD_SIGNAL: Record<string, Signal> = { Waiting: 'idle', Running: 'active', Paused: 'hold', 'On hold': 'hold', Stopped: 'hold', Finished: 'done', Blocked: 'todo' }
/** A blocked operation is PPC's next step (a machine, a time, material) unless its machine or machinist is gone: then it is a problem. */
const FAULT = /out of service|unavailable|no longer matches/
const signalOf = (word: string, job: PlannedJob | undefined): Signal => word === 'Blocked' && FAULT.test(job?.blocker ?? '') ? 'problem' : WORD_SIGNAL[word]
/** The operations as the lists show them: a quick operation says so on a second line, so the field keeps the name only. */
const operationOptions = OPERATION_TYPES.map((type) => <option key={type} value={type} data-note={isQuickType(type) ? 'Quick operation, any machine' : undefined}>{type}</option>)

/** The lists of the sheet, from each part's saved route: drafts never move a row while it is edited. */
type OpsTab = 'all' | 'plan' | 'ready' | 'work' | 'done'
const OPS_TABS: OpsTab[] = ['all', 'plan', 'ready', 'work', 'done']
const TAB_LABEL: Record<OpsTab, string> = { all: 'All', plan: 'To plan', ready: 'Planned', work: 'In work', done: 'Finished' }
/** To plan counts as the menu does: no operation yet, or one without a time. */
function routeStage(part: Part, jobs: Record<string, MachineJob> | undefined): Exclude<OpsTab, 'all'> {
  const steps = part.ppc.operations ?? []
  if (!steps.length || steps.some((step) => !step.hoursPerPiece)) return 'plan'
  const statuses = steps.map((step) => jobs?.[`${part.id}/${step.id}`]?.status ?? 'Queued')
  if (statuses.every((status) => status === 'Finished')) return 'done'
  return statuses.some((status) => status !== 'Queued') ? 'work' : 'ready'
}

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
const control = `${tw('field-control')} ui-op-control`

/** Hours per part, kept locally while typed and written to the sheet when the field is left (or Enter). Below it, the batch time it makes. */
function TimeField({ id, value, disabled, pieces, invalid, onCommit }: { id: string; value: string; disabled: boolean; pieces: number; invalid?: string; onCommit: (value: string) => void }) {
  const [text, setText] = useState(value)
  const [editing, setEditing] = useState(false)
  useEffect(() => { if (!editing) setText(value) }, [value, editing])
  const issue = editing ? (text ? hoursIssue(text) : undefined) : invalid
  const hours = text && !hoursIssue(text) ? durationHours(text.trim()) : undefined
  const commit = () => { setEditing(false); const next = text.trim(); if (next !== value) onCommit(next && !hoursIssue(next) ? normalizeDuration(next) : next) }
  return <div>
    <label htmlFor={id}>Time / part</label>
    <div className="ui-op-timerow">
      <span className="ui-op-hr"><input id={id} className={control} value={text} disabled={disabled} inputMode="text" placeholder="1:30" autoComplete="off"
        aria-invalid={!!issue} aria-describedby={issue ? `${id}-error` : `${id}-note`}
        onFocus={() => setEditing(true)} onChange={(event) => setText(event.target.value)} onBlur={commit}
        onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); (event.target as HTMLInputElement).blur() } else if (event.key === 'Escape') { setText(value); setEditing(false) } }} /><i aria-hidden="true">hr</i></span>
      <span id={`${id}-note`} className="ui-op-note">{hours ? <>= <b>{formatDuration(hours * pieces)}</b><br /></> : null}{pieces} pcs</span>
    </div>
    {issue && <span id={`${id}-error`} role="alert" className="ui-field-error mt-1">{issue}</span>}
  </div>
}

/** The machine select: active machines of the operation's type, each with the machinist who runs it. */
function MachineField({ id, step, plan, disabled, invalid, onPick }: { id: string; step: RouteStep; plan: MachinePlanView | null; disabled: boolean; invalid?: string; onPick: (machineId: string | null) => void }) {
  const options = (plan?.shopMachines ?? []).filter((machine) => machine.type === step.type && (machine.status === 'Active' || machine.id === step.machineId))
  return <div>
    <label htmlFor={id}>Machine</label>
    <Select id={id} className={control} value={step.machineId ?? ''} disabled={disabled} aria-invalid={!!invalid} aria-describedby={invalid ? `${id}-error` : undefined} onChange={(event) => onPick(event.target.value || null)}>
      <option value="">{isQuickType(step.type) ? 'Any machine (optional)' : options.length ? 'Choose a machine' : `No ${step.type} machine yet`}</option>
      {options.map((machine) => <option key={machine.id} value={machine.id}>{machineLabel(plan, { type: step.type, machineId: machine.id })}{machine.status !== 'Active' ? ' · out of service' : ''}</option>)}
    </Select>
    {invalid && <span id={`${id}-error`} role="alert" className="ui-field-error mt-1">{invalid}</span>}
  </div>
}

/** What a started or finished operation shows: its operation, machine, who ran it and its time. */
function WorkFace({ step, plan, job, state }: { step: RouteStep; plan: MachinePlanView | null; job?: PlannedJob; state: CardState }) {
  return <>
    <strong className="ui-op-name">{step.type}</strong>
    <span className="ui-op-line">{machineLabel(plan, step)}</span>
    {state === 'Finished' && job?.workedBy?.length ? <span className="ui-op-line" data-quiet="">Worked by {job.workedBy.join(', ')}</span> : null}
    <span className="ui-op-foot"><span>{step.hoursPerPiece ? `${normalizeDuration(step.hoursPerPiece)} hr / part` : 'No time'}</span>{job?.status === 'Running' && <WorkCountdown job={job} asOf={plan?.asOf} />}</span>
  </>
}

interface CellProps {
  part: Part; index: number; step?: RouteStep; stepCount: number; plan: MachinePlanView | null; job?: PlannedJob
  /** The step differs from the saved one. */
  draft: boolean; rowPending: boolean; orderLocked: boolean; history: boolean; busy: boolean
  onChange: (step: RouteStep) => void; onRemove: () => void; onAdd: (type: string) => void; onMove: (to: number) => void
}

/** One OP box, edited in place: operation, time per part and machine. Started work is shown, not edited. */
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
  const over = drop.isOver ? '' : undefined
  const cellId = `${part.id}:${index}`
  if (!step) {
    const canAdd = index === stepCount && !orderLocked && stepCount < MAX_OPERATIONS
    if (!canAdd) return <div ref={setNode} className="ui-op" data-empty="" data-operation-cell={cellId} data-card-state="Empty" aria-hidden="true" />
    return <div ref={setNode} className="ui-op" data-add="" data-over={over} data-operation-cell={cellId} data-card-state="Add" role="group" aria-label={`Add ${op} to ${part.partNo}`}>
      <span className="ui-op-add" aria-hidden="true"><I.plus size={15} />Add operation</span>
      <label className="sr-only" htmlFor={`${id}-add`}>Add {op} operation to {part.partNo}</label>
      <Select id={`${id}-add`} className={control} value="" disabled={waiting} onChange={(event) => { if (event.target.value) onAdd(event.target.value) }}>
        <option value="">Choose operation…</option>
        {operationOptions}
      </Select>
    </div>
  }
  const word = stateWord(job, state)
  const signal = signalOf(word, job)
  const issues = stepIssues(plan, step)
  const head = <div className="ui-op-top">
    <Mark signal={signal} /><b>{op}</b><span className="ui-op-state" title={job?.blocker}>{word}</span>
    {draft && !frozen && <span className="ui-op-new">{step.id ? 'Edited' : 'New'}</span>}
    <span className="ui-op-tools">
      {canMove && <button type="button" ref={drag.setActivatorNodeRef} {...drag.listeners} {...drag.attributes} aria-roledescription="draggable operation" aria-label={`Move ${part.partNo} ${op}. Drag, or Alt+Left and Alt+Right`} title="Drag to move · Alt+← / Alt+→"
        onKeyDown={(event) => { if (event.altKey && (event.key === 'ArrowLeft' || event.key === 'ArrowRight')) { event.preventDefault(); event.stopPropagation(); const target = index + (event.key === 'ArrowRight' ? 1 : -1); if (target >= 0 && target < stepCount) onMove(target) } }}><I.grip size={15} aria-hidden="true" /></button>}
      {!frozen && !routeLocked && <button type="button" data-remove="" aria-label={`Remove ${op} from ${part.partNo}`} title="Remove operation" disabled={waiting} onClick={onRemove}><I.x size={15} aria-hidden="true" /></button>}
      {(frozen || routeLocked) && <I.lock size={13} role="img" aria-label="Locked by machine work" />}
    </span>
  </div>
  const label = `${part.partNo} ${op}, ${word}`
  if (frozen) return <div ref={setNode} className="ui-op" data-s={signal} data-face="" data-over={over} data-operation-cell={cellId} data-step-id={step.id} data-card-state={state} role="group" aria-label={label} aria-disabled="true">
    {head}<WorkFace step={step} plan={plan} job={job} state={state} />
  </div>
  return <div ref={setNode} className="ui-op" data-s={signal} data-draft={draft ? '' : undefined} data-over={over} data-dragging={drag.isDragging ? '' : undefined}
    data-operation-cell={cellId} data-step-id={step.id} data-card-state={state} role="group" aria-label={label}>
    {head}
    <div>
      <label htmlFor={`${id}-type`}>Operation</label>
      <Select id={`${id}-type`} className={control} value={step.type} disabled={routeLocked || waiting} title={routeLocked ? 'Locked by machine work history' : undefined}
        onChange={(event) => { const type = event.target.value; if (type !== step.type) onChange({ ...(step.id ? { id: step.id } : {}), type, hoursPerPiece: '', machineId: suggestMachine(plan, type) }) }}>
        {operationOptions}
      </Select>
    </div>
    <MachineField id={`${id}-machine`} step={step} plan={plan} disabled={waiting} invalid={issues.machine} onPick={(machineId) => onChange({ ...step, machineId })} />
    <TimeField id={`${id}-time`} value={step.hoursPerPiece} disabled={routeLocked || waiting} pieces={part.quantity * (part.units ?? 1)} invalid={issues.hours} onCommit={(hoursPerPiece) => onChange({ ...step, hoursPerPiece })} />
    {job?.blocker && job.blocker !== 'Order is on hold' && <span className="ui-op-warn" title={job.blocker}><I.warn size={13} aria-hidden="true" /><span>{job.blocker}</span></span>}
  </div>
}

function SaveReview({ rows, plan, busy, error, onSave, onClose }: { rows: { part: Part; before: RouteStep[]; after: RouteStep[] }[]; plan: MachinePlanView | null; busy: boolean; error: string; onSave: () => void; onClose: () => void }) {
  const confirm = useRef<HTMLButtonElement>(null)
  const steps = rows.reduce((sum, row) => sum + row.after.filter((step, index) => !sameStep(step, row.before[index])).length + Math.max(0, row.before.length - row.after.length), 0)
  return <Window size="l" title="Review operation changes" line={`${rows.length} ${rows.length === 1 ? 'part' : 'parts'} · ${steps} ${steps === 1 ? 'operation' : 'operations'} changed. Operations, machines and times save together; each machine's machinist runs its work.`} closeLabel="Close review" busy={busy} initialFocus={confirm} onClose={onClose}
    actions={<><Button onClick={onClose} disabled={busy}>Keep editing</Button><Button ref={confirm} kind="main" busy={busy} busyLabel="Saving…" onClick={onSave}>Save changes</Button></>}>
    <ol className="ui-review">{rows.map(({ part, before, after }) => {
      const withdrawal = qualityWithdrawal(part, before, after), removed = before.filter((step) => !after.some((item) => item.id && item.id === step.id))
      return <li key={part.id}>
        <strong>{part.partNo}<small>{part.partName}</small></strong>
        <ul>
          {after.map((step, index) => { const changed = !sameStep(step, before[index]); return <li key={step.id ?? `new-${index}`} data-same={changed ? undefined : ''}>
            <span className="w-9 tabular-nums">OP{index + 1}</span>
            <span className="ui-change">{changed ? <b>{step.type}</b> : step.type}<span>{machineLabel(plan, step)} · {step.hoursPerPiece ? `${normalizeDuration(step.hoursPerPiece)} hr` : 'No time'} / part</span></span>
            {changed && <small className="text-small font-semibold text-accent-ink">{step.id ? 'Changed' : 'New'}</small>}
          </li> })}
          {removed.map((step) => <li key={step.id}><span className="w-9">Removed</span><span className="ui-change"><s>{step.type} · {machineLabel(plan, step)}</s></span></li>)}
          {!after.length && <li><span>All operations removed.</span></li>}
        </ul>
        {withdrawal && <Message signal="todo" live={false} className="mt-2">{withdrawal.text}</Message>}
      </li>
    })}</ol>
    {error && <Message>{error}</Message>}
  </Window>
}

/**
 * PPC's operation planning: every in-house part of the order with its route of up to ten operations, edited in place.
 * Each operation is one box (operation, time per part and machine); the machine's machinist runs it. Edits stay in
 * the sheet until Save, which shows one review; a saved operation can be dragged to another position at once.
 */
export function OperationPlanningPage() {
  const { state, drafts, setPatches, clearPatches, refresh, notify, loadedAt } = useDemo()
  const navigate = useNavigate()
  const [plan, setPlan] = useState<MachinePlanView | null>(null)
  const [error, setError] = useState('')
  const [search, setSearch] = useState('')
  const [tab, setTab] = useState<OpsTab>('all')
  const [review, setReview] = useState(false)
  const [busy, setBusy] = useState(false)
  const [history, setHistory] = useState(false)
  const [openPart, setOpenPart] = useState<string | null>(null)
  const [moving, setMoving] = useState<Record<string, RouteStep[]>>({})
  const [activeDrag, setActiveDrag] = useState<{ partId: string; index: number } | null>(null)
  const [undo, setUndo] = useState<PatchMap[]>([])
  const previousPositions = useRef(new Map<string, DOMRect>())
  const beside = useDetailsBeside()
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
  const base = filters.apply(searched)
  const stageOf = (part: Part) => routeStage(part, state.machineJobs)
  const counts = Object.fromEntries(OPS_TABS.map((key) => [key, key === 'all' ? base.length : base.filter((part) => stageOf(part) === key).length])) as Record<OpsTab, number>
  // Part sorts by part number, an OP column by its operation and machine. Sorted, the sheet is one list.
  const sort = useSheetSort<Part>({
    part: { value: (part) => part.partNo },
    ...Object.fromEntries(Array.from({ length: columns }, (_, index) => [`op${index + 1}`, { value: (part: Part) => { const step = routeFor(part)[index]; return step ? `${step.type} · ${machineCode(plan, step.machineId) ?? 'Unassigned'}` : undefined } }])),
  })
  const sorted = !!sort.by
  const visible = sort.apply(tab === 'all' ? base : base.filter((part) => stageOf(part) === tab))
  const paging = usePagination(visible, `${order}:${tab}:${search}:${JSON.stringify(filters.selected)}:${JSON.stringify(sort.by)}`)
  const folds = useFolds(sorted)
  useOnChange([order], () => { filters.clear(); setOpenPart(null) })
  const groups = sorted ? [{ key: '', code: '', name: '', parts: paging.rows }] : groupPartsByAssembly(paging.rows)
  const sizeOf = new Map(groupPartsByAssembly(visible).map((group) => [group.key, group.parts.length]))
  const showAll = () => { setSearch(''); filters.clear(); setTab('all') }

  // The part's details: a press on its name opens them; beside the sheet they follow the row in use.
  const shown = all.find((part) => part.id === openPart)
  const lastOpen = useRef(openPart)
  if (openPart) lastOpen.current = openPart
  const follow = (id: string) => { if (beside && openPart && openPart !== id) setOpenPart(id) }
  useSideButton('part details', visible.length ? () => setOpenPart((visible.find((part) => part.id === lastOpen.current) ?? visible[0]).id) : undefined)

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
  const draggedJob = dragged && draggedStep ? jobOf(dragged, draggedStep) : undefined
  const draggedState = cardState(draggedStep, draggedJob)

  return <>
    <SheetPage
      title="Operation planning"
      line={!lock && <span className="max-[640px]:hidden">Edit in the boxes, then Save (Ctrl+S) to review · drag ⠿ or Alt+← / → moves a saved operation at once</span>}
      notices={<>
        {lock && <Note signal={lock.held ? 'hold' : 'done'}>{lock.reason}</Note>}
        {error && <Message closeLabel="Dismiss error" onClose={() => setError('')}>{error}</Message>}
      </>}
      tabs={<CountTabs label="Operation lists" value={tab} onChange={setTab} tabs={OPS_TABS.map((key) => ({ key, label: TAB_LABEL[key], count: counts[key], signal: key === 'plan' && !lock && counts.plan > 0 ? 'todo' as const : undefined }))} />}
      search={{ value: search, onChange: setSearch, placeholder: 'Search part or machine' }}
      filters={filters}
      more={[
        { label: 'Sheet history', icon: I.history, onSelect: () => { setOpenPart(null); setHistory(true) } },
        { label: 'Machine planning', icon: I.cog, onSelect: () => navigate('/ppc/machines') },
      ]}
      loadedAt={loadedAt}
    >
      <DndContext sensors={sensors} onDragStart={started} onDragCancel={() => setActiveDrag(null)} onDragEnd={dropped}>
        <SheetTable className="ui-ops" aria-label="Operation route sheet" width={216 + columns * 212} style={{ tableLayout: 'fixed' }}
          state={!visible.length && <SheetState noun="parts" filtered={all.length > 0} onShowAll={showAll} title="No in-house parts yet">
            No in-house parts are ready for operation planning on this order.
          </SheetState>}>
          <colgroup><col />{Array.from({ length: columns }, (_, index) => <col key={index} style={{ width: 212 }} />)}</colgroup>
          <thead><tr>
            <SortHead sort={sort} name="part" label="Part" className="ui-part-col" />
            {Array.from({ length: columns }, (_, index) => <SortHead key={index} sort={sort} name={`op${index + 1}`} label={`OP${index + 1}`} title="By operation, then machine" className="ui-op-cell" />)}
          </tr></thead>
          <tbody>{groups.flatMap((group) => [
            ...sorted ? [] : [<GroupRow key={`assembly-${group.key}`} columns={columns + 1} name={group.name} open={folds.isOpen(group.key)} onToggle={() => folds.toggle(group.key)}
              note={`${assemblyLabel(order, group.code)}, ${sizeOf.get(group.key)} ${sizeOf.get(group.key) === 1 ? 'part' : 'parts'}`} />],
            ...(folds.isOpen(group.key) ? group.parts : []).map((part) => {
              const steps = routeFor(part), saved = savedRoute(part, plan), isDraft = !!patches[part.id], worked = hasWorkHistory(part, state.machineJobs)
              const pieces = part.quantity * (part.units ?? 1)
              const total = steps.reduce((sum, step) => sum + (batchHours(part, step) ?? 0), 0), missing = steps.filter((step) => !step.hoursPerPiece).length
              const change = (index: number, step: RouteStep) => { const next = [...steps]; next[index] = step; updateRoute(part, next) }
              const open = part.id === openPart || (!openPart && part.id === focusId)
              return <tr key={part.id} className={tw(`part-row ${open ? 'selected-row' : ''}`)} data-selected={open ? 'true' : 'false'} data-part-row={part.id} onClick={() => follow(part.id)}>
                <td className="ui-part-col">
                  <PartCell part={part} assembly={sorted} onOpen={() => setOpenPart(part.id)} />
                  <span className="ui-ops-facts">{pieces} pcs · {steps.length} {steps.length === 1 ? 'OP' : 'OPs'}{total > 0 && <span title="Batch time of the operations with a time"> · {formatDuration(total)}</span>}{missing > 0 && <> · <b>{missing} without time</b></>}</span>
                  {worked && <span className="ui-ops-lock"><I.lock size={12} aria-hidden="true" />Sequence locked by work history; waiting OPs can change machine or a next OP be added</span>}
                  {isDraft && <span className="ui-ops-draft">Unsaved changes</span>}
                </td>
                {Array.from({ length: columns }, (_, index) => {
                  const step = steps[index]
                  return <td key={index} className="ui-op-cell"><OpCell part={part} index={index} step={step} stepCount={steps.length} plan={plan} job={jobOf(part, step)}
                    draft={!!step && !sameStep(step, saved[index])} rowPending={isDraft} orderLocked={!!lock} history={worked} busy={busy}
                    onChange={(next) => change(index, next)} onRemove={() => updateRoute(part, steps.filter((_, position) => position !== index))}
                    onAdd={(type) => updateRoute(part, [...steps, { type, hoursPerPiece: '', machineId: suggestMachine(plan, type) }])} onMove={(to) => void move(part, index, to)} /></td>
                })}
              </tr>
            }),
          ])}</tbody>
        </SheetTable>
        <DragOverlay dropAnimation={reducedMotion ? null : { duration: 220, easing: 'cubic-bezier(.2,.8,.2,1)' }}>{dragged && draggedStep && <div className="ui-op route-card--lifted" data-s={signalOf(stateWord(draggedJob, draggedState), draggedJob)} data-face="">
          <div className="ui-op-top"><Mark signal={signalOf(stateWord(draggedJob, draggedState), draggedJob)} /><b>OP{activeDrag.index + 1}</b></div>
          <WorkFace step={draggedStep} plan={plan} job={draggedJob} state={draggedState} />
        </div>}</DragOverlay>
      </DndContext>
    </SheetPage>
    <Pagination {...paging} noun="parts" />
    {pending.length > 0 && <StatusLine side="end"><div className={tw('sheet-save')} role="group" aria-label="Unsaved operation changes">
      <span className={tw('sheet-save-count')}><i aria-hidden="true" />{pending.length} {pending.length === 1 ? 'part' : 'parts'} unsaved</span>
      {issueCount > 0 && <StatusBadge tone="red">{issueCount} to fix</StatusBadge>}
      <button className={tw('sheet-save-ghost')} type="button" disabled={!undo.length || busy} onClick={undoLast} title="Undo the last edit"><I.back size={15} aria-hidden="true" /><span>Undo</span></button>
      <button className={tw('sheet-save-ghost')} type="button" disabled={busy} onClick={discard}><I.back size={15} aria-hidden="true" /><span>Discard</span></button>
      <Button kind="main" icon={I.save} busy={busy} busyLabel="Saving…" disabled={!plan || issueCount > 0} title={issueCount ? 'Fix the highlighted cells first' : 'Review and save (Ctrl+S)'} onClick={openReview}>{`Save (${pending.length})`}</Button>
    </div></StatusLine>}
    {shown && <PartDrawer key={shown.id} part={shown} onClose={() => setOpenPart(null)} />}
    {history && <SheetHistoryPanel sheet="PPC" fields={(field) => /^Operation ([1-9]|10) (machine|operation|hr\/part)$/.test(field)} onJump={(id) => { const part = all.find((item) => item.id === id); if (part) { setSearch(part.partNo); setTab('all'); setHistory(false) } }} onClose={() => setHistory(false)} />}
    {review && <SaveReview rows={changed} plan={plan} busy={busy} error={error} onSave={() => void save()} onClose={() => setReview(false)} />}
  </>
}
