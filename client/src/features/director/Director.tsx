import { useEffect, useState, type FormEvent } from 'react'
import { Link, useNavigate, useParams, useLocation } from 'react-router'
import { ArrowLeft, ArrowRight, CalendarDays, Check, CheckCircle2, Factory, FileText, Pencil, Plus, Rocket, Users, X } from 'lucide-react'
import { PageHeading, SearchBox, StatCard, StatusBadge } from '../../shared/components/ui'
import { tw } from '../../shared/styles/classes'
import { listProjects, projectAction, saveProject, type Project, type ProjectEvent, type ProjectFields } from './api'

const blank: ProjectFields = { code: '', name: '', expectedDeliveryDate: '', estimatedBudget: '', client: { name: '', company: '', email: '', phone: '', gst: '', address: '' } }
const money = (value?: string) => value ? new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2 }).format(Number(value)) : 'Not set'
const tone = (status: Project['status']) => status === 'Active' ? 'blue' : status === 'Completed' ? 'green' : 'neutral'
const fieldNames: Record<string, string> = { code: 'Machine code', name: 'Machine name', client: 'Client details', expectedDeliveryDate: 'Delivery date', estimatedBudget: 'Estimated budget', status: 'Status' }
const historyValue = (value: unknown) => value && typeof value === 'object' ? Object.entries(value).filter(([, item]) => item).map(([key, item]) => `${key === 'gst' ? 'GST' : key[0].toUpperCase() + key.slice(1)}: ${item}`).join(' · ') : String(value ?? 'Not set')
function fieldsOf(project: Project): ProjectFields { return { code: project.code, name: project.name, expectedDeliveryDate: project.expectedDeliveryDate ?? '', estimatedBudget: project.estimatedBudget ?? '', client: project.client ?? { ...blank.client! } } }
function missing(fields: ProjectFields) { return [!fields.expectedDeliveryDate && 'Delivery date', !fields.estimatedBudget && 'Budget', !fields.client?.name && 'Client name', !fields.client?.company && 'Company name', !fields.client?.email && 'Email', !fields.client?.phone && 'Phone'].filter(Boolean) as string[] }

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
  const action = async (project: Project, kind: 'publish' | 'complete') => {
    setBusy(true); setError(''); setNotice('')
    try { await projectAction(project, kind); await reload(); setNotice(kind === 'publish' ? 'Published. Designer can now import the MFG and STD lists.' : 'Project completed. Its workflow records are retained.') }
    catch (failure) { setError(failure instanceof Error ? failure.message : 'Project action failed.') }
    finally { setBusy(false) }
  }
  const visible = data.projects.filter((project) => `${project.code} ${project.name} ${project.client?.company ?? ''} ${project.client?.name ?? ''}`.toLowerCase().includes(search.toLowerCase()) && (filter === 'All projects' || project.status === filter))
  if (loading) return <div role="status" className="p-8 text-muted">Loading projects…</div>
  return <>
    <PageHeading eyebrow="DIRECTOR / PROJECTS" title={creating ? 'Create a project' : editing ? 'Edit project' : selected ? selected.name : 'Project workspace'} description="Define the machine, connect the client, and publish it for your team." aside={<Link className={tw('button button-primary')} to="/director/new"><Plus size={16} /> New project</Link>} />
    {error && <div role="alert" className="mb-4 flex items-center gap-3 rounded-xl bg-danger-soft p-4 text-sm text-danger-ink"><span className="flex-1">{error}</span><button aria-label="Dismiss error" onClick={() => setError('')}><X size={16} /></button></div>}
    {notice && <div role="status" className="mb-4 rounded-xl bg-positive-soft p-4 text-sm text-positive-ink">{notice}</div>}
    {(creating || editing && selected) ? <ProjectEditor key={selected?.code ?? 'new'} existing={creating ? undefined : selected} onSaved={async (project) => { await reload(); navigate(`/director/projects/${project.code}`); setNotice(project.status === 'Active' ? 'Published. Designer can import the project lists.' : 'Project saved.') }} /> : selected ? <>
      <div className="mb-5 flex flex-wrap items-center gap-3"><Link className={tw('button button-secondary')} to="/director"><ArrowLeft size={15} /> All projects</Link><StatusBadge tone={tone(selected.status)}>{selected.status}</StatusBadge><span className="ml-auto text-xs text-muted">{selected.codeLocked ? 'Machine code locked · lists imported' : 'Machine code editable until first import'}</span><Link className={tw('button button-secondary')} to={`/director/projects/${selected.code}/edit`}><Pencil size={14} /> Edit project</Link>{selected.status === 'Draft' && <button className={tw('button button-primary')} disabled={busy} onClick={() => void action(selected, 'publish')}><Rocket size={15} /> Publish project</button>}{selected.status === 'Active' && <button className={tw('button button-secondary')} disabled={busy} onClick={() => void action(selected, 'complete')}><CheckCircle2 size={15} /> Mark completed</button>}</div>
      <ProjectReview fields={fieldsOf(selected)} />
      {selected.status === 'Active' && <p className="mt-4 rounded-xl bg-accent-soft px-4 py-3 text-sm text-accent-ink">Designer imports the MFG and STD lists from their workspace. PDF and STEP files are attached there separately.</p>}
      <section className={`${tw('surface')} mt-6 p-5`}><h2 className="mb-4 font-bold">Project history</h2><div className="space-y-4">{data.history.filter((event) => event.machineCode === selected.code || !!selected.projectId && event.projectId === selected.projectId).map((event) => <div key={event.id} className="border-b border-line-soft pb-3 last:border-0"><p className="text-sm font-semibold">{event.reason} <span className="font-normal text-muted">· {event.actor}</span></p><p className="mt-1 text-xs text-muted">{new Date(event.at).toLocaleString()}</p><details className="mt-3 text-sm"><summary className="cursor-pointer text-accent">View changes</summary><dl className="mt-3 space-y-3">{event.changes.filter((change) => change.field in fieldNames).map((change) => <div key={change.field}><dt className="font-semibold text-ink-soft">{fieldNames[change.field]}</dt><dd className="mt-1 break-words text-xs text-muted">Before: {historyValue(change.before)}</dd><dd className="mt-1 break-words text-xs text-ink">After: {historyValue(change.after)}</dd></div>)}</dl></details></div>)}</div></section>
    </> : code ? <div className={`${tw('surface')} p-8`}>Project not found. <Link className="text-accent" to="/director">Return to projects</Link></div> : <>
      <div className={tw('stat-grid')}><StatCard icon={<Factory size={19} />} label="All projects" value={data.projects.length} detail="Machines in your workspace" /><StatCard icon={<FileText size={19} />} label="Drafts" value={data.projects.filter((p) => p.status === 'Draft').length} detail="Prepare before publishing" /><StatCard icon={<Rocket size={19} />} label="Active" value={data.projects.filter((p) => p.status === 'Active').length} detail="Available to your team" /><StatCard icon={<CheckCircle2 size={19} />} label="Completed" value={data.projects.filter((p) => p.status === 'Completed').length} detail="Workflow records retained" /></div>
      <section className={`${tw('surface')} p-5`}><div className="mb-5 flex flex-wrap items-center gap-3"><h2 className="mr-auto font-bold">Your projects</h2><SearchBox value={search} onChange={setSearch} placeholder="Search machines or clients" /><select aria-label="Filter projects" className={tw('toolbar-select')} value={filter} onChange={(e) => setFilter(e.target.value)}>{['All projects', 'Draft', 'Active', 'Completed'].map((status) => <option key={status}>{status}</option>)}</select></div>
        {!visible.length ? <div className="grid place-items-center px-3 py-14 text-center"><div className="mb-4 grid size-16 place-items-center rounded-2xl bg-accent/10 text-accent"><Factory size={28} /></div><h2 className="text-xl font-bold">{data.projects.length ? 'No matching projects' : 'Your next machine starts here'}</h2><p className="mt-2 max-w-sm text-sm text-muted">Create a project, add the client details, then publish it for Designer to upload the part lists.</p>{!data.projects.length && <Link className={`${tw('button button-primary')} mt-6`} to="/director/new"><Plus size={15} /> Create first project</Link>}</div> : <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">{visible.map((project) => <Link key={project.code} to={`/director/projects/${project.code}`} className="group rounded-xl bg-surface-soft p-5 transition-colors hover:bg-surface-selected focus-visible:outline-2 focus-visible:outline-accent"><div className="flex items-center justify-between gap-3"><span className="font-mono text-sm font-bold text-accent">{project.code}</span><StatusBadge tone={tone(project.status)}>{project.status}</StatusBadge></div><h3 className="mt-4 text-lg font-bold text-ink">{project.name}</h3><p className="mt-1 truncate text-sm text-muted">{project.client?.company || 'Client details to add'}</p><div className="mt-5 flex items-center gap-2 border-t border-line pt-4 text-xs text-ink-soft"><CalendarDays size={14} /><span>{project.expectedDeliveryDate || 'Delivery date to add'}</span><ArrowRight size={15} className="ml-auto text-accent" /></div></Link>)}</div>}
      </section>
    </>}
  </>
}

function ProjectReview({ fields }: { fields: ProjectFields }) {
  return <div className="grid gap-5 md:grid-cols-2"><section className={`${tw('surface')} p-5`}><h2 className="mb-5 flex items-center gap-2 font-bold"><Factory size={18} className="text-accent" /> Machine overview</h2><dl className="grid grid-cols-[auto_1fr] gap-x-5 gap-y-4 text-sm"><dt className="text-muted">Machine code</dt><dd className="font-mono font-bold">{fields.code}</dd><dt className="text-muted">Machine name</dt><dd className="break-words">{fields.name}</dd><dt className="text-muted">Delivery date</dt><dd>{fields.expectedDeliveryDate || 'Not set'}</dd><dt className="text-muted">Estimated budget</dt><dd className="font-bold">{money(fields.estimatedBudget)}</dd></dl></section><section className={`${tw('surface')} p-5`}><h2 className="mb-5 flex items-center gap-2 font-bold"><Users size={18} className="text-accent" /> Client details</h2><dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-5 gap-y-4 text-sm">{(['name', 'company', 'email', 'phone', 'gst', 'address'] as const).map((field) => <div className="contents" key={field}><dt className="capitalize text-muted">{field === 'gst' ? 'GST' : field}</dt><dd className="break-words">{fields.client?.[field] || 'Not set'}</dd></div>)}</dl></section></div>
}

function ProjectEditor({ existing, onSaved }: { existing?: Project; onSaved: (project: Project) => Promise<void> }) {
  const [fields, setFields] = useState<ProjectFields>(existing ? fieldsOf(existing) : { ...blank, client: { ...blank.client! } })
  const [step, setStep] = useState(0)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [warning, setWarning] = useState<'draft' | 'publish' | null>(null)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const set = (key: keyof ProjectFields, value: string) => setFields((old) => ({ ...old, [key]: value }))
  const client = (key: keyof NonNullable<ProjectFields['client']>, value: string) => setFields((old) => ({ ...old, client: { ...old.client!, [key]: value } }))
  const validate = (publish: boolean) => {
    const issues: Record<string, string> = {}
    if (!/^\d{4}$/.test(fields.code)) issues.code = 'Use exactly four digits.'
    if (!fields.name.trim()) issues.name = 'Machine name is required.'
    if (fields.estimatedBudget && (!/^\d+(\.\d{1,2})?$/.test(fields.estimatedBudget) || Number(fields.estimatedBudget) <= 0)) issues.estimatedBudget = 'Enter a positive amount, up to two decimal places.'
    if (fields.client?.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(fields.client.email)) issues.email = 'Enter a valid email.'
    if (fields.client?.phone && !/^[+\d][\d\s()+.-]{5,39}$/.test(fields.client.phone)) issues.phone = 'Enter a valid phone number.'
    if (publish) { if (!fields.expectedDeliveryDate) issues.expectedDeliveryDate = 'Delivery date is required.'; if (!fields.estimatedBudget) issues.estimatedBudget = 'Budget is required.'; for (const key of ['name', 'company', 'email', 'phone'] as const) if (!fields.client?.[key]?.trim()) issues[key === 'name' ? 'clientName' : key] = 'Required before publishing.' }
    setErrors(issues)
    return !Object.keys(issues).length
  }
  const save = async (publish = false, confirmed = false) => {
    if (!validate(publish)) { setError('Please correct the highlighted fields.'); return }
    if (existing && fields.code !== existing.code && !confirmed) { setWarning(publish ? 'publish' : 'draft'); return }
    setBusy(true); setError('')
    try { let project = await saveProject(fields, existing, confirmed, publish); if (publish && existing) project = await projectAction(project, 'publish'); await onSaved(project) }
    catch (failure) { setError(failure instanceof Error ? failure.message : 'Could not save project.') }
    finally { setBusy(false); setWarning(null) }
  }
  const field = (label: string, key: string, value: string, change: (value: string) => void, type = 'text', disabled = false) => <label key={key} className="grid gap-2 text-sm font-semibold text-ink-soft">{label}<input className="h-11 w-full rounded-lg border border-line bg-input px-3 text-sm text-ink outline-none focus:border-accent disabled:bg-surface-soft disabled:text-muted" aria-label={label} aria-invalid={!!errors[key]} type={type} value={value} onChange={(e) => change(e.target.value)} onInput={(e) => { if (type === 'date') change(e.currentTarget.value) }} disabled={disabled || busy} maxLength={key === 'code' ? 4 : key === 'gst' ? 15 : 160} />{errors[key] && <span role="alert" className="text-xs font-normal text-danger-ink">{errors[key]}</span>}</label>
  return <form onSubmit={(e: FormEvent) => { e.preventDefault(); void save() }} noValidate>
    <Link className="mb-5 inline-flex items-center gap-2 text-sm text-muted hover:text-accent" to={existing ? `/director/projects/${existing.code}` : '/director'}><ArrowLeft size={15} /> Back to projects</Link>
    <div className="mb-6 flex gap-2 rounded-xl bg-surface-soft p-2">{['Machine', 'Client', 'Review'].map((name, index) => <button key={name} type="button" aria-current={step === index ? 'step' : undefined} onClick={() => setStep(index)} className={`flex flex-1 items-center justify-center gap-2 rounded-lg px-2 py-3 text-sm font-semibold ${step === index ? 'bg-surface text-accent shadow-sm' : 'text-muted'}`}><span className={`grid size-6 place-items-center rounded-full text-xs ${step === index ? 'bg-accent text-white' : 'bg-neutral-soft'}`}>{index < step ? <Check size={13} /> : index + 1}</span>{name}</button>)}</div>
    {error && <p role="alert" className="mb-4 rounded-lg bg-danger-soft p-3 text-sm text-danger-ink">{error}</p>}
    {step === 0 && <section className={`${tw('surface')} p-6`}><h2 className="text-lg font-bold">Define the machine</h2><p className="mb-6 mt-1 text-sm text-muted">The machine code becomes the prefix for its assembly and part numbers.</p><div className="grid gap-5 md:grid-cols-2">{field('Machine code', 'code', fields.code, (v) => set('code', v), 'text', existing?.codeLocked)}{field('Machine name', 'name', fields.name, (v) => set('name', v))}{field('Expected delivery date', 'expectedDeliveryDate', fields.expectedDeliveryDate ?? '', (v) => set('expectedDeliveryDate', v), 'date')}{field('Estimated budget (INR)', 'estimatedBudget', fields.estimatedBudget ?? '', (v) => set('estimatedBudget', v))}</div>{existing?.codeLocked && <p className="mt-4 text-xs text-muted">Machine code is locked because lists have been imported.</p>}</section>}
    {step === 1 && <section className={`${tw('surface')} p-6`}><h2 className="text-lg font-bold">Connect the client</h2><p className="mb-6 mt-1 text-sm text-muted">Client name, company, email and phone are required to publish.</p><div className="grid gap-5 md:grid-cols-2">{field('Client name', 'clientName', fields.client?.name ?? '', (v) => client('name', v))}{field('Company name', 'company', fields.client?.company ?? '', (v) => client('company', v))}{field('Email', 'email', fields.client?.email ?? '', (v) => client('email', v), 'email')}{field('Phone', 'phone', fields.client?.phone ?? '', (v) => client('phone', v), 'tel')}{field('GST (optional)', 'gst', fields.client?.gst ?? '', (v) => client('gst', v.toUpperCase()))}<label className="grid gap-2 text-sm font-semibold text-ink-soft">Address (optional)<textarea className="min-h-24 rounded-lg border border-line bg-input p-3 text-sm text-ink outline-none focus:border-accent" maxLength={600} value={fields.client?.address ?? ''} onChange={(e) => client('address', e.target.value)} /></label></div></section>}
    {step === 2 && <><ProjectReview fields={fields} /><p className="mt-4 text-sm text-muted">{missing(fields).length ? `Still needed to publish: ${missing(fields).join(', ')}.` : 'Ready to publish. Designer will import the MFG and STD lists.'}</p></>}
    <div className="mt-6 flex flex-wrap items-center gap-3"><Link className={tw('button button-secondary')} to={existing ? `/director/projects/${existing.code}` : '/director'}>Cancel</Link><button type="submit" disabled={busy} className={`${tw('button button-secondary')} ml-auto`}>{busy ? 'Saving…' : existing ? 'Save changes' : 'Save draft'}</button>{step < 2 ? <button type="button" className={tw('button button-primary')} onClick={() => { if (validate(false)) setStep(step + 1) }}>Continue <ArrowRight size={15} /></button> : (!existing || existing.status === 'Draft') && <button type="button" className={tw('button button-primary')} disabled={busy} onClick={() => void save(true)}><Rocket size={15} /> Save and publish</button>}</div>
    {warning && <div className="fixed inset-0 z-[100] grid place-items-center bg-black/45 p-5" role="presentation"><div onKeyDown={(event) => { if (event.key === 'Escape') setWarning(null); if (event.key === 'Tab') { const controls = event.currentTarget.querySelectorAll('button'); const first = controls[0]; const last = controls[controls.length - 1]; if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus() } else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus() } } }} role="alertdialog" aria-modal="true" aria-labelledby="code-warning" className="w-full max-w-md rounded-2xl bg-surface p-6 shadow-xl"><h2 id="code-warning" className="text-lg font-bold">Change machine code?</h2><p className="mt-3 text-sm text-ink-soft">The project code will change from {existing?.code} to {fields.code}. Use the new code in future workbooks. This change is allowed only before the first import.</p><div className="mt-6 flex justify-end gap-3"><button autoFocus type="button" className={tw('button button-secondary')} onClick={() => setWarning(null)}>Cancel</button><button type="button" className={tw('button button-primary')} onClick={() => void save(warning === 'publish', true)}>Confirm change</button></div></div></div>}
  </form>
}
