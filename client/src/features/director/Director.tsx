import { PersistentMessage } from '../../shared/components/PersistentMessage'
import { useEffect, useMemo, useState } from 'react'
import { Link, useNavigate, useParams, useLocation } from 'react-router'
import { ArrowLeft, ArrowUpRight, CheckCircle2, CirclePause, Factory, FileText, Pencil, Plus, Rocket, Route as RouteIcon, Trash2 } from 'lucide-react'
import { PageHeading, SearchBox, StatCard, StatusBadge } from '../../shared/components/ui'
import { tw } from '../../shared/styles/classes'
import { ListHeader } from '../../shared/components/ListHeader'
import { ScrollableTable } from '../../shared/components/ScrollableTable'
import { useListFilters, type FilterField } from '../../shared/components/Filters'
import { listProjects, openPause, projectAction, type PauseAction, type Project, type ProjectEvent } from './api'
import { compareOrderKeys, modelCodeOf, orderLabel, serialRange } from '../../domain/orders'
import { ProjectEditor } from './ProjectEditor'
import { ProjectDetails, projectTone } from './ProjectDetails'
import { PauseBanner, PauseDialog } from './OrderPause'
import { AssemblyReadiness } from './AssemblyReadiness'
import { MachinesPanel } from './MachinesPanel'
import { VendorOrders } from './VendorOrders'
import { useAuth } from '../../state/auth'
import { AddPartDialog } from '../designer/AddPartDialog'
import { useOnChange } from '../../shared/hooks/useOnChange'

const fieldNames: Record<string, string> = { phasePlan: 'Phase plan', phasePlanDefault: 'Default phase plan', code: 'Model code', name: 'Model name', client: 'Client details', expectedDeliveryDate: 'Delivery date', estimatedBudget: 'Estimated budget', status: 'Status', Machines: 'Machines', serialPrefix: 'Serial prefix', copiedFrom: 'Copied from model', 'Purchase order': 'Purchase order', 'Cancelled parts': 'Cancelled parts', Vendor: 'Vendor', Email: 'Email', 'Cancellation request': 'Cancellation request' }
const CANCEL_TITLE: Record<NonNullable<ProjectEvent['cancellation']>['kind'], string> = { PO: 'Purchase order cancelled', Winner: 'Chosen vendor cancelled', RFQ: 'RFQ withdrawn' }
/** A cancellation is stored per part; the project history shows it once, listing every cancelled part. */
function historyEntries(events: ProjectEvent[]) {
  const merged = new Map<string, ProjectEvent>()
  return events.flatMap((event) => {
    const key = event.cancellation ? event.batchId ?? event.cancellation.id : undefined
    if (!key) return [event]
    const entry = merged.get(key)
    if (!entry) { const first = { ...event, changes: event.changes.map((change) => ({ ...change })) }; merged.set(key, first); return [first] }
    const parts = entry.changes.find((change) => change.field === 'Cancelled parts')
    const more = event.changes.find((change) => change.field === 'Cancelled parts')
    if (parts && more) parts.after = `${String(parts.after)}, ${String(more.after)}`
    return []
  })
}
/** The project list by model: each model with its orders in order-number order, models by code. */
function byModel(projects: Project[]) {
  const groups = new Map<string, { code: string; name: string; prefix?: string; machines: number; projects: Project[] }>()
  for (const project of [...projects].sort((a, b) => compareOrderKeys(a.code, b.code))) {
    const code = project.modelCode ?? modelCodeOf(project.code)
    const group = groups.get(code) ?? { code, name: project.name, prefix: project.serialPrefix, machines: 0, projects: [] }
    group.machines += project.machineCount ?? 1
    group.projects.push(project)
    groups.set(code, group)
  }
  return [...groups.values()]
}
const localDay = (date: Date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
/** Delivery date bucket relative to today; completed and deleted projects are never overdue. */
const deliveryBucket = (project: Project, today: string, soon: string) => !project.expectedDeliveryDate ? '' : project.status !== 'Completed' && project.status !== 'Deleted' && project.expectedDeliveryDate < today ? 'Overdue' : project.expectedDeliveryDate <= soon ? 'Due in 30 days' : 'Later'
const internalOrder = (project: Project) => project.client?.kind === 'internal'
const shortDay = (at?: string) => at ? new Date(at).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' }) : ''
/** What the Director reads after pausing or bringing back an order. */
function actionNotice(kind: 'complete' | PauseAction, project: Project) {
  switch (kind) {
    case 'complete': return 'Project completed. Its workflow records are retained.'
    // The banner on the page already says what a hold or delete means.
    case 'hold': case 'delete': return ''
    case 'resume': return 'Resumed. Work carries on where it left off, and the teams have been told.'
    case 'restore': return project.status === 'On hold' ? 'Restored, still on hold.' : 'Restored. Work carries on where it left off, and the teams have been told.'
  }
}
const projectFilterFields = (today: string, soon: string): FilterField<Project>[] => [
  { key: 'status', label: 'Status', values: (project) => project.status, order: ['Draft', 'Active', 'On hold', 'Completed'] },
  { key: 'client', label: 'Client', values: (project) => internalOrder(project) ? 'Internal' : project.client?.company || project.client?.name },
  { key: 'delivery', label: 'Delivery', values: (project) => deliveryBucket(project, today, soon), order: ['Overdue', 'Due in 30 days', 'Later'] },
  { key: 'lists', label: 'Lists imported', values: (project) => project.codeLocked ? 'Yes' : 'No', order: ['Yes', 'No'] },
]
const historyValue = (value: unknown) => value && typeof value === 'object'
  ? (value as { kind?: string }).kind === 'internal' ? 'Internal order' : Object.entries(value).filter(([key, item]) => item && key !== 'kind').map(([key, item]) => `${key === 'gst' ? 'GST' : key[0].toUpperCase() + key.slice(1)}: ${item}`).join(' · ')
  : String(value ?? 'Not set')

export function DirectorPage() {
  const { has } = useAuth()
  const { code } = useParams()
  const location = useLocation()
  const navigate = useNavigate()
  const [data, setData] = useState<{ projects: Project[]; history: ProjectEvent[] }>({ projects: [], history: [] })
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(false)
  const [addingPart, setAddingPart] = useState(false)
  const [partsAdded, setPartsAdded] = useState(0)
  const [search, setSearch] = useState('')
  // The list shows live orders, or the deleted ones the Director can restore.
  const [view, setView] = useState<'live' | 'deleted'>('live')
  const [pausing, setPausing] = useState<'hold' | 'delete' | null>(null)
  const creating = location.pathname === '/director/new'
  const editing = location.pathname.endsWith('/edit')
  const selected = data.projects.find((project) => project.code === code)
  const reload = async () => { const value = await listProjects(); setData(value); setLoading(false) }
  useEffect(() => { let live = true; listProjects().then((value) => { if (live) { setData(value); setLoading(false) } }).catch((failure) => { if (live) { setError(failure.message); setLoading(false) } }); return () => { live = false } }, [])
  useOnChange([creating, editing], () => { if (creating || editing) { setNotice(''); setError('') } })
  const action = async (project: Project, kind: 'publish' | 'complete' | PauseAction) => {
    setBusy(true); setError(''); setNotice('')
    try { const done = await projectAction(project, kind); await reload(); setNotice(kind === 'publish' ? (project.orderNo ?? 1) > 1 || (project.modelOrders ?? 1) > 1 ? 'Published. The parts list is in place, so PPC can plan the order now.' : 'Published. Designer can import MFG; Electrical Head can import STD.' : actionNotice(kind, done)) }
    catch (failure) { setError(failure instanceof Error ? failure.message : 'Project action failed.') }
    finally { setBusy(false) }
  }
  const counts = { live: data.projects.filter((project) => project.status !== 'Deleted').length, deleted: data.projects.filter((project) => project.status === 'Deleted').length }
  const live = data.projects.filter((project) => project.status !== 'Deleted')
  const searched = data.projects.filter((project) => (view === 'deleted') === (project.status === 'Deleted') && `${project.code} ${orderLabel(project.code)} ${project.name} ${project.serialPrefix ?? ''} ${project.machineNames?.join(' ') ?? ''} ${project.client?.company ?? ''} ${project.client?.name ?? ''} ${internalOrder(project) ? 'internal' : ''}`.toLowerCase().includes(search.trim().toLowerCase()))
  const today = localDay(new Date())
  const filterFields = useMemo(() => {
    const now = new Date()
    return projectFilterFields(localDay(now), localDay(new Date(now.getFullYear(), now.getMonth(), now.getDate() + 30)))
  }, [])
  const filters = useListFilters(filterFields, searched)
  const held = live.filter((p) => p.status === 'On hold').length
  const visible = filters.apply(searched)
  if (loading) return <div role="status" className="p-8 text-muted">Loading projects…</div>
  return <>
    <PageHeading eyebrow="DIRECTOR / PROJECTS" title={creating ? 'Create a project' : editing ? 'Edit project' : selected ? selected.name : 'Project workspace'} />
    <PersistentMessage scope="director-project-error" text={error} onDismiss={() => setError('')} className="mb-4 rounded-xl bg-danger-soft p-4 text-body text-danger-ink" />
    <PersistentMessage scope="director-project-notice" text={notice} kind="success" onDismiss={() => setNotice('')} className="mb-4 rounded-xl bg-positive-soft p-4 text-body text-positive-ink" />
    {(creating || editing && selected) ? <ProjectEditor key={creating ? 'new' : `${selected!.projectId ?? selected!.code}:${selected!.revision}`} existing={creating ? undefined : selected} onSaved={async (project) => { await reload(); navigate(`/director/projects/${project.code}`); setNotice(project.status !== 'Active' ? 'Project saved.' : (project.orderNo ?? 1) > 1 || (project.modelOrders ?? 1) > 1 ? 'Published. The parts list is in place, so PPC can plan the order now.' : 'Published. Designer can import the project lists.') }} /> : selected ? <>
      <div role="group" aria-label="Project actions" className="mb-5 flex flex-wrap items-center justify-between gap-3"><Link className={tw('button button-secondary')} to="/director"><ArrowLeft size={15} /> All projects</Link><div className="flex flex-wrap items-center gap-2">{selected.status !== 'Draft' && <Link className={tw('button button-secondary')} to={`/director/projects/${encodeURIComponent(selected.code)}/journey`}><RouteIcon size={15} /> Part journey</Link>}{selected.status !== 'Draft' && selected.status !== 'Deleted' && <button type="button" className={tw('button button-secondary')} onClick={() => { setNotice(''); setAddingPart(true) }}><Plus size={15} /> Add part</button>}{selected.status !== 'Deleted' && <Link className={tw('button button-secondary')} to={`/director/projects/${selected.code}/edit`}><Pencil size={14} /> Edit project</Link>}{selected.status === 'Draft' && <button className={tw('button button-primary')} disabled={busy} onClick={() => void action(selected, 'publish')}><Rocket size={15} /> Publish project</button>}{selected.status === 'Active' && <button className={tw('button button-secondary')} disabled={busy} onClick={() => void action(selected, 'complete')}><CheckCircle2 size={15} /> Mark completed</button>}{selected.status === 'Active' && has('projects:publish') && <button type="button" className={tw('button button-secondary')} disabled={busy} onClick={() => { setNotice(''); setPausing('hold') }}><CirclePause size={15} /> Put on hold</button>}{selected.status !== 'Deleted' && has('projects:delete') && <button type="button" className={`${tw('button status-red')} border-transparent`} disabled={busy} onClick={() => { setNotice(''); setPausing('delete') }}><Trash2 size={15} /> Delete</button>}</div></div>
      <PauseBanner project={selected} busy={busy} canResume={has('projects:publish')} canRestore={has('projects:delete')} onAct={(kind) => void action(selected, kind)} />
      <ProjectDetails project={selected} />
      <MachinesPanel key={selected.code} project={selected} canEdit={has('projects:write')} onChanged={(project) => { setNotice(`${project.code} now builds ${project.machineCount} ${project.machineCount === 1 ? 'machine' : 'machines'}${project.status === 'Active' ? '. PPC and Assembly have been notified.' : '.'}`); void reload().catch(() => undefined) }} />
      {selected.status !== 'Draft' && <AssemblyReadiness key={`${selected.code}:${selected.machineCount ?? 1}`} machineCode={selected.code} partsAdded={partsAdded} />}
      {selected.status !== 'Draft' && has('orders:cancel') && <VendorOrders key={`vendor-orders:${selected.code}`} code={selected.code} onChanged={() => void reload().catch(() => undefined)} />}
      {pausing && <PauseDialog key={`${selected.code}:${pausing}`} project={selected} action={pausing} onClose={() => setPausing(null)} onDone={(project) => { setPausing(null); setNotice(actionNotice(pausing, project)); void reload().catch((failure) => setError(failure.message)) }} />}
      {addingPart && <AddPartDialog machineCode={selected.code} kind="MFG" onClose={() => setAddingPart(false)} onCreated={(part) => { setAddingPart(false); setPartsAdded((count) => count + 1); setNotice(`${part.partNo} added. The Designer has been notified.`); void reload().catch(() => undefined) }} />}
      <section className={`${tw('surface')} mt-6 p-5`}><h2 className="mb-4 font-bold">Project history</h2><div className="space-y-4">{historyEntries(data.history.filter((event) => event.machineCode === selected.code || !!selected.projectId && event.projectId === selected.projectId)).map((event) => <div key={event.id} className="border-b border-line-soft pb-3 last:border-0"><p className="text-body font-semibold">{event.cancellation ? `${CANCEL_TITLE[event.cancellation.kind]}${event.reason ? ` · ${event.reason}` : ''}` : event.reason} <span className="font-normal text-muted">· {event.actor}</span></p><p className="mt-1 text-small text-muted">{new Date(event.at).toLocaleString()}</p><details className="mt-3 text-body"><summary className="cursor-pointer text-accent-ink">View changes</summary><dl className="mt-3 space-y-3">{event.changes.filter((change) => change.field in fieldNames).map((change) => <div key={change.field}><dt className="font-semibold text-ink-soft">{fieldNames[change.field]}</dt>{event.cancellation && !change.before ? <dd className="mt-1 break-words text-small text-ink">{historyValue(change.after)}</dd> : <><dd className="mt-1 break-words text-small text-muted">Before: {historyValue(change.before)}</dd><dd className="mt-1 break-words text-small text-ink">After: {historyValue(change.after)}</dd></>}</div>)}</dl></details></div>)}</div></section>
    </> : code ? <div className={`${tw('surface')} p-8`}>Project not found. <Link className="text-accent-ink" to="/director">Return to projects</Link></div> : <>
      <div className={tw('stat-grid')}><StatCard icon={<Factory size={19} />} label="All projects" value={live.length} detail={`Orders of ${new Set(live.map((project) => project.modelCode ?? modelCodeOf(project.code))).size} models`} /><StatCard icon={<FileText size={19} />} label="Drafts" value={live.filter((p) => p.status === 'Draft').length} detail="Prepare before publishing" /><StatCard icon={<Rocket size={19} />} label="Active" value={live.filter((p) => p.status === 'Active').length} detail={held ? `${held} more on hold` : 'Available to your team'} /><StatCard icon={<CheckCircle2 size={19} />} label="Completed" value={live.filter((p) => p.status === 'Completed').length} detail="Workflow records retained" /></div>
      <section className={tw('surface')}>
        <ListHeader title="Projects" count={counts.live} download={{ name: view === 'deleted' ? 'Deleted projects' : 'Projects' }} actions={<Link className={tw('button button-primary')} to="/director/new"><Plus size={15} /> New order</Link>}
          tabs={<div className={tw('segmented')} role="tablist" aria-label="Project list">{(['live', 'deleted'] as const).map((item) => <button key={item} type="button" role="tab" aria-selected={view === item} onClick={() => setView(item)}>{item === 'live' ? 'Projects' : 'Deleted'} <span>{counts[item]}</span></button>)}</div>}
          search={<SearchBox value={search} onChange={setSearch} placeholder="Search models, orders or clients" />} filters={filters} meta={<span><b>{visible.length}</b> of {counts[view]} {view === 'deleted' ? 'deleted orders' : 'projects'}</span>} />
        {!visible.length ? <div className="grid place-items-center px-3 py-14 text-center"><div className="mb-4 grid size-16 place-items-center rounded-2xl bg-accent/10 text-accent-ink">{view === 'deleted' ? <Trash2 size={28} /> : <Factory size={28} />}</div><h2 className="text-head font-bold">{counts[view] ? 'No matching projects' : view === 'deleted' ? 'No deleted orders' : 'No projects yet'}</h2>{counts[view] ? <button type="button" className={`${tw('text-link')} mt-3`} onClick={() => { setSearch(''); filters.clear() }}>Clear filters</button> : <p className="mt-2 text-body text-muted">{view === 'deleted' ? 'Orders you delete wait here, ready to restore.' : 'Use New order to start the first one.'}</p>}</div> : <ScrollableTable><table className={tw('data-table')}>
          <thead><tr><th className={tw('sticky-col sticky-head')}>Order</th><th>Client</th><th className={tw('number-col')}>Machines</th><th>Serials</th><th>Delivery</th><th>Status</th><th className={tw('action-col')} data-export="skip">Open</th></tr></thead>
          <tbody>{byModel(visible).flatMap((group) => [
            <tr key={`model-${group.code}`} className={tw('assembly-group-row')} aria-label={`Model ${group.code} ${group.name}`}><td colSpan={7}><span className={tw('group-row-label')}>
              <span className={tw('assembly-group-code')}>{group.code}</span><strong>{group.name}</strong><span>{group.prefix ? `n-${group.prefix}${group.code} · ` : ''}{group.machines} {group.machines === 1 ? 'machine' : 'machines'} · {group.projects.length} {group.projects.length === 1 ? 'order' : 'orders'}</span>
            </span></td></tr>,
            ...group.projects.map((project) => {
              const machines = project.machineCount ?? 1
              const serials = project.serialPrefix ? serialRange(project.serialPrefix, project.modelCode ?? modelCodeOf(project.code), project.serials ?? []) || project.machineNames?.join(', ') : project.machineNames?.join(', ')
              const overdue = deliveryBucket(project, today, today) === 'Overdue'
              return <tr key={project.code} className={`${tw('part-row')} cursor-pointer`} onClick={() => navigate(`/director/projects/${project.code}`)}>
                <td className={tw('sticky-col sticky-body')}><span className={tw('part-code')}>{orderLabel(project.code)}</span></td>
                <td>{internalOrder(project) ? <StatusBadge tone="purple">Internal</StatusBadge> : project.client?.company ? <strong className="text-ink">{project.client.company}</strong> : project.client?.name ? <span className="text-ink">{project.client.name}</span> : <span className={tw('muted-cell')}>{project.status === 'Draft' ? 'Client details to add' : '—'}</span>}</td>
                <td className={tw('number-col quantity-cell')}>{machines}</td>
                <td>{serials || <span className={tw('muted-cell')}>—</span>}</td>
                <td>{project.expectedDeliveryDate ? <span className={overdue ? 'font-bold text-danger-ink' : undefined}>{project.expectedDeliveryDate}{overdue && ' · Overdue'}</span> : <span className={tw('muted-cell')}>To add</span>}</td>
                <td><StatusBadge tone={projectTone(project.status)}>{project.status === 'Deleted' ? `Deleted ${shortDay(openPause(project, 'delete')?.at)}` : project.status}</StatusBadge></td>
                <td className={tw('action-col')}><Link className={tw('table-action')} aria-label={`Open order ${orderLabel(project.code)}`} to={`/director/projects/${project.code}`} onClick={(event) => event.stopPropagation()}><ArrowUpRight size={15} /></Link></td>
              </tr>
            }),
          ])}</tbody>
        </table></ScrollableTable>}
      </section>
    </>}
  </>
}
