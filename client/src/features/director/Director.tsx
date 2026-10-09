import { useEffect, useState } from 'react'
import { Link, useNavigate, useParams, useLocation } from 'react-router'
import { ArrowLeft, ArrowRight, CalendarDays, CheckCircle2, Factory, FileText, Pencil, Plus, Rocket, X } from 'lucide-react'
import { PageHeading, SearchBox, StatCard, StatusBadge } from '../../shared/components/ui'
import { tw } from '../../shared/styles/classes'
import { listProjects, projectAction, type Project, type ProjectEvent } from './api'
import { ProjectEditor } from './ProjectEditor'
import { ProjectDetails } from './ProjectDetails'

const tone = (status: Project['status']) => status === 'Active' ? 'blue' : status === 'Completed' ? 'green' : 'neutral'
const fieldNames: Record<string, string> = { code: 'Machine code', name: 'Machine name', client: 'Client details', expectedDeliveryDate: 'Delivery date', estimatedBudget: 'Estimated budget', status: 'Status' }
const historyValue = (value: unknown) => value && typeof value === 'object' ? Object.entries(value).filter(([, item]) => item).map(([key, item]) => `${key === 'gst' ? 'GST' : key[0].toUpperCase() + key.slice(1)}: ${item}`).join(' · ') : String(value ?? 'Not set')

export function DirectorPage() {
  const { code } = useParams()
  const location = useLocation()
  const navigate = useNavigate()
  const [data, setData] = useState<{ projects: Project[]; history: ProjectEvent[] }>({ projects: [], history: [] })
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(false)
  const [search, setSearch] = useState('')
  const [filter, setFilter] = useState('All projects')
  const creating = location.pathname === '/director/new'
  const editing = location.pathname.endsWith('/edit')
  const selected = data.projects.find((project) => project.code === code)
  const reload = async () => { const value = await listProjects(); setData(value); setLoading(false) }
  useEffect(() => { let live = true; listProjects().then((value) => { if (live) { setData(value); setLoading(false) } }).catch((failure) => { if (live) { setError(failure.message); setLoading(false) } }); return () => { live = false } }, [])
  useEffect(() => { if (creating || editing) { setNotice(''); setError('') } }, [creating, editing])
  const action = async (project: Project, kind: 'publish' | 'complete') => {
    setBusy(true); setError(''); setNotice('')
    try { await projectAction(project, kind); await reload(); setNotice(kind === 'publish' ? 'Published. Designer can now import the MFG and STD lists.' : 'Project completed. Its workflow records are retained.') }
    catch (failure) { setError(failure instanceof Error ? failure.message : 'Project action failed.') }
    finally { setBusy(false) }
  }
  const visible = data.projects.filter((project) => `${project.code} ${project.name} ${project.client?.company ?? ''} ${project.client?.name ?? ''}`.toLowerCase().includes(search.toLowerCase()) && (filter === 'All projects' || project.status === filter))
  if (loading) return <div role="status" className="p-8 text-muted">Loading projects…</div>
  return <>
    <PageHeading eyebrow="DIRECTOR / PROJECTS" title={creating ? 'Create a project' : editing ? 'Edit project' : selected ? selected.name : 'Project workspace'} description={selected && !creating && !editing ? 'Delivery, budget and client information for this machine.' : 'Define the machine, connect the client, and publish it for your team.'} aside={!creating && !editing ? <Link className={tw('button button-primary')} to="/director/new"><Plus size={16} /> New project</Link> : undefined} />
    {error && <div role="alert" className="mb-4 flex items-center gap-3 rounded-xl bg-danger-soft p-4 text-sm text-danger-ink"><span className="flex-1">{error}</span><button aria-label="Dismiss error" onClick={() => setError('')}><X size={16} /></button></div>}
    {notice && <div role="status" className="mb-4 rounded-xl bg-positive-soft p-4 text-sm text-positive-ink">{notice}</div>}
    {(creating || editing && selected) ? <ProjectEditor key={creating ? 'new' : `${selected!.projectId ?? selected!.code}:${selected!.revision}`} existing={creating ? undefined : selected} onSaved={async (project) => { await reload(); navigate(`/director/projects/${project.code}`); setNotice(project.status === 'Active' ? 'Published. Designer can import the project lists.' : 'Project saved.') }} /> : selected ? <>
      <div role="group" aria-label="Project actions" className="mb-5 flex flex-wrap items-center justify-between gap-3"><Link className={tw('button button-secondary')} to="/director"><ArrowLeft size={15} /> All projects</Link><div className="flex flex-wrap items-center gap-2"><Link className={tw('button button-secondary')} to={`/director/projects/${selected.code}/edit`}><Pencil size={14} /> Edit project</Link>{selected.status === 'Draft' && <button className={tw('button button-primary')} disabled={busy} onClick={() => void action(selected, 'publish')}><Rocket size={15} /> Publish project</button>}{selected.status === 'Active' && <button className={tw('button button-secondary')} disabled={busy} onClick={() => void action(selected, 'complete')}><CheckCircle2 size={15} /> Mark completed</button>}</div></div>
      <ProjectDetails project={selected} />
      <section className={`${tw('surface')} mt-6 p-5`}><h2 className="mb-4 font-bold">Project history</h2><div className="space-y-4">{data.history.filter((event) => event.machineCode === selected.code || !!selected.projectId && event.projectId === selected.projectId).map((event) => <div key={event.id} className="border-b border-line-soft pb-3 last:border-0"><p className="text-sm font-semibold">{event.reason} <span className="font-normal text-muted">· {event.actor}</span></p><p className="mt-1 text-xs text-muted">{new Date(event.at).toLocaleString()}</p><details className="mt-3 text-sm"><summary className="cursor-pointer text-accent">View changes</summary><dl className="mt-3 space-y-3">{event.changes.filter((change) => change.field in fieldNames).map((change) => <div key={change.field}><dt className="font-semibold text-ink-soft">{fieldNames[change.field]}</dt><dd className="mt-1 break-words text-xs text-muted">Before: {historyValue(change.before)}</dd><dd className="mt-1 break-words text-xs text-ink">After: {historyValue(change.after)}</dd></div>)}</dl></details></div>)}</div></section>
    </> : code ? <div className={`${tw('surface')} p-8`}>Project not found. <Link className="text-accent" to="/director">Return to projects</Link></div> : <>
      <div className={tw('stat-grid')}><StatCard icon={<Factory size={19} />} label="All projects" value={data.projects.length} detail="Machines in your workspace" /><StatCard icon={<FileText size={19} />} label="Drafts" value={data.projects.filter((p) => p.status === 'Draft').length} detail="Prepare before publishing" /><StatCard icon={<Rocket size={19} />} label="Active" value={data.projects.filter((p) => p.status === 'Active').length} detail="Available to your team" /><StatCard icon={<CheckCircle2 size={19} />} label="Completed" value={data.projects.filter((p) => p.status === 'Completed').length} detail="Workflow records retained" /></div>
      <section className={`${tw('surface')} p-5`}><div className="mb-5 flex flex-wrap items-center gap-3"><h2 className="mr-auto font-bold">Your projects</h2><SearchBox value={search} onChange={setSearch} placeholder="Search machines or clients" /><select aria-label="Filter projects" className={tw('toolbar-select')} value={filter} onChange={(e) => setFilter(e.target.value)}>{['All projects', 'Draft', 'Active', 'Completed'].map((status) => <option key={status}>{status}</option>)}</select></div>
        {!visible.length ? <div className="grid place-items-center px-3 py-14 text-center"><div className="mb-4 grid size-16 place-items-center rounded-2xl bg-accent/10 text-accent"><Factory size={28} /></div><h2 className="text-xl font-bold">{data.projects.length ? 'No matching projects' : 'Your next machine starts here'}</h2><p className="mt-2 max-w-sm text-sm text-muted">Create a project, add the client details, then publish it for Designer to upload the part lists.</p>{!data.projects.length && <Link className={`${tw('button button-primary')} mt-6`} to="/director/new"><Plus size={15} /> Create first project</Link>}</div> : <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">{visible.map((project) => <Link key={project.code} to={`/director/projects/${project.code}`} className="group rounded-xl bg-surface-soft p-5 transition-colors hover:bg-surface-selected focus-visible:outline-2 focus-visible:outline-accent"><div className="flex items-center justify-between gap-3"><span className="font-mono text-sm font-bold text-accent">{project.code}</span><StatusBadge tone={tone(project.status)}>{project.status}</StatusBadge></div><h3 className="mt-4 text-lg font-bold text-ink">{project.name}</h3><p className="mt-1 truncate text-sm text-muted">{project.client?.company || 'Client details to add'}</p><div className="mt-5 flex items-center gap-2 border-t border-line pt-4 text-xs text-ink-soft"><CalendarDays size={14} /><span>{project.expectedDeliveryDate || 'Delivery date to add'}</span><ArrowRight size={15} className="ml-auto text-accent" /></div></Link>)}</div>}
      </section>
    </>}
  </>
}
