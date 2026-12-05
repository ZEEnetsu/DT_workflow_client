import { useEffect, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import { ArrowUpRight, CircleCheck, History, ListOrdered, TriangleAlert, UserRoundX } from 'lucide-react'
import { batchFileLabel } from '../../domain/batches'
import { orderLock } from '../../domain/model'
import { loadByMachinist, planRows, PLAN_STATUSES, rowLabel, type PlanRow, type PlanStatus } from '../../domain/operation-queue'
import { pinTo } from '../../domain/operation-queue-rules'
import { OPERATION_TYPES } from '../../domain/operations'
import { orderLabel } from '../../domain/orders'
import type { QueueItem } from '../../domain/types'
import { useListFilters, type FilterField } from '../../shared/components/Filters'
import { ListHeader } from '../../shared/components/ListHeader'
import { Pagination, usePagination } from '../../shared/components/Pagination'
import { PersistentMessage } from '../../shared/components/PersistentMessage'
import { ScrollableTable } from '../../shared/components/ScrollableTable'
import { PageHeading, SearchBox, StatCard, StatusBadge } from '../../shared/components/ui'
import { SheetHistoryPanel } from '../../shared/sheet/SheetHistory'
import { tw } from '../../shared/styles/classes'
import { useDemo } from '../../state/store'
import { changePlan, PlanConflict, type PlanAction } from './machinist-plan-api'
import { MoveToDialog } from './MoveToDialog'
import { QueueTable } from './QueueTable'

type PlanTab = 'all' | PlanStatus
const TABS: PlanTab[] = ['all', ...PLAN_STATUSES]
const UNASSIGNED = 'Unassigned'
const filterFields: FilterField<PlanRow>[] = [
  { key: 'machine', label: 'Machine', values: (row) => row.type, order: OPERATION_TYPES },
  { key: 'machinist', label: 'Machinist', values: (row) => row.machinist?.name ?? UNASSIGNED },
  { key: 'assembly', label: 'Assembly', values: (row) => row.part.assemblyName },
]
const isPlanField = (field: string) => /^Operation [1-5] (order|machinist|pin)$/.test(field)
const itemsOf = (rows: readonly PlanRow[]): QueueItem[] => rows.map((row) => ({ partId: row.partId, stepId: row.stepId, ...(row.pin ? { pin: row.pin } : {}), ...(row.machinistId ? { machinistId: row.machinistId } : {}) }))

/**
 * Plan stage: who does each operation of the batch's in-house parts, and in what order. One numbered list for the
 * batch; every move, pin and machinist choice saves at once and can be undone.
 */
export function MachinistPlanPage() {
  const { state, refresh, setOperationQueue } = useDemo()
  const [params] = useSearchParams()
  const code = state.selectedMachineCode
  const lock = orderLock(state.machines, code)
  const stored = state.operationQueues?.[code]
  // A change shows at once; the server's answer replaces it, or a refusal puts the list back.
  const [optimistic, setOptimistic] = useState<{ code: string; items: QueueItem[] } | null>(null)
  const shownState = optimistic?.code === code && stored ? { ...state, operationQueues: { ...state.operationQueues, [code]: { ...stored, items: optimistic.items } } } : state
  const all = planRows(shownState, code)
  const load = loadByMachinist(all)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [done, setDone] = useState<{ text: string; undo?: PlanAction[] } | null>(null)
  const [moving, setMoving] = useState<PlanRow | null>(null)
  const [tab, setTab] = useState<PlanTab>('all')
  const [search, setSearch] = useState('')
  const [history, setHistory] = useState(false)
  // A part opened from its drawer or the history, or the row just moved to another page.
  const [focus, setFocus] = useState<{ partId?: string; key?: string } | null>(() => params.get('part') ? { partId: params.get('part')! } : null)
  const focused = useRef<string | null>(null)

  const query = search.trim().toLowerCase()
  const searched = all.filter((row) => !query || [row.part.partNo, row.part.partName, row.part.assemblyName, row.type, row.machinist?.name, row.machinist?.code].join(' ').toLowerCase().includes(query))
  const filters = useListFilters(filterFields, searched)
  const base = filters.apply(searched)
  const counts = Object.fromEntries(TABS.map((key) => [key, key === 'all' ? base.length : base.filter((row) => row.status === key).length])) as Record<PlanTab, number>
  const visible = base.filter((row) => tab === 'all' || row.status === tab)
  const paging = usePagination(visible, `${code}|${tab}|${search}|${JSON.stringify(filters.selected)}`, 25)
  const narrowed = visible.length !== all.length
  const totals = { unassigned: all.filter((row) => row.status === 'Unassigned').length, ready: all.filter((row) => row.status === 'Ready').length, check: all.filter((row) => row.status === 'Check machinist').length }

  // Opening the page for a part (from its drawer or the history) shows that part's first operation.
  useEffect(() => {
    const wanted = focus?.key ?? focus?.partId
    if (!wanted || focused.current === `${code}:${wanted}`) return
    const index = visible.findIndex((row) => focus!.key ? row.key === focus!.key : row.partId === focus!.partId)
    if (index < 0) return
    focused.current = `${code}:${wanted}`
    paging.setPage(Math.floor(index / paging.size) + 1)
    const key = visible[index].key
    requestAnimationFrame(() => document.querySelector(`[data-plan-row=${JSON.stringify(key)}]`)?.scrollIntoView?.({ block: 'center' }))
  }, [focus, code, visible.length, paging.size])

  /** Sends one change (or an undo's few), showing it at once. A conflict reloads the plan first. */
  const send = async (actions: PlanAction[], preview: QueueItem[] | null, message: string, undo?: PlanAction[]) => {
    if (!stored || busy || lock) return
    setBusy(true)
    setError('')
    if (preview) setOptimistic({ code, items: preview })
    try {
      let revision = stored.revision
      let queue = stored
      for (const action of actions) { queue = await changePlan(code, revision, action); revision = queue.revision }
      setOperationQueue(code, queue)
      setDone({ text: message, undo })
    } catch (failure) {
      setDone(null)
      setError(failure instanceof Error ? failure.message : 'The plan could not be saved.')
      if (failure instanceof PlanConflict) await refresh().catch(() => undefined)
    } finally {
      setOptimistic(null)
      setBusy(false)
    }
  }

  const reorder = (updated: PlanRow[], key: string, from: number, to: number) => {
    const row = all.find((item) => item.key === key)
    if (!row) return
    void send([{ action: 'move', key, to: to + 1 }], itemsOf(updated), `${rowLabel(row)} moved from #${from + 1} to #${to + 1}.`, [{ action: 'move', key, to: from + 1 }])
  }
  const pin = (row: PlanRow, value: 'top' | 'bottom' | null) => {
    const result = pinTo(all, row.key, value)
    if (!result.entries) { setError(result.issue); return }
    const at = result.entries.findIndex((item) => item.key === row.key) + 1
    void send([{ action: 'pin', key: row.key, pin: value }], itemsOf(result.entries), value ? `${rowLabel(row)} pinned to the ${value} at #${at}.` : `${rowLabel(row)} unpinned, now #${at}.`, [{ action: 'pin', key: row.key, pin: row.pin ?? null }])
  }
  const assign = (row: PlanRow, machinistId: string | null) => {
    const person = state.machinists?.find((item) => item.id === machinistId)
    const preview = itemsOf(all.map((item) => item.key === row.key ? { ...item, machinistId: machinistId ?? undefined } : item))
    // Undo only to a choice the server still accepts: unassigned, or a machinist who still fits.
    const undo: PlanAction[] | undefined = !row.check ? [{ action: 'assign', key: row.key, machinistId: row.machinistId ?? null }] : undefined
    void send([{ action: 'assign', key: row.key, machinistId }], preview, person ? `${person.name} (${person.code}) will do ${rowLabel(row)}.` : `${rowLabel(row)} is unassigned.`, undo)
  }

  return <>
    <PageHeading eyebrow={`PPC / PLAN / ${orderLabel(code)}`} title="Machinist operation plan" aside={<Link to="/ppc/operations" className={tw('button button-secondary')}><ArrowUpRight size={15} /> Operation planning</Link>} />
    <div className={tw('stat-grid')}>
      <StatCard icon={<ListOrdered size={19} />} label="Operations" value={all.length} detail="In working order" tone="blue" />
      <StatCard icon={<UserRoundX size={19} />} label="Unassigned" value={totals.unassigned} detail="No machinist yet" tone="amber" />
      <StatCard icon={<CircleCheck size={19} />} label="Ready" value={totals.ready} detail="Machinist set, material in" tone="green" />
      <StatCard icon={<TriangleAlert size={19} />} label="Check machinist" value={totals.check} detail="Deleted or skill missing" tone={totals.check ? 'red' : undefined} />
    </div>
    <section className={tw('surface table-surface')}>
      <ListHeader title="Operation sequence" count={all.length}
        download={{ name: `Machinist plan ${batchFileLabel(state.machines, code)}`, blocked: busy ? 'Wait for the change to save' : undefined, prepareDownload: paging.prepareDownload, finishDownload: paging.finishDownload }}
        tabs={<div className={tw('segmented')} role="tablist" aria-label="Plan status">{TABS.map((key) => <button key={key} type="button" role="tab" aria-selected={tab === key} onClick={() => setTab(key)}>{key === 'all' ? 'All' : key}<span>{counts[key]}</span></button>)}</div>}
        search={<SearchBox value={search} onChange={setSearch} placeholder="Search part, machine or machinist" />}
        filters={filters}
        actions={<button type="button" className={tw('button button-secondary toolbar-button')} aria-pressed={history} onClick={() => setHistory((open) => !open)}><History size={15} /> Plan history</button>}
        meta={<><span><b>{visible.length}</b> of {all.length} operations{narrowed ? ' · numbers are for the whole batch' : ''}</span>{lock ? <StatusBadge tone={lock.held ? 'amber' : 'neutral'}>{lock.reason}</StatusBadge> : <span className="max-[640px]:hidden">{busy ? 'Saving…' : 'Drag ⋮⋮ or press Space on it to move · changes save at once'}</span>}</>}
      />
      {(error || done) && <div className="grid gap-2 border-b border-line px-5 py-3 max-[640px]:px-3">
        <PersistentMessage scope={`machinist-plan-${code}-error`} text={error} onDismiss={() => setError('')} />
        {done && !error && <PersistentMessage scope={`machinist-plan-${code}-done`} kind="success" text={done.text} onDismiss={() => setDone(null)}
          actionLabel={done.undo && !busy && !lock ? 'Undo' : undefined} onAction={done.undo ? () => void send(done.undo!, null, 'Undone.') : undefined} />}
      </div>}
      <ScrollableTable>
        {paging.rows.length ? <QueueTable rows={paging.rows} all={all} machinists={state.machinists ?? []} load={load} locked={lock?.reason ?? null} busy={busy} highlight={focus}
          onReorder={reorder} onPin={pin} onAssign={assign} onMoveTo={setMoving} />
          : <div className={tw('empty-table')}>{all.length
            ? <>No operations match. <button type="button" className={tw('text-link')} onClick={() => { setSearch(''); filters.clear(); setTab('all') }}>Show all</button></>
            : <>No operations to plan on this batch yet. Add them on <Link className={tw('text-link')} to="/ppc/operations">Operation planning</Link>.</>}</div>}
      </ScrollableTable>
      <Pagination {...paging} />
    </section>
    {history && <SheetHistoryPanel sheet="PPC" fields={isPlanField} onJump={(partId) => { setSearch(''); filters.clear(); setTab('all'); focused.current = null; setFocus({ partId }) }} onClose={() => setHistory(false)} />}
    {moving && <MoveToDialog row={all.find((row) => row.key === moving.key) ?? moving} all={all} pageSize={paging.size} onClose={() => setMoving(null)}
      onMove={(position) => { const row = all.find((item) => item.key === moving.key)!; setMoving(null); const entries = all.filter((item) => item.key !== row.key); entries.splice(position - 1, 0, row); reorder(entries, row.key, row.position - 1, position - 1); focused.current = null; setFocus({ key: row.key }) }} />}
  </>
}
