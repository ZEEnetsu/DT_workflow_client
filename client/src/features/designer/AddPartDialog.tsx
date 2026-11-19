import { PersistentMessage } from '../../shared/components/PersistentMessage'
import { useEffect, useRef, useState } from 'react'
import { modelCodeOf } from '../../domain/orders'
import { Plus, X } from 'lucide-react'
import { designIssues, PRIORITIES, type DesignKey } from '../../domain/design-rules'
import type { Part, PartKind, Priority } from '../../domain/types'
import { createPart, listAssemblies, type AssemblyChoice, type NewPart } from '../../lib/workflow-api'
import { dialogClass, fieldClass, useModal } from '../../shared/components/Dialog'
import { BusyIcon, Field } from '../../shared/components/ui'
import { tw } from '../../shared/styles/classes'

const NEW_ASSEMBLY = 'new'
type Fields = Omit<NewPart, 'quantity'> & { quantity: string }

/**
 * One part with the workbook's required columns (and the optional MFG details). The next free part
 * number is suggested per assembly; each field shows the server's own rule (design-rules.ts) as it is
 * typed, and the server applies the same rules as an import.
 */
export function AddPartDialog({ machineCode, kind: fixedKind, onClose, onCreated }: { machineCode: string; kind?: PartKind; onClose: () => void; onCreated: (part: Part) => void }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [choices, setChoices] = useState<{ assemblies: AssemblyChoice[]; nextAssemblyCode: string | null } | null>(null)
  const [assembly, setAssembly] = useState('')
  const [fields, setFields] = useState<Fields>({ kind: fixedKind ?? 'MFG', partNo: '', partName: '', assemblyName: '', priority: 'Normal', quantity: '1', material: '', hardening: '', surfaceTreatment: '', drawnBy: '' })
  // Messages show for fields already typed in, and for every field once Add part was pressed.
  const [touched, setTouched] = useState<ReadonlySet<DesignKey>>(new Set())
  const [submitted, setSubmitted] = useState(false)
  const form = useRef<HTMLFormElement>(null)
  const modal = useModal(onClose, busy)
  const set = <K extends keyof Fields>(key: K, value: Fields[K]) => {
    setFields((current) => ({ ...current, [key]: value }))
    if (key !== 'kind') setTouched((current) => new Set(current).add(key as DesignKey))
  }
  const quantity = /^\d+$/.test(fields.quantity.trim()) ? Number(fields.quantity.trim()) : fields.quantity.trim() ? Number.NaN : 0
  const issues = new Map(designIssues({ ...fields, quantity }, modelCodeOf(machineCode)).map((issue) => [issue.key, issue.message]))
  const issueOf = (key: DesignKey) => (submitted || touched.has(key)) ? issues.get(key) : undefined

  // Picking an assembly fills its name and next free number; a new assembly gets the next free code.
  const suggest = (code: string, list = choices) => {
    setAssembly(code)
    const existing = list?.assemblies.find((item) => item.code === code)
    setFields((current) => existing
      ? { ...current, assemblyName: existing.name, partNo: existing.nextPartNo ?? '' }
      : { ...current, assemblyName: '', partNo: list?.nextAssemblyCode ? `${modelCodeOf(machineCode)}-${list.nextAssemblyCode}-001` : '' })
  }
  const load = async (keep?: string) => {
    const list = await listAssemblies(machineCode)
    setChoices(list)
    suggest(keep ?? list.assemblies[0]?.code ?? NEW_ASSEMBLY, list)
  }
  useEffect(() => { load().catch((failure) => setError(failure instanceof Error ? failure.message : 'Could not load assemblies.')) }, [machineCode])

  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    if (busy) return
    setSubmitted(true)
    if (issues.size) {
      requestAnimationFrame(() => form.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus())
      return
    }
    setBusy(true); setError('')
    try {
      onCreated((await createPart(machineCode, { ...fields, quantity })).part)
    } catch (failure) {
      const message = failure instanceof Error ? failure.message : 'Could not add the part.'
      setError(message)
      // Someone may have taken the number meanwhile: offer the next free one.
      if (/already exists/.test(message)) await load(assembly).catch(() => undefined)
    } finally { setBusy(false) }
  }

  const mfg = fields.kind === 'MFG'
  const problem = (key: DesignKey) => {
    const message = issueOf(key)
    return message ? <span id={`add-part-${key}-error`} role="alert" className="mt-1.5 block text-xs font-medium text-danger-ink">{message}</span> : null
  }
  const invalid = (key: DesignKey) => ({ 'aria-invalid': !!issueOf(key), 'aria-describedby': issueOf(key) ? `add-part-${key}-error` : undefined })
  const text = (key: 'partNo' | 'partName' | 'material' | 'hardening' | 'surfaceTreatment' | 'drawnBy', label: string, required = true, hint?: string) => <div>
    <Field label={label} hint={hint}><input className={`${fieldClass} aria-invalid:outline-danger`} required={required} maxLength={1000} value={fields[key]} {...invalid(key)} onChange={(event) => set(key, event.target.value)} /></Field>
    {problem(key)}
  </div>
  return <dialog {...modal} aria-labelledby="add-part-title" className={`${dialogClass} max-w-[640px]`}>
    <div className="mb-6 flex items-start justify-between gap-4"><div><span className="text-xs font-bold uppercase tracking-widest text-accent">Model {modelCodeOf(machineCode)}</span><h2 id="add-part-title" className="mt-2 text-xl font-bold">Add part</h2></div><button type="button" className={tw('icon-button')} aria-label="Close add part" disabled={busy} onClick={onClose}><X size={18} /></button></div>
    <form ref={form} noValidate onSubmit={(event) => void submit(event)}>
      <fieldset disabled={busy || !choices} className="grid gap-4 sm:grid-cols-2">
        {!fixedKind && <Field label="List"><select className={fieldClass} value={fields.kind} onChange={(event) => set('kind', event.target.value as PartKind)}><option value="MFG">MFG · manufactured</option><option value="STD">STD · standard</option></select></Field>}
        <Field label="Assembly"><select className={fieldClass} value={assembly} onChange={(event) => suggest(event.target.value)}>{choices?.assemblies.map((item) => <option key={item.code} value={item.code} disabled={!item.nextPartNo}>{item.code} · {item.name}</option>)}{choices?.nextAssemblyCode && <option value={NEW_ASSEMBLY}>New assembly ({choices.nextAssemblyCode})</option>}</select></Field>
        {assembly === NEW_ASSEMBLY && <div><Field label="Assembly name"><input className={`${fieldClass} aria-invalid:outline-danger`} required maxLength={1000} value={fields.assemblyName} {...invalid('assemblyName')} onChange={(event) => set('assemblyName', event.target.value)} /></Field>{problem('assemblyName')}</div>}
        {text('partNo', 'Part number', true, 'Next free number in this assembly')}
        <div className="sm:col-span-2">{text('partName', 'Part name')}</div>
        <Field label="Priority"><select className={fieldClass} value={fields.priority} onChange={(event) => set('priority', event.target.value as Priority)}>{PRIORITIES.map((item) => <option key={item}>{item}</option>)}</select></Field>
        <div><Field label="Quantity"><input className={`${fieldClass} aria-invalid:outline-danger`} type="text" inputMode="numeric" required value={fields.quantity} {...invalid('quantity')} onChange={(event) => set('quantity', event.target.value)} /></Field>{problem('quantity')}</div>
        <div className="sm:col-span-2">{text('material', 'Material')}</div>
        {mfg && <>
          {text('hardening', 'Hardening · optional', false)}
          {text('surfaceTreatment', 'Surface treatment · optional', false)}
          {text('drawnBy', 'Drawn by · optional', false)}
        </>}
      </fieldset>
      <PersistentMessage scope="designer-add-part-error" text={error} onDismiss={() => setError('')} className="mt-4 rounded-xl bg-danger-soft p-3 text-sm text-danger-ink" />
      <div className="mt-6 flex justify-end gap-3"><button type="button" className={tw('button button-secondary')} disabled={busy} onClick={onClose}>Cancel</button><button type="submit" className={tw('button button-primary')} disabled={busy || !choices}><BusyIcon busy={busy} icon={Plus} />{busy ? 'Adding…' : 'Add part'}</button></div>
    </form>
  </dialog>
}
