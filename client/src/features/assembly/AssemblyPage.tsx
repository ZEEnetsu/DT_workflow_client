import { useEffect, useMemo, useRef, useState } from 'react'
import { Boxes, CircleCheckBig, Hammer, PackageCheck, RefreshCw, Stamp, TriangleAlert, X } from 'lucide-react'
import { ASSEMBLY_STATUSES, assemblyKpis, WITH_ISSUE, type KitSegment } from '../../domain/assembly'
import { assemblyLabel } from '../../domain/orders'
import { batchFileLabel } from '../../domain/batches'
import type { AssemblyBoard, AssemblyBoardAssembly, AssemblyBoardPart, AssemblyCell } from '../../domain/types'
import { AssemblyRequestError, changeBuild, getAssemblyBoard, raiseIssue } from '../../lib/assembly-api'
import { useListFilters, type FilterField } from '../../shared/components/Filters'
import { ListHeader } from '../../shared/components/ListHeader'
import { Pagination, usePagination } from '../../shared/components/Pagination'
import { PageHeading, SearchBox, StatCard } from '../../shared/components/ui'
import { useLiveQuery } from '../../shared/hooks/useLiveQuery'
import { tw } from '../../shared/styles/classes'
import { useAuth } from '../../state/auth'
import { BuildConfirmDialog, BuildMatrix, type BuildAction } from './BuildMatrix'
import { KitDrawer } from './KitDrawer'
import { SEGMENT_CLASS } from './kit'
import { OrderSwitcher, type OrderSummary } from './OrderSwitcher'
import { usePickedBatch } from '../../shared/hooks/usePickedBatch'

const LEGEND: { key: KitSegment; label: string }[] = [
  { key: 'ok', label: 'OK' }, { key: 'awaiting', label: 'Awaiting inspection' }, { key: 'issue', label: 'Issue raised' }, { key: 'rework', label: 'In rework' },
  { key: 'rejected', label: 'Rejected · awaiting PPC' }, { key: 'reordered', label: 'Re-ordered' }, { key: 'notDelivered', label: 'Not received' }, { key: 'inHouse', label: 'In-house' },
  { key: 'changed', label: 'Quantity changed' },
]
const DONE: Record<BuildAction, string> = { start: 'Build started', complete: 'Assembly completed' }
const ORDER_KEY = 'dt.assembly.order.v1'
const remembered = () => { try { return window.localStorage.getItem(ORDER_KEY) ?? '' } catch { return '' } }
const remember = (code: string) => { try { window.localStorage.setItem(ORDER_KEY, code) } catch { /* Browser storage is optional. */ } }

const statusFilter: FilterField<AssemblyBoardAssembly>[] = [
  { key: 'status', label: 'Status', values: (assembly) => assembly.issue ? [assembly.status, WITH_ISSUE] : assembly.status, order: [...ASSEMBLY_STATUSES, WITH_ISSUE] },
]
const matches = (assembly: AssemblyBoardAssembly, query: string) => !query
  || `${assemblyLabel(assembly.machineCode, assembly.code)} ${assembly.name} ${assembly.parts.map((part) => `${part.partNo} ${part.partName}`).join(' ')}`.toLowerCase().includes(query)

/** Each active order as a batch (newest first, as the server sends them), with what its machines can do now. */
function orderSummaries(board: AssemblyBoard): OrderSummary[] {
  return board.machines.map(({ serials, ...order }) => {
    const cells = board.assemblies.filter((assembly) => assembly.machineCode === order.code).flatMap((assembly) => assembly.serials)
    return {
      ...order, machines: serials.length, builds: cells.length,
      free: board.assemblies.filter((assembly) => assembly.machineCode === order.code).reduce((sum, assembly) => sum + assembly.free, 0),
      building: cells.filter((cell) => cell.status === 'In build').length, built: cells.filter((cell) => cell.status === 'Completed').length,
    }
  })
}

/**
 * Assembly's build board, one order at a time: the order's machines build every assembly in parallel
 * from one pool of OK pieces. KPIs count machine builds; the matrix has assemblies down the side and
 * machines across. A row opens its kit; a cell starts or completes that machine's build.
 */
export function AssemblyPage() {
  const { has } = useAuth()
  const canWrite = has('assembly:write')
  const [drawerBusy, setDrawerBusy] = useState(false)
  const [building, setBuilding] = useState<{ key: string; serial: number; action: BuildAction } | null>(null)
  const board = useLiveQuery(getAssemblyBoard, { busy: drawerBusy || !!building })
  const [search, setSearch] = useState('')
  const [openKey, setOpenKey] = useState<string | null>(null)
  const [flash, setFlash] = useState('')
  const [orderCode, setOrderCode] = useState(remembered)
  // Why an assembly left the board while its confirm or kit was open; the server's refusal when there was one.
  const [gone, setGone] = useState('')
  const refusal = useRef<{ key: string; message: string } | null>(null)
  const data = board.data
  const orders = useMemo(() => data ? orderSummaries(data) : [], [data])
  const order = orders.find((item) => item.code === orderCode) ?? orders[0]
  const batch = data?.machines.find((item) => item.code === order?.code)
  const machines = batch?.serials ?? []
  // An order on hold stays on the board read-only until the Director resumes it.
  const held = batch?.status === 'On hold' ? batch.hold?.reason ?? '' : undefined
  const canBuild = canWrite && held === undefined
  const all = useMemo(() => data?.assemblies ?? [], [data])
  const assemblies = useMemo(() => all.filter((assembly) => assembly.machineCode === order?.code), [all, order?.code])
  const query = search.trim().toLowerCase()
  const searched = useMemo(() => assemblies.filter((assembly) => matches(assembly, query)), [assemblies, query])
  const filters = useListFilters(statusFilter, searched)
  const visible = filters.apply(searched)
  const narrowed = !!query || filters.active > 0
  const kpis = assemblyKpis(assemblies)
  const selected = all.find((assembly) => assembly.key === openKey)
  const target = building && all.find((assembly) => assembly.key === building.key)
  const targetCell = target && building ? target.serials.find((cell) => cell.serial === building.serial) : undefined

  useEffect(() => {
    if (!flash) return
    const timer = window.setTimeout(() => setFlash(''), 6000)
    return () => window.clearTimeout(timer)
  }, [flash])

  // An assembly can leave the board while its confirm or kit is open (its order was completed, say). Close them,
  // so live refresh resumes, and tell the page why.
  useEffect(() => {
    const onBoard = (key: string) => all.some((assembly) => assembly.key === key)
    const left = building && !onBoard(building.key) ? building.key : openKey && !onBoard(openKey) ? openKey : null
    if (!left) return
    if (building?.key === left) setBuilding(null)
    if (openKey === left) { setOpenKey(null); setDrawerBusy(false) }
    const [code, assemblyCode] = left.split(':')
    const label = `Assembly ${assemblyLabel(code, assemblyCode)}`
    setGone(refusal.current?.key === left ? `${label} · ${refusal.current.message}` : `${label} is no longer on the board.`)
    refusal.current = null
  }, [all, building, openKey])

  const chooseOrder = (code: string) => { setOrderCode(code); remember(code); setSearch(''); filters.clear() }
  // A batch picked on "View all batches" comes back here.
  usePickedBatch(chooseOrder)
  const replaceAssembly = (next: AssemblyBoardAssembly) =>
    board.replace((current) => ({ ...current, assemblies: current.assemblies.map((item) => item.key === next.key ? next : item) }))
  // A refused change means the board moved on (another user, Quality, a completed order): load where it stands now.
  const reloadOnConflict = (failure: unknown, key: string) => {
    if (!(failure instanceof AssemblyRequestError) || failure.status !== 409) return
    refusal.current = { key, message: failure.message }
    void board.refresh()
  }

  const runBuild = async (assembly: AssemblyBoardAssembly, cell: AssemblyCell, action: BuildAction) => {
    try {
      const { assembly: next } = await changeBuild(assembly.machineCode, assembly.code, cell.serial, { action, revision: cell.revision })
      replaceAssembly(next)
      setFlash(`${DONE[action]} · ${cell.name} · ${assemblyLabel(next.machineCode, next.code)} ${next.name}`)
    } catch (failure) { reloadOnConflict(failure, assembly.key); throw failure }
  }
  const submitIssue = async (assembly: AssemblyBoardAssembly, part: AssemblyBoardPart, input: { pieces: number; remark: string; serial?: number }) => {
    try {
      const { assembly: next } = await raiseIssue(part.id, { qualityRevision: part.qualityRevision, ...input })
      replaceAssembly(next)
    } catch (failure) { reloadOnConflict(failure, assembly.key); throw failure }
  }

  const paging = usePagination(visible, `${order?.code ?? ''}|${search}|${JSON.stringify(filters.selected)}`)
  const heading = <PageHeading eyebrow="ASSEMBLY / BUILD BOARD" title="Assembly board" aside={data && <button type="button" className={tw('button button-secondary q-touch')} disabled={board.loading} onClick={() => void board.refresh()} title={board.updatedAt ? `Updated ${board.updatedAt.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}` : undefined}>
    <RefreshCw size={15} aria-hidden="true" className={board.loading ? 'animate-spin motion-reduce:animate-none' : ''} />Refresh
  </button>} />

  if (!data) return <>
    {heading}
    {board.error
      ? <section className={`${tw('surface')} p-8 text-center`}><p role="alert" className="text-sm text-danger-ink">{board.error}</p><button type="button" className={`${tw('button button-secondary q-touch')} mt-4`} onClick={() => void board.refresh()}><RefreshCw size={15} aria-hidden="true" />Try again</button></section>
      : <div className="grid gap-4" role="status" aria-label="Loading assembly board">
        <div className="h-18 animate-pulse rounded-2xl bg-surface-soft motion-reduce:animate-none" />
        <div className={tw('q-kpis')}>{Array.from({ length: 5 }, (_, index) => <div key={index} className="h-[143px] animate-pulse rounded-2xl bg-surface-soft motion-reduce:animate-none" />)}</div>
        <div className="h-72 animate-pulse rounded-2xl bg-surface-soft motion-reduce:animate-none" />
      </div>}
  </>

  if (!order) return <>
    {heading}
    <section className={`${tw('surface')} ${tw('empty-table')}`}>No active orders have assemblies yet.</section>
  </>

  return <>
    {heading}
    <OrderSwitcher orders={orders} selected={order.code} onSelect={chooseOrder} />
    <div className={tw('q-kpis')}>
      <StatCard icon={<Boxes size={19} />} label="Collecting parts" value={kpis.collecting} detail={`Of ${kpis.builds} machine builds`} tone="purple" />
      <StatCard icon={<PackageCheck size={19} />} label="Ready to build" value={kpis.ready} detail={`${assemblies.reduce((sum, item) => sum + item.free, 0)} kits free`} tone="blue" animatedPending />
      <StatCard icon={<Hammer size={19} />} label="In build" value={kpis.building} detail={`${kpis.flagged} flagged`} tone="amber" />
      <StatCard icon={<CircleCheckBig size={19} />} label="Completed" value={kpis.completed} detail={`Of ${kpis.builds} machine builds`} tone="green" />
      <StatCard icon={<TriangleAlert size={19} />} label="Open issues" value={kpis.issues} detail={kpis.issueDetail} tone="red" />
    </div>

    <section className={tw('surface q-list')}>
      <ListHeader
        title="Build matrix"
        count={assemblies.length}
        download={visible.length ? { name: `Build matrix ${batchFileLabel(orders, order.code)}`, prepareDownload: paging.prepareDownload, finishDownload: paging.finishDownload } : undefined}
        search={<SearchBox value={search} onChange={setSearch} placeholder="Search assembly or part" />}
        filters={filters}
        meta={<>
          <span className="whitespace-nowrap"><b>{visible.length}</b> of {assemblies.length} assemblies · {machines.length} {machines.length === 1 ? 'machine' : 'machines'}</span>
          <ul className={tw('q-legend')} aria-label="Piece colours">{LEGEND.map((item) => <li key={item.key}><i className={tw(`q-dot ${SEGMENT_CLASS[item.key]}`)} aria-hidden="true" />{item.label}</li>)}</ul>
        </>}
      />
      {held !== undefined && <p className={`${tw('attention-line')} mx-4 mt-3`}>Order on hold{held ? `: ${held}` : ''}. Builds and part issues wait until the Director resumes it.</p>}
      {visible.length
        ? <BuildMatrix assemblies={paging.rows} machines={machines} canBuild={canBuild} onOpen={setOpenKey} onBuild={(assembly, cell, action) => setBuilding({ key: assembly.key, serial: cell.serial, action })} />
        : <div className={tw('empty-table')}>{narrowed ? <>No assemblies match. <button type="button" className={tw('text-link')} onClick={() => { setSearch(''); filters.clear() }}>Clear filters</button></> : 'This order has no MFG parts yet.'}</div>}
      <Pagination {...paging} />
    </section>
    {board.error && <p role="alert" className={tw('inline-error')}>{board.error}</p>}
    {gone && <div role="alert" className={tw('asm-gone')}><TriangleAlert size={15} aria-hidden="true" /><span>{gone}</span><button type="button" className={tw('asm-gone-close')} aria-label="Dismiss" onClick={() => setGone('')}><X size={16} /></button></div>}
    {flash && <p role="status" className={`${tw('q-saved')} mb-4`}><Stamp size={15} aria-hidden="true" />{flash}</p>}

    {selected && <KitDrawer key={selected.key} assembly={selected} canWrite={canWrite && data?.machines.find((item) => item.code === selected.machineCode)?.status !== 'On hold'} onBusy={setDrawerBusy} onRaise={(part, input) => submitIssue(selected, part, input)} onClose={() => { refusal.current = null; setOpenKey(null); setDrawerBusy(false) }} />}
    {target && targetCell && building && <BuildConfirmDialog key={`${target.key}:${building.serial}:${building.action}`} assembly={target} cell={targetCell} action={building.action} onClose={() => { refusal.current = null; setBuilding(null) }} onConfirm={() => runBuild(target, targetCell, building.action)} />}
  </>
}
