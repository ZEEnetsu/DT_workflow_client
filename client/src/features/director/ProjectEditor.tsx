import { useEffect, useRef, useState, type ReactNode } from 'react'
import { PersistentMessage } from '../../shared/components/PersistentMessage'
import { Link, useNavigate, useSearchParams } from 'react-router'
import { ArrowLeft, ArrowRight, CalendarDays, Check, CheckCircle2, CircleHelp, ClipboardCheck, Copy, Factory, Layers3, LoaderCircle, LockKeyhole, Minus, Plus, Rocket, RotateCcw, Save, ShieldCheck, Sparkles, Users, Warehouse } from 'lucide-react'
import { useAuth } from '../../state/auth'
import { tw } from '../../shared/styles/classes'
import { listModels, projectAction, saveProject, type ModelInfo, type ModelMode, type Project, type ProjectFields } from './api'
import { serialRange, suggestPrefix } from '../../domain/orders'
import { clearProjectDraft, projectDraftKey, readProjectDraft, writeProjectDraft } from './project-draft'
import { clientFieldKeys, emptyProjectFields, fieldsOf, formatBudget, formatDelivery, isInternal, MAX_MACHINES, machineFieldKeys, validateProject } from './project-form'
import { ProjectReview } from './ProjectReview'
import { LIMITS, reasonIssue, todayIst } from '../../domain/input-rules'
import { Select } from '../../shared/ui/Select'

const steps = [
  { title: 'Model & order', detail: 'Machines & planning', icon: Factory },
  { title: 'Client', detail: 'People & contact', icon: Users },
  { title: 'Review', detail: 'Check & publish', icon: ClipboardCheck },
]
const control = 'h-12 w-full min-w-0 rounded-xl border border-line bg-input px-3.5 text-body font-medium text-ink outline-none transition-[border-color,box-shadow] placeholder:text-muted/70 focus:border-[var(--focus-line)] focus:ring-3 focus:ring-accent-ink/10 disabled:cursor-not-allowed disabled:bg-surface-soft disabled:text-muted aria-invalid:border-danger motion-reduce:transition-none'
const MODES: { mode: ModelMode; title: string; detail: string; icon: typeof Factory }[] = [
  { mode: 'new', title: 'New model', detail: 'A design the team has not built yet', icon: Sparkles },
  { mode: 'existing', title: 'Existing model', detail: 'Another order of a model we build', icon: Factory },
  { mode: 'copy', title: 'Copy a model', detail: 'A variant, starting from its parts list', icon: Copy },
]
const AUDIENCES: { internal: boolean; title: string; detail: string; icon: typeof Factory }[] = [
  { internal: false, title: 'For a client', detail: 'A customer ordered these machines', icon: Users },
  { internal: true, title: 'Internal order', detail: "Built for Denso Tech's own use", icon: Warehouse },
]
const CLIENT_ERRORS = ['clientName', 'company', 'email', 'phone', 'contact', 'gst', 'address']
/** Typing stops at the stored limit; codes and phone numbers leave room for spaces, which are cleaned away. */
const MAX_LENGTH: Record<string, number> = { code: 4, gst: 20, email: LIMITS.email, phone: 30, estimatedBudget: 20 }
const CODE_REASON = 'Reason for the code change'
/** Delivery dates the picker offers: from today (India time) to about three years ahead. */
const deliveryRange = () => { const today = todayIst(); return { min: today, max: new Date(Date.parse(`${today}T00:00:00Z`) + LIMITS.daysAhead * 86_400_000).toISOString().slice(0, 10) } }
const action = 'inline-flex min-h-11 cursor-pointer items-center justify-center gap-2 rounded-xl px-4 text-body font-bold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-ink disabled:cursor-not-allowed disabled:opacity-50 motion-reduce:transition-none'

function FieldGroup({ icon, title, detail, children }: { icon: ReactNode; title: string; detail?: string; children: ReactNode }) {
  return <section className={`${tw('surface')} p-5 sm:p-7`}>
    <div className={`mb-6 flex gap-3 ${detail ? 'items-start' : 'items-center'}`}><span className="grid size-10 shrink-0 place-items-center rounded-xl bg-accent/10 text-accent-ink">{icon}</span><div><h3 className="text-head font-bold text-ink">{title}</h3>{detail && <p className="mt-1 text-small leading-relaxed text-muted">{detail}</p>}</div></div>
    <div className="grid items-start gap-x-5 gap-y-5 sm:grid-cols-2">{children}</div>
  </section>
}

export function ProjectEditor({ existing, onSaved }: { existing?: Project; onSaved: (project: Project) => Promise<void> }) {
  const { profile } = useAuth()
  const navigate = useNavigate()
  const draftKey = projectDraftKey(profile!.user.id, existing)
  const [initial] = useState(() => readProjectDraft(draftKey))
  const [params] = useSearchParams()
  const startModel = !existing && /^\d{4}$/.test(params.get('model') ?? '') ? params.get('model')! : ''
  const [fields, setFields] = useState<ProjectFields>(initial?.fields ?? (existing ? fieldsOf(existing) : { ...emptyProjectFields(), ...(startModel ? { modelMode: 'existing' as const, code: startModel } : {}) }))
  const [step, setStep] = useState(initial?.step ?? 0)
  const [direction, setDirection] = useState<'forward' | 'back'>('forward')
  const [persisted, setPersisted] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [warning, setWarning] = useState<'draft' | 'publish' | null>(null)
  const [codeReason, setCodeReason] = useState('')
  const [codeReasonError, setCodeReasonError] = useState('')
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [models, setModels] = useState<ModelInfo[] | undefined>()
  // The serial prefix follows the name until the Director types one.
  const [prefixEdited, setPrefixEdited] = useState(!!existing || !!initial?.fields.serialPrefix)
  const titleRef = useRef<HTMLHeadingElement>(null)
  const previousStep = useRef(step)
  const pendingFocus = useRef<string | null>(null)
  const formRef = useRef<HTMLFormElement>(null)
  const cancelPath = existing ? `/director/projects/${existing.code}` : '/director'
  const context = { models, existing }
  const publishingIssues = validateProject(fields, true, context)
  const chosen = fields.modelMode === 'existing' && !existing ? models?.find((model) => model.code === fields.code) : undefined
  const takenPrefixes = new Set((models ?? []).filter((model) => model.code !== (existing?.modelCode ?? existing?.code)).map((model) => model.serialPrefix))
  const prefixShown = chosen?.serialPrefix ?? (fields.serialPrefix || suggestPrefix(fields.name, takenPrefixes, fields.code))
  const firstSerial = existing ? 0 : chosen ? chosen.lastSerial + 1 : 1
  // Serials end in the model code: a placeholder until all four digits are in.
  const modelShown = /^\d{4}$/.test(fields.code) ? fields.code : 'XXXX'
  const machinesPreview = existing ? (existing.machineNames ?? []).join(', ') : !prefixShown ? '' : modelShown === 'XXXX' ? `n-${prefixShown}XXXX`
    : serialRange(prefixShown, modelShown, Array.from({ length: fields.machineCount }, (_, index) => firstSerial + index))
  const internal = isInternal(fields)
  const machineReady = !machineFieldKeys.some((key) => key in publishingIssues)
  const clientReady = !clientFieldKeys.some((key) => key in publishingIssues)
  const publishReady = !Object.keys(publishingIssues).length

  useEffect(() => { setPersisted(writeProjectDraft(draftKey, fields, step)) }, [draftKey, fields, step])
  useEffect(() => { let live = true; listModels().then((value) => { if (live) setModels(value.models) }).catch(() => undefined); return () => { live = false } }, [])
  // An order of an existing model carries the model's name.
  useEffect(() => { if (chosen && fields.name !== chosen.name) setFields((old) => ({ ...old, name: chosen.name })) }, [chosen?.code])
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
  // A field showing a message follows the typing: the message goes once resolved, and changes with the value.
  const clearResolvedIssue = (key: string, next: ProjectFields) => setErrors((old) => {
    if (!(key in old)) return old
    const now = validateProject(next, true, context)[key]
    if (now === old[key]) return old
    const remaining = { ...old }
    if (now) remaining[key] = now; else delete remaining[key]
    return remaining
  })
  const set = (key: keyof ProjectFields, value: string | number) => {
    const next = { ...fields, [key]: value }
    // A new model's prefix is suggested from its name until the Director types their own.
    if ((key === 'name' || key === 'code') && !prefixEdited && fields.modelMode !== 'existing') next.serialPrefix = suggestPrefix(next.name, takenPrefixes, next.code)
    if (key === 'serialPrefix') setPrefixEdited(true)
    setFields(next)
    clearResolvedIssue(key, next)
  }
  const chooseMode = (modelMode: ModelMode) => {
    setFields((old) => ({ ...old, modelMode, code: '', copyFrom: '', ...(modelMode === 'existing' ? { name: '', serialPrefix: '' } : {}) }))
    setPrefixEdited(false); setErrors({})
  }
  const chooseModel = (code: string) => {
    const model = models?.find((item) => item.code === code)
    setFields((old) => ({ ...old, code, name: model?.name ?? '' }))
    clearResolvedIssue('code', { ...fields, code })
  }
  const client = (key: Exclude<keyof NonNullable<ProjectFields['client']>, 'kind'>, value: string) => {
    const next = { ...fields, client: { ...fields.client!, [key]: value } }
    setFields((old) => ({ ...old, client: { ...old.client!, [key]: value } }))
    clearResolvedIssue(key === 'name' ? 'clientName' : key, next)
    if (key === 'email' || key === 'phone') clearResolvedIssue('contact', next)
  }
  // Internal or for a client: switching keeps what was typed, but an internal order saves no client details.
  const chooseAudience = (toInternal: boolean) => {
    setFields((old) => {
      const { kind: _kind, ...details } = old.client!
      return { ...old, client: toInternal ? { ...details, kind: 'internal' } : details }
    })
    setErrors((old) => Object.fromEntries(Object.entries(old).filter(([key]) => !CLIENT_ERRORS.includes(key))))
  }
  const validate = (publish: boolean) => {
    const issues = validateProject(fields, publish, context)
    setErrors(issues)
    const first = Object.keys(issues)[0]
    // The email-or-phone rule has no field of its own: focus goes to the email.
    if (first) { pendingFocus.current = first === 'contact' ? 'email' : first; go(machineFieldKeys.includes(first) ? 0 : 1); return false }
    return true
  }
  const save = async (publish = false, confirmed = false) => {
    if (busy) return
    // A published order keeps what publishing required.
    if (!validate(publish || (!!existing && existing.status !== 'Draft'))) { setError('Please correct the highlighted fields.'); return }
    if (existing && fields.code !== (existing.modelCode ?? existing.code) && !confirmed) { setCodeReasonError(''); setWarning(publish ? 'publish' : 'draft'); return }
    if (confirmed) {
      // The code change is recorded with why it was made.
      const issue = reasonIssue(codeReason, CODE_REASON)
      setCodeReasonError(issue ?? '')
      if (issue) return
    }
    setBusy(true); setError('')
    try {
      let project = await saveProject(fields, existing, confirmed, publish, confirmed ? codeReason : undefined)
      if (publish && existing) project = await projectAction(project, 'publish')
      clearProjectDraft(draftKey)
      await onSaved(project)
    } catch (failure) { setError(failure instanceof Error ? failure.message : 'Could not save project.') }
    finally { setBusy(false); setWarning(null) }
  }
  const field = (label: string, key: string, value: string, change: (value: string) => void, options: { type?: string; hint?: string; placeholder?: string; disabled?: boolean; optional?: boolean; also?: string; min?: string; max?: string } = {}) => <div key={key} className="min-w-0">
    <label htmlFor={`project-${key}`} className="mb-2 block text-small font-bold text-ink-soft">{label}{options.optional && <span className="ml-1.5 font-normal text-muted"> optional</span>}</label>
    <input id={`project-${key}`} name={key} className={control} aria-invalid={!!errors[key] || (!!options.also && !!errors[options.also])} aria-describedby={[errors[key] || options.hint ? `hint-${key}` : '', options.also && errors[options.also] ? `hint-${options.also}` : ''].filter(Boolean).join(' ') || undefined} type={options.type ?? 'text'} inputMode={key === 'code' ? 'numeric' : key === 'estimatedBudget' ? 'decimal' : undefined} value={value} onChange={(e) => change(e.target.value)} onInput={(e) => { if (options.type === 'date') change(e.currentTarget.value) }} disabled={options.disabled || busy} placeholder={options.placeholder} min={options.min} max={options.max} maxLength={options.type === 'date' ? undefined : MAX_LENGTH[key] ?? LIMITS.name} />
    <p id={`hint-${key}`} className={`mt-2 min-h-4 text-small leading-relaxed ${errors[key] ? 'text-danger-ink' : 'text-muted'}`}>{errors[key] ?? options.hint ?? '\u00a0'}</p>
  </div>

  return <form ref={formRef} className="mx-auto max-w-[1120px]" onSubmit={(e) => { e.preventDefault(); void save() }} noValidate>
    <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
      <Link className="inline-flex items-center gap-2 text-small font-semibold text-muted hover:text-accent-ink" to={cancelPath}><ArrowLeft size={15} /> Back to projects</Link>
      <span role="status" className="inline-flex items-center gap-1.5 text-small text-muted"><ShieldCheck size={13} className={persisted ? 'text-positive-ink' : ''} />{persisted ? initial ? 'Progress restored · saved in this tab' : 'Progress saved in this tab' : 'Progress kept while this form is open'}</span>
    </div>
    <nav aria-label="Project creation steps" className={`${tw('surface')} mb-7 grid grid-cols-3 gap-1 p-2 sm:gap-2 sm:p-3`}>
      {steps.map(({ title, detail, icon: Icon }, index) => {
        const done = index === 0 ? machineReady : index === 1 ? clientReady : false
        const active = step === index
        return <button key={title} type="button" disabled={busy} aria-current={active ? 'step' : undefined} onClick={() => go(index)} className={`relative flex min-w-0 flex-col items-center gap-2 overflow-hidden rounded-xl px-2 py-3 text-center transition-[background-color,color,box-shadow] duration-300 focus-visible:outline-2 focus-visible:outline-accent-ink disabled:opacity-60 motion-reduce:transition-none sm:flex-row sm:gap-3 sm:px-4 sm:text-left ${active ? 'bg-accent/10 text-accent-ink' : 'text-muted hover:bg-surface-soft'}`}>
          <span className={`grid size-8 shrink-0 place-items-center rounded-lg transition-colors duration-300 motion-reduce:transition-none sm:size-10 sm:rounded-xl ${active ? 'bg-accent text-accent-on shadow-md shadow-accent/15' : done ? 'bg-positive-soft text-positive-ink' : 'bg-surface-soft text-muted'}`}>{done && !active ? <Check size={17} /> : <Icon size={18} />}</span>
          <span className="min-w-0"><span className="block text-small font-semibold max-[480px]:hidden">Step 0{index + 1}</span><span className="mt-0.5 block text-small font-extrabold sm:text-body">{title}</span><span className="mt-1 hidden truncate text-small font-normal text-muted lg:block">{detail}</span></span>
          {active && <span className="absolute inset-x-4 bottom-0 h-0.5 rounded-full bg-accent" />}
        </button>
      })}
    </nav>
    <PersistentMessage scope={`director-project-editor-${existing?.code ?? 'new'}-error`} text={error} onDismiss={() => setError('')} className="mb-5 rounded-xl bg-danger-soft p-4 text-body text-danger-ink" />
    <div key={step} className={direction === 'back' ? 'motion-safe:animate-[project-step-back_320ms_cubic-bezier(.22,1,.36,1)_both]' : 'motion-safe:animate-[project-step-in_320ms_cubic-bezier(.22,1,.36,1)_both]'}>
      <div className="mb-6 flex items-start justify-between gap-4"><div><p className="mb-2 text-small font-extrabold text-accent-ink">{step === 0 ? 'THE MODEL & ORDER' : step === 1 ? 'THE CLIENT' : 'THE BIG PICTURE'}</p><h2 ref={titleRef} tabIndex={-1} className="text-head font-extrabold tracking-tight text-ink outline-none sm:text-title">{step === 0 ? 'Give your project a foundation.' : step === 1 ? 'Connect the people behind it.' : 'One last look before launch.'}</h2><p className="mt-2 max-w-xl text-small leading-relaxed text-muted">{step === 0 ? 'Choose the model this order builds and how many machines, then set delivery and budget.' : step === 1 ? 'Say who the order is for and, for a client, how to reach them.' : 'Review the model, machines, planning and client together.'}</p></div><span className="shrink-0 rounded-lg bg-surface-soft px-2.5 py-1.5 text-small font-bold text-muted">{step + 1} / 3</span></div>
      {step < 2 ? <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,2fr)_minmax(250px,1fr)]">
        <div className="space-y-5">
          {step === 0 ? <>
            <FieldGroup icon={<Factory size={20} />} title="Model" detail={existing ? `Order ${existing.code.includes('-') ? `#${existing.orderNo}` : '#1'} of this model. Its name and prefix are the model's, shared by every order.` : 'The design this order builds. Part numbers and serials belong to the model.'}>
              {!existing && <div className="grid gap-2 sm:col-span-2 sm:grid-cols-3" role="radiogroup" aria-label="Model for this order">{MODES.map(({ mode, title, detail, icon: Icon }) => {
                const checked = fields.modelMode === mode
                const unavailable = mode !== 'new' && !models?.length
                return <button key={mode} type="button" role="radio" aria-checked={checked} disabled={busy || unavailable} onClick={() => chooseMode(mode)}
                  className={`flex min-h-16 cursor-pointer items-start gap-3 rounded-xl p-3 text-left ring-1 transition-[background-color,box-shadow] focus-visible:outline-2 focus-visible:outline-accent-ink disabled:cursor-not-allowed disabled:opacity-50 motion-reduce:transition-none ${checked ? 'bg-accent/10 ring-2 ring-accent-ink' : 'bg-surface-soft ring-line hover:bg-surface-hover'}`}>
                  <span className={`grid size-9 shrink-0 place-items-center rounded-lg ${checked ? 'bg-accent text-accent-on' : 'bg-surface text-accent-ink'}`}><Icon size={17} /></span>
                  <span className="min-w-0"><span className="block text-body font-extrabold text-ink">{title}</span><span className="mt-0.5 block text-small leading-snug text-muted">{detail}</span></span>
                </button>
              })}</div>}
              {fields.modelMode === 'existing' && !existing ? <div className="min-w-0 sm:col-span-2">
                <label htmlFor="project-code" className="mb-2 block text-small font-bold text-ink-soft">Model</label>
                <Select id="project-code" name="code" className={control} aria-invalid={!!errors.code} aria-describedby="hint-code" value={fields.code} disabled={busy} onChange={(event) => chooseModel(event.target.value)}>
                  <option value="">Choose a model…</option>
                  {models?.map((model) => <option key={model.code} value={model.code}>{model.code} · {model.name} · {model.serialPrefix} · {model.orders.length} {model.orders.length === 1 ? 'order' : 'orders'}</option>)}
                </Select>
                <p id="hint-code" className={`mt-2 min-h-4 text-small leading-relaxed ${errors.code ? 'text-danger-ink' : 'text-muted'}`}>{errors.code ?? (chosen ? `This becomes order #${chosen.nextOrderNo} of ${chosen.code}, with its own copy of the parts list (${chosen.parts} ${chosen.parts === 1 ? 'part' : 'parts'}).` : '\u00a0')}</p>
              </div> : <>
                {fields.modelMode === 'copy' && !existing && <div className="min-w-0 sm:col-span-2">
                  <label htmlFor="project-copyFrom" className="mb-2 block text-small font-bold text-ink-soft">Copy the parts list of</label>
                  <Select id="project-copyFrom" name="copyFrom" className={control} aria-invalid={!!errors.copyFrom} aria-describedby="hint-copyFrom" value={fields.copyFrom} disabled={busy} onChange={(event) => set('copyFrom', event.target.value)}>
                    <option value="">Choose a model…</option>
                    {models?.map((model) => <option key={model.code} value={model.code}>{model.code} · {model.name} · {model.parts} {model.parts === 1 ? 'part' : 'parts'}</option>)}
                  </Select>
                  <p id="hint-copyFrom" className={`mt-2 min-h-4 text-small leading-relaxed ${errors.copyFrom ? 'text-danger-ink' : 'text-muted'}`}>{errors.copyFrom ?? 'Parts are renumbered to the new model code; drawings are reused until the Designer replaces them.'}</p>
                </div>}
                {field('Model code', 'code', fields.code, (v) => set('code', v), { placeholder: 'e.g. 5069', hint: existing?.codeLocked ? 'Locked after the first committed import.' : existing && (existing.modelOrders ?? 1) > 1 ? 'Shared by every order of the model.' : 'Exactly 4 digits. Must be unique.', disabled: existing?.codeLocked || (!!existing && (existing.modelOrders ?? 1) > 1) })}
                {field('Model name', 'name', fields.name, (v) => set('name', v), { placeholder: 'e.g. Bolt press machine', hint: existing && (existing.modelOrders ?? 1) > 1 ? 'Renames the model for every order.' : 'A clear, descriptive name for the team.' })}
                {field('Serial prefix', 'serialPrefix', fields.serialPrefix, (v) => set('serialPrefix', v.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6)), { placeholder: prefixShown || 'e.g. BPM', hint: existing?.prefixLocked ? 'Fixed: machines of this model are being built.' : `Machines will be ${!prefixShown ? 'numbered from the prefix' : modelShown === 'XXXX' ? `n-${prefixShown}XXXX` : `1-${prefixShown}${modelShown}, 2-${prefixShown}${modelShown}…`}`, disabled: existing?.prefixLocked })}
              </>}
            </FieldGroup>
            <FieldGroup icon={<CalendarDays size={20} />} title="Machines, delivery & budget" detail="Delivery and budget are required when you publish the order.">
              {existing ? <div className="min-w-0 sm:col-span-2"><p className="mb-2 text-small font-bold text-ink-soft">Machines</p><p className="rounded-xl bg-surface-soft px-3.5 py-3 text-body font-bold text-ink">{existing.machineCount ?? 1} · {existing.machineNames?.join(', ')}<span className="mt-0.5 block text-small font-normal text-muted">Change how many on the project page.</span></p></div>
                : <div className="min-w-0 sm:col-span-2">
                  <label htmlFor="project-machineCount" className="mb-2 block text-small font-bold text-ink-soft">Machines to build</label>
                  <div className="flex items-center gap-2">
                    <button type="button" className={`${action} size-12 bg-surface-soft text-ink-soft hover:bg-surface-hover`} aria-label="One machine less" disabled={busy || fields.machineCount <= 1} onClick={() => set('machineCount', Math.max(1, fields.machineCount - 1))}><Minus size={18} /></button>
                    <input id="project-machineCount" name="machineCount" className={`${control} !w-24 text-center text-head font-extrabold`} type="number" inputMode="numeric" min={1} max={MAX_MACHINES} step={1} value={fields.machineCount} disabled={busy} aria-invalid={!!errors.machineCount} aria-describedby="hint-machineCount"
                      onChange={(event) => { const next = Math.floor(Number(event.target.value)); set('machineCount', Number.isFinite(next) ? Math.max(1, Math.min(MAX_MACHINES, next)) : 1) }} />
                    <button type="button" className={`${action} size-12 bg-surface-soft text-ink-soft hover:bg-surface-hover`} aria-label="One machine more" disabled={busy || fields.machineCount >= MAX_MACHINES} onClick={() => set('machineCount', Math.min(MAX_MACHINES, fields.machineCount + 1))}><Plus size={18} /></button>
                  </div>
                  <p id="hint-machineCount" className={`mt-2 min-h-4 text-small leading-relaxed ${errors.machineCount ? 'text-danger-ink' : 'text-muted'}`}>{errors.machineCount ?? (machinesPreview ? `${machinesPreview} · serials are assigned when you save` : 'Every machine needs the whole parts list.')}</p>
                </div>}
              {field('Expected delivery date', 'expectedDeliveryDate', fields.expectedDeliveryDate ?? '', (v) => set('expectedDeliveryDate', v), { type: 'date', hint: 'The planned machine delivery date.', ...deliveryRange() })}
              {field('Estimated budget (INR)', 'estimatedBudget', fields.estimatedBudget ?? '', (v) => set('estimatedBudget', v), { placeholder: 'e.g. 750000', hint: 'Positive amount, up to 2 decimal places.' })}
            </FieldGroup>
          </> : <>
            <FieldGroup icon={<CircleHelp size={20} />} title="Who is this order for?">
              <div className="grid gap-2 sm:col-span-2 sm:grid-cols-2" role="radiogroup" aria-label="Who is this order for?">{AUDIENCES.map(({ internal: value, title, detail, icon: Icon }) => {
                const checked = internal === value
                return <button key={title} type="button" role="radio" aria-checked={checked} disabled={busy} onClick={() => chooseAudience(value)}
                  className={`flex min-h-16 cursor-pointer items-start gap-3 rounded-xl p-3 text-left ring-1 transition-[background-color,box-shadow] focus-visible:outline-2 focus-visible:outline-accent-ink disabled:cursor-not-allowed disabled:opacity-50 motion-reduce:transition-none ${checked ? 'bg-accent/10 ring-2 ring-accent-ink' : 'bg-surface-soft ring-line hover:bg-surface-hover'}`}>
                  <span className={`grid size-9 shrink-0 place-items-center rounded-lg ${checked ? 'bg-accent text-accent-on' : 'bg-surface text-accent-ink'}`}><Icon size={17} /></span>
                  <span className="min-w-0"><span className="block text-body font-extrabold text-ink">{title}</span><span className="mt-0.5 block text-small leading-snug text-muted">{detail}</span></span>
                </button>
              })}</div>
            </FieldGroup>
            {!internal && <>
              <FieldGroup icon={<Users size={20} />} title="Client & contact" detail="The client's name and an email or phone are needed before publishing.">
                {field('Client name', 'clientName', fields.client?.name ?? '', (v) => client('name', v), { placeholder: 'Contact person', hint: 'The primary contact for this machine.' })}
                {field('Company name', 'company', fields.client?.company ?? '', (v) => client('company', v), { optional: true, placeholder: 'Client company', hint: 'The business commissioning the project.' })}
                {field('Email', 'email', fields.client?.email ?? '', (v) => client('email', v), { type: 'email', placeholder: 'name@company.com', also: 'contact' })}
                {field('Phone', 'phone', fields.client?.phone ?? '', (v) => client('phone', v), { type: 'tel', placeholder: '+91 98765 43210', also: 'contact' })}
                {errors.contact && <p id="hint-contact" className="-mt-3 text-small leading-relaxed text-danger-ink sm:col-span-2">{errors.contact}</p>}
              </FieldGroup>
              <FieldGroup icon={<ShieldCheck size={20} />} title="Business details" detail="Optional information for your project records.">
                <div className="sm:col-span-2">{field('GST number', 'gst', fields.client?.gst ?? '', (v) => client('gst', v.toUpperCase()), { optional: true, placeholder: 'GST registration number' })}</div>
                <div className="min-w-0 sm:col-span-2"><label htmlFor="project-address" className="mb-2 block text-small font-bold text-ink-soft">Address <span className="ml-1.5 font-normal text-muted">optional</span></label><textarea id="project-address" name="address" className={`${control} h-auto min-h-24 resize-y py-3`} disabled={busy} maxLength={LIMITS.longText} aria-invalid={!!errors.address} aria-describedby={errors.address ? 'hint-address' : undefined} value={fields.client?.address ?? ''} placeholder="Street, city, state and postal code" onChange={(e) => client('address', e.target.value)} />{errors.address && <p id="hint-address" className="mt-2 text-small leading-relaxed text-danger-ink">{errors.address}</p>}</div>
              </FieldGroup>
            </>}
          </>}
        </div>
        <aside className="space-y-4" aria-label="Project planning preview">
          <section className={`${tw('surface')} overflow-hidden`}><div className="bg-accent/5 p-5"><span className="mb-4 grid size-10 place-items-center rounded-xl bg-accent text-accent-on"><Layers3 size={20} /></span><p className="text-small font-extrabold tracking-[.14em] text-accent-ink">ORDER SNAPSHOT</p><h3 className="mt-2 break-words text-head font-extrabold text-ink">{fields.name || 'Your next model'}</h3><p className="mt-1 text-small text-muted">{fields.code ? `Model ${fields.code} · order #${existing ? existing.orderNo ?? 1 : chosen ? chosen.nextOrderNo : 1}` : 'The model code gives every part a home.'}</p></div><dl className="space-y-4 p-5"><div><dt className="text-small text-muted">Machines</dt><dd className="mt-1 break-words text-body font-bold text-ink">{existing ? existing.machineCount ?? 1 : fields.machineCount}{machinesPreview && <span className="block text-small font-semibold text-muted">{machinesPreview}</span>}</dd></div><div><dt className="text-small text-muted">Expected delivery</dt><dd className="mt-1 text-body font-bold text-ink">{formatDelivery(fields.expectedDeliveryDate)}</dd></div><div><dt className="text-small text-muted">Estimated budget</dt><dd className="mt-1 break-all text-body font-bold text-ink">{formatBudget(fields.estimatedBudget)}</dd></div>{internal ? <div><dt className="text-small text-muted">Client</dt><dd className="mt-1 text-body font-bold text-ink">Internal order</dd></div> : fields.client?.company && <div><dt className="text-small text-muted">Client company</dt><dd className="mt-1 break-words text-body font-bold text-ink">{fields.client.company}</dd></div>}</dl></section>
          <div className="rounded-xl bg-accent/5 p-5"><p className="flex items-center gap-2 text-small font-bold text-accent-ink">{step === 0 ? <Factory size={15} /> : <LockKeyhole size={15} />}{step === 0 ? 'Built around your model code' : 'Director-only details'}</p><p className="mt-2 text-small leading-relaxed text-muted">{step === 0 ? 'Assembly and part numbers start with the model code, in every order of the model. It becomes permanent after the first list import.' : internal ? 'The budget stays private in the Director workspace; other teams see the order as Internal.' : 'Client contacts and budget stay private in the Director workspace; other teams see only the company name.'}</p>{step === 0 && <p className="mt-4 rounded-lg bg-surface px-3 py-2.5 font-mono text-small font-semibold text-accent-ink">{fields.code || 'XXXX'}<span className="text-muted">-001-001</span></p>}</div>
        </aside>
      </div> : <ProjectReview fields={fields} machines={machinesPreview} onEdit={go} existing={existing} />}
    </div>
    <footer className="mt-7 flex flex-wrap items-center gap-3 border-t border-line-soft pt-5">
      {step > 0 ? <button type="button" disabled={busy} onClick={() => go(step - 1)} className={`${action} bg-surface text-ink-soft hover:bg-surface-hover`}><ArrowLeft size={16} /> Back</button> : <Link className={`${action} bg-surface text-ink-soft hover:bg-surface-hover`} to={cancelPath}>Cancel</Link>}
      <button type="button" disabled={busy} onClick={() => { clearProjectDraft(draftKey); navigate(cancelPath) }} className="mr-auto inline-flex items-center gap-1.5 rounded-lg px-1 py-2 text-small text-muted hover:text-danger-ink focus-visible:outline-2 focus-visible:outline-accent-ink"><RotateCcw size={13} /> Discard progress</button>
      <button type="submit" disabled={busy} className={`${action} bg-surface text-accent-ink shadow-sm hover:bg-surface-hover max-[480px]:flex-1`}>{busy ? <LoaderCircle size={16} className="animate-spin motion-reduce:animate-none" /> : <Save size={16} />}{busy ? 'Saving…' : existing ? 'Save changes' : 'Save draft'}</button>
      {step < 2 ? <button type="button" disabled={busy} className={`${action} bg-accent text-accent-on shadow-md shadow-accent/10 hover:bg-[var(--accent-hover)] max-[480px]:flex-1`} onClick={() => { if (validate(false)) { setError(''); go(step + 1) } }}>Continue <ArrowRight size={16} /></button> : (!existing || existing.status === 'Draft') && <button type="button" disabled={busy} className={`${action} bg-accent text-accent-on shadow-md shadow-accent/10 hover:bg-[var(--accent-hover)] max-[480px]:flex-1`} onClick={() => void save(true)}>{publishReady ? <CheckCircle2 size={16} /> : <Rocket size={16} />} Save and publish</button>}
    </footer>
    {warning && <div className="fixed inset-0 z-[100] grid place-items-center bg-black/55 p-4" role="presentation"><div onKeyDown={(event) => { if (event.key === 'Escape' && !busy) setWarning(null); if (event.key === 'Tab') { const controls = event.currentTarget.querySelectorAll('textarea:not(:disabled), button:not(:disabled)'); const first = controls[0] as HTMLElement; const last = controls[controls.length - 1] as HTMLElement; if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus() } else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus() } } }} role="alertdialog" aria-modal="true" aria-labelledby="code-warning" className="w-full max-w-md rounded-xl border border-line bg-surface p-5 shadow-[var(--float)] sm:p-6"><h2 id="code-warning" className="border-b border-line-soft pb-4 text-head font-bold">Change machine code?</h2><p className="mt-4 text-body leading-relaxed text-ink-soft">The model code will change from {existing?.modelCode ?? existing?.code} to {fields.code}. Use the new code in future workbooks. This change is allowed only before the first import.</p><label htmlFor="code-reason" className="mt-5 mb-2 block text-small font-bold text-ink-soft">{CODE_REASON}</label><textarea id="code-reason" autoFocus rows={2} className={`${control} h-auto resize-y py-2.5`} disabled={busy} maxLength={LIMITS.reason} aria-invalid={!!codeReasonError} aria-describedby={codeReasonError ? 'code-reason-error' : undefined} value={codeReason} onChange={(event) => { setCodeReason(event.target.value); if (codeReasonError) setCodeReasonError(reasonIssue(event.target.value, CODE_REASON) ?? '') }} />{codeReasonError && <p id="code-reason-error" className="mt-2 text-small leading-relaxed text-danger-ink">{codeReasonError}</p>}<div className="mt-6 flex justify-end gap-3 border-t border-line-soft pt-5"><button type="button" disabled={busy} className={tw('button button-secondary')} onClick={() => setWarning(null)}>Cancel</button><button type="button" disabled={busy} className={tw('button button-primary')} onClick={() => void save(warning === 'publish', true)}>Confirm change</button></div></div></div>}
  </form>
}
