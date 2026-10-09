import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Link, useNavigate } from 'react-router'
import { ArrowLeft, ArrowRight, CalendarDays, Check, CheckCircle2, ClipboardCheck, Factory, Layers3, LoaderCircle, LockKeyhole, Rocket, RotateCcw, Save, ShieldCheck, Users } from 'lucide-react'
import { useAuth } from '../../state/auth'
import { tw } from '../../shared/styles/classes'
import { projectAction, saveProject, type Project, type ProjectFields } from './api'
import { clearProjectDraft, projectDraftKey, readProjectDraft, writeProjectDraft } from './project-draft'
import { clientFieldKeys, emptyProjectFields, fieldsOf, formatBudget, formatDelivery, machineFieldKeys, validateProject } from './project-form'
import { ProjectReview } from './ProjectReview'

const steps = [
  { title: 'Machine', detail: 'Identity & planning', icon: Factory },
  { title: 'Client', detail: 'People & contact', icon: Users },
  { title: 'Review', detail: 'Check & publish', icon: ClipboardCheck },
]
const control = 'h-12 w-full min-w-0 rounded-xl border border-line bg-input px-3.5 text-sm font-medium text-ink outline-none transition-[border-color,box-shadow] placeholder:text-muted/70 focus:border-[var(--focus-line)] focus:ring-3 focus:ring-accent/10 disabled:cursor-not-allowed disabled:bg-surface-soft disabled:text-muted aria-invalid:border-danger motion-reduce:transition-none'
const action = 'inline-flex min-h-11 cursor-pointer items-center justify-center gap-2 rounded-xl px-4 text-sm font-bold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-50 motion-reduce:transition-none'

function FieldGroup({ icon, title, detail, children }: { icon: ReactNode; title: string; detail: string; children: ReactNode }) {
  return <section className={`${tw('surface')} p-5 sm:p-7`}>
    <div className="mb-6 flex items-start gap-3"><span className="grid size-10 shrink-0 place-items-center rounded-xl bg-accent/10 text-accent">{icon}</span><div><h3 className="text-base font-bold text-ink">{title}</h3><p className="mt-1 text-xs leading-relaxed text-muted">{detail}</p></div></div>
    <div className="grid items-start gap-x-5 gap-y-5 sm:grid-cols-2">{children}</div>
  </section>
}

export function ProjectEditor({ existing, onSaved }: { existing?: Project; onSaved: (project: Project) => Promise<void> }) {
  const { profile } = useAuth()
  const navigate = useNavigate()
  const draftKey = projectDraftKey(profile!.user.id, existing)
  const [initial] = useState(() => readProjectDraft(draftKey))
  const [fields, setFields] = useState<ProjectFields>(initial?.fields ?? (existing ? fieldsOf(existing) : emptyProjectFields()))
  const [step, setStep] = useState(initial?.step ?? 0)
  const [direction, setDirection] = useState<'forward' | 'back'>('forward')
  const [persisted, setPersisted] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [warning, setWarning] = useState<'draft' | 'publish' | null>(null)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const titleRef = useRef<HTMLHeadingElement>(null)
  const previousStep = useRef(step)
  const pendingFocus = useRef<string | null>(null)
  const formRef = useRef<HTMLFormElement>(null)
  const cancelPath = existing ? `/director/projects/${existing.code}` : '/director'
  const publishingIssues = validateProject(fields, true)
  const machineReady = !machineFieldKeys.some((key) => key in publishingIssues)
  const clientReady = !clientFieldKeys.some((key) => key in publishingIssues)
  const publishReady = !Object.keys(publishingIssues).length

  useEffect(() => { setPersisted(writeProjectDraft(draftKey, fields, step)) }, [draftKey, fields, step])
  useEffect(() => {
    if (previousStep.current === step) return
    previousStep.current = step
    titleRef.current?.focus({ preventScroll: true })
    if (!pendingFocus.current) formRef.current?.scrollIntoView({ block: 'start', behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' })
  }, [step])
  useEffect(() => {
    if (!pendingFocus.current) return
    const input = formRef.current?.elements.namedItem(pendingFocus.current)
    if (input instanceof HTMLElement) { input.focus(); pendingFocus.current = null }
  }, [step, errors])

  const go = (next: number) => { setDirection(next < step ? 'back' : 'forward'); setStep(next) }
  const clearResolvedIssue = (key: string, next: ProjectFields) => setErrors((old) => {
    if (!(key in old) || validateProject(next, true)[key]) return old
    const remaining = { ...old }; delete remaining[key]; return remaining
  })
  const set = (key: keyof ProjectFields, value: string) => {
    setFields((old) => ({ ...old, [key]: value }))
    clearResolvedIssue(key, { ...fields, [key]: value })
  }
  const client = (key: keyof NonNullable<ProjectFields['client']>, value: string) => {
    setFields((old) => ({ ...old, client: { ...old.client!, [key]: value } }))
    clearResolvedIssue(key === 'name' ? 'clientName' : key, { ...fields, client: { ...fields.client!, [key]: value } })
  }
  const validate = (publish: boolean) => {
    const issues = validateProject(fields, publish)
    setErrors(issues)
    const first = Object.keys(issues)[0]
    if (first) { pendingFocus.current = first; go(machineFieldKeys.includes(first) ? 0 : 1); return false }
    return true
  }
  const save = async (publish = false, confirmed = false) => {
    if (busy) return
    if (!validate(publish)) { setError('Please correct the highlighted fields.'); return }
    if (existing && fields.code !== existing.code && !confirmed) { setWarning(publish ? 'publish' : 'draft'); return }
    setBusy(true); setError('')
    try {
      let project = await saveProject(fields, existing, confirmed, publish)
      if (publish && existing) project = await projectAction(project, 'publish')
      clearProjectDraft(draftKey)
      await onSaved(project)
    } catch (failure) { setError(failure instanceof Error ? failure.message : 'Could not save project.') }
    finally { setBusy(false); setWarning(null) }
  }
  const field = (label: string, key: string, value: string, change: (value: string) => void, options: { type?: string; hint?: string; placeholder?: string; disabled?: boolean; optional?: boolean } = {}) => <div key={key} className="min-w-0">
    <label htmlFor={`project-${key}`} className="mb-2 block text-xs font-bold text-ink-soft">{label}{options.optional && <span className="ml-1.5 font-normal text-muted"> optional</span>}</label>
    <input id={`project-${key}`} name={key} className={control} aria-invalid={!!errors[key]} aria-describedby={errors[key] || options.hint ? `hint-${key}` : undefined} type={options.type ?? 'text'} inputMode={key === 'code' ? 'numeric' : key === 'estimatedBudget' ? 'decimal' : undefined} value={value} onChange={(e) => change(e.target.value)} onInput={(e) => { if (options.type === 'date') change(e.currentTarget.value) }} disabled={options.disabled || busy} placeholder={options.placeholder} maxLength={key === 'code' ? 4 : key === 'gst' ? 15 : 160} />
    <p id={`hint-${key}`} className={`mt-2 min-h-4 text-[11px] leading-relaxed ${errors[key] ? 'text-danger-ink' : 'text-muted'}`}>{errors[key] ?? options.hint ?? '\u00a0'}</p>
  </div>

  return <form ref={formRef} className="mx-auto max-w-[1120px]" onSubmit={(e) => { e.preventDefault(); void save() }} noValidate>
    <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
      <Link className="inline-flex items-center gap-2 text-xs font-semibold text-muted hover:text-accent" to={cancelPath}><ArrowLeft size={15} /> Back to projects</Link>
      <span role="status" className="inline-flex items-center gap-1.5 text-[11px] text-muted"><ShieldCheck size={13} className={persisted ? 'text-positive-ink' : ''} />{persisted ? initial ? 'Progress restored · saved in this tab' : 'Progress saved in this tab' : 'Progress kept while this form is open'}</span>
    </div>
    <nav aria-label="Project creation steps" className={`${tw('surface')} mb-7 grid grid-cols-3 gap-1 p-2 sm:gap-2 sm:p-3`}>
      {steps.map(({ title, detail, icon: Icon }, index) => {
        const done = index === 0 ? machineReady : index === 1 ? clientReady : false
        const active = step === index
        return <button key={title} type="button" disabled={busy} aria-current={active ? 'step' : undefined} onClick={() => go(index)} className={`relative flex min-w-0 flex-col items-center gap-2 overflow-hidden rounded-xl px-2 py-3 text-center transition-[background-color,color,box-shadow] duration-300 focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-60 motion-reduce:transition-none sm:flex-row sm:gap-3 sm:px-4 sm:text-left ${active ? 'bg-accent/10 text-accent' : 'text-muted hover:bg-surface-soft'}`}>
          <span className={`grid size-8 shrink-0 place-items-center rounded-lg transition-colors duration-300 motion-reduce:transition-none sm:size-10 sm:rounded-xl ${active ? 'bg-[#0a21c0] text-white shadow-md shadow-accent/15' : done ? 'bg-positive-soft text-positive-ink' : 'bg-surface-soft text-muted'}`}>{done && !active ? <Check size={17} /> : <Icon size={18} />}</span>
          <span className="min-w-0"><span className="block text-[10px] font-semibold uppercase tracking-wider max-[480px]:hidden">Step 0{index + 1}</span><span className="mt-0.5 block text-xs font-extrabold sm:text-sm">{title}</span><span className="mt-1 hidden truncate text-[11px] font-normal text-muted lg:block">{detail}</span></span>
          {active && <span className="absolute inset-x-4 bottom-0 h-0.5 rounded-full bg-accent" />}
        </button>
      })}
    </nav>
    {error && <p role="alert" className="mb-5 rounded-xl bg-danger-soft p-4 text-sm text-danger-ink">{error}</p>}
    <div key={step} className={direction === 'back' ? 'motion-safe:animate-[project-step-back_320ms_cubic-bezier(.22,1,.36,1)_both]' : 'motion-safe:animate-[project-step-in_320ms_cubic-bezier(.22,1,.36,1)_both]'}>
      <div className="mb-6 flex items-start justify-between gap-4"><div><p className="mb-2 text-[10px] font-extrabold tracking-[.16em] text-accent">{step === 0 ? 'THE MACHINE' : step === 1 ? 'THE CLIENT' : 'THE BIG PICTURE'}</p><h2 ref={titleRef} tabIndex={-1} className="text-xl font-extrabold tracking-tight text-ink outline-none sm:text-2xl">{step === 0 ? 'Give your project a foundation.' : step === 1 ? 'Connect the people behind it.' : 'One last look before launch.'}</h2><p className="mt-2 max-w-xl text-xs leading-relaxed text-muted">{step === 0 ? 'Start with a unique machine code, then set your delivery and budget.' : step === 1 ? 'Add the client and a reliable contact for this project.' : 'Review the machine, planning and client details together.'}</p></div><span className="shrink-0 rounded-lg bg-surface-soft px-2.5 py-1.5 text-xs font-bold text-muted">{step + 1} / 3</span></div>
      {step < 2 ? <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,2fr)_minmax(250px,1fr)]">
        <div className="space-y-5">
          {step === 0 ? <>
            <FieldGroup icon={<Factory size={20} />} title="Machine identity" detail="This is how your team will find and reference the project.">
              {field('Machine code', 'code', fields.code, (v) => set('code', v), { placeholder: 'e.g. 5069', hint: existing?.codeLocked ? 'Locked after the first committed import.' : 'Exactly 4 digits. Must be unique.', disabled: existing?.codeLocked })}
              {field('Machine name', 'name', fields.name, (v) => set('name', v), { placeholder: 'e.g. Automated assembly machine', hint: 'A clear, descriptive name for the team.' })}
            </FieldGroup>
            <FieldGroup icon={<CalendarDays size={20} />} title="Delivery & budget" detail="These details are required when you publish the project.">
              {field('Expected delivery date', 'expectedDeliveryDate', fields.expectedDeliveryDate ?? '', (v) => set('expectedDeliveryDate', v), { type: 'date', hint: 'The planned machine delivery date.' })}
              {field('Estimated budget (INR)', 'estimatedBudget', fields.estimatedBudget ?? '', (v) => set('estimatedBudget', v), { placeholder: 'e.g. 750000', hint: 'Positive amount, up to 2 decimal places.' })}
            </FieldGroup>
          </> : <>
            <FieldGroup icon={<Users size={20} />} title="Client & contact" detail="All four fields below are needed before publishing.">
              {field('Client name', 'clientName', fields.client?.name ?? '', (v) => client('name', v), { placeholder: 'Contact person', hint: 'The primary contact for this machine.' })}
              {field('Company name', 'company', fields.client?.company ?? '', (v) => client('company', v), { placeholder: 'Client company', hint: 'The business commissioning the project.' })}
              {field('Email', 'email', fields.client?.email ?? '', (v) => client('email', v), { type: 'email', placeholder: 'name@company.com' })}
              {field('Phone', 'phone', fields.client?.phone ?? '', (v) => client('phone', v), { type: 'tel', placeholder: '+91 98765 43210' })}
            </FieldGroup>
            <FieldGroup icon={<ShieldCheck size={20} />} title="Business details" detail="Optional information for your project records.">
              <div className="sm:col-span-2">{field('GST number', 'gst', fields.client?.gst ?? '', (v) => client('gst', v.toUpperCase()), { optional: true, placeholder: 'GST registration number' })}</div>
              <div className="min-w-0 sm:col-span-2"><label htmlFor="project-address" className="mb-2 block text-xs font-bold text-ink-soft">Address <span className="ml-1.5 font-normal text-muted">optional</span></label><textarea id="project-address" name="address" className={`${control} h-auto min-h-24 resize-y py-3`} disabled={busy} maxLength={600} value={fields.client?.address ?? ''} placeholder="Street, city, state and postal code" onChange={(e) => client('address', e.target.value)} /></div>
            </FieldGroup>
          </>}
        </div>
        <aside className="space-y-4" aria-label="Project planning preview">
          <section className={`${tw('surface')} overflow-hidden`}><div className="bg-accent/5 p-5"><span className="mb-4 grid size-10 place-items-center rounded-xl bg-[#0a21c0] text-white"><Layers3 size={20} /></span><p className="text-[10px] font-extrabold tracking-[.14em] text-accent">PROJECT SNAPSHOT</p><h3 className="mt-2 break-words text-lg font-extrabold text-ink">{fields.name || 'Your next machine'}</h3><p className="mt-1 text-xs text-muted">{fields.code ? `Machine ${fields.code}` : 'Your code gives every part a home.'}</p></div><dl className="space-y-4 p-5"><div><dt className="text-[11px] text-muted">Expected delivery</dt><dd className="mt-1 text-sm font-bold text-ink">{formatDelivery(fields.expectedDeliveryDate)}</dd></div><div><dt className="text-[11px] text-muted">Estimated budget</dt><dd className="mt-1 break-all text-sm font-bold text-ink">{formatBudget(fields.estimatedBudget)}</dd></div>{fields.client?.company && <div><dt className="text-[11px] text-muted">Client company</dt><dd className="mt-1 break-words text-sm font-bold text-ink">{fields.client.company}</dd></div>}</dl></section>
          <div className="rounded-xl bg-accent/5 p-5"><p className="flex items-center gap-2 text-xs font-bold text-accent">{step === 0 ? <Factory size={15} /> : <LockKeyhole size={15} />}{step === 0 ? 'Built around your machine code' : 'Director-only details'}</p><p className="mt-2 text-xs leading-relaxed text-muted">{step === 0 ? 'Assembly and part numbers start with this code. It becomes permanent after the first list import.' : 'Client contacts and budget stay private in the Director workspace.'}</p>{step === 0 && <p className="mt-4 rounded-lg bg-surface px-3 py-2.5 font-mono text-xs font-semibold text-accent">{fields.code || 'XXXX'}<span className="text-muted">-001-001</span></p>}</div>
        </aside>
      </div> : <ProjectReview fields={fields} onEdit={go} />}
    </div>
    <footer className="mt-7 flex flex-wrap items-center gap-3 border-t border-line-soft pt-5">
      {step > 0 ? <button type="button" disabled={busy} onClick={() => go(step - 1)} className={`${action} bg-surface text-ink-soft hover:bg-surface-hover`}><ArrowLeft size={16} /> Back</button> : <Link className={`${action} bg-surface text-ink-soft hover:bg-surface-hover`} to={cancelPath}>Cancel</Link>}
      <button type="button" disabled={busy} onClick={() => { clearProjectDraft(draftKey); navigate(cancelPath) }} className="mr-auto inline-flex items-center gap-1.5 rounded-lg px-1 py-2 text-[11px] text-muted hover:text-danger-ink focus-visible:outline-2 focus-visible:outline-accent"><RotateCcw size={13} /> Discard progress</button>
      <button type="submit" disabled={busy} className={`${action} bg-surface text-accent shadow-sm hover:bg-surface-hover max-[480px]:flex-1`}>{busy ? <LoaderCircle size={16} className="animate-spin motion-reduce:animate-none" /> : <Save size={16} />}{busy ? 'Saving…' : existing ? 'Save changes' : 'Save draft'}</button>
      {step < 2 ? <button type="button" disabled={busy} className={`${action} bg-[#0a21c0] text-white shadow-md shadow-accent/10 hover:bg-[#071889] max-[480px]:flex-1`} onClick={() => { if (validate(false)) { setError(''); go(step + 1) } }}>Continue <ArrowRight size={16} /></button> : (!existing || existing.status === 'Draft') && <button type="button" disabled={busy} className={`${action} bg-[#0a21c0] text-white shadow-md shadow-accent/10 hover:bg-[#071889] max-[480px]:flex-1`} onClick={() => void save(true)}>{publishReady ? <CheckCircle2 size={16} /> : <Rocket size={16} />} Save and publish</button>}
    </footer>
    {warning && <div className="fixed inset-0 z-[100] grid place-items-center bg-black/45 p-5" role="presentation"><div onKeyDown={(event) => { if (event.key === 'Escape' && !busy) setWarning(null); if (event.key === 'Tab') { const controls = event.currentTarget.querySelectorAll('button:not(:disabled)'); const first = controls[0] as HTMLButtonElement; const last = controls[controls.length - 1] as HTMLButtonElement; if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus() } else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus() } } }} role="alertdialog" aria-modal="true" aria-labelledby="code-warning" className="w-full max-w-md rounded-2xl bg-surface p-6 shadow-xl"><h2 id="code-warning" className="text-lg font-bold">Change machine code?</h2><p className="mt-3 text-sm text-ink-soft">The project code will change from {existing?.code} to {fields.code}. Use the new code in future workbooks. This change is allowed only before the first import.</p><div className="mt-6 flex justify-end gap-3"><button autoFocus type="button" disabled={busy} className={tw('button button-secondary')} onClick={() => setWarning(null)}>Cancel</button><button type="button" disabled={busy} className={tw('button button-primary')} onClick={() => void save(warning === 'publish', true)}>Confirm change</button></div></div></div>}
  </form>
}
