import { PersistentMessage } from '../../shared/components/PersistentMessage'
import { useEffect, useRef, useState } from 'react'
import { modelCodeOf } from '../../domain/orders'
import { designIssues, PRIORITIES, type DesignKey } from '../../domain/design-rules'
import type { Part, PartKind, Priority } from '../../domain/types'
import { createPart, listAssemblies, type AssemblyChoice, type NewPart } from '../../lib/workflow-api'
import { Select } from '../../shared/ui/Select'
import { Window, Group } from '../../shared/ui/Window'
import { Button } from '../../shared/ui/Button'
import { Field } from '../../shared/ui/Field'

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
  const form = useRef<HTMLFieldSetElement>(null)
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
  const text = (key: 'partNo' | 'partName' | 'material' | 'hardening' | 'surfaceTreatment' | 'drawnBy', label: string, required = true, hint?: string) =>
    <Field label={label} hint={hint} optional={!required} error={issueOf(key)}><input required={required} maxLength={1000} value={fields[key]} onChange={(event) => set(key, event.target.value)} /></Field>
  return <Window id="add-part" size="l" title="Add part" line={`Model ${modelCodeOf(machineCode)}`} closeLabel="Close add part" busy={busy} onClose={onClose} onSubmit={(event) => void submit(event)}
    actions={<><Button disabled={busy} onClick={onClose}>Cancel</Button><Button type="submit" kind="main" disabled={!choices} busy={busy} busyLabel="Adding…">Add part</Button></>}>
    <fieldset ref={form} disabled={busy || !choices}><Group columns={2}>
      {!fixedKind && <Field label="List"><Select value={fields.kind} onChange={(event) => set('kind', event.target.value as PartKind)}><option value="MFG">MFG · manufactured</option><option value="STD">STD · standard</option></Select></Field>}
      <Field label="Assembly"><Select value={assembly} onChange={(event) => suggest(event.target.value)}>{choices?.assemblies.map((item) => <option key={item.code} value={item.code} disabled={!item.nextPartNo}>{item.code} · {item.name}</option>)}{choices?.nextAssemblyCode && <option value={NEW_ASSEMBLY}>New assembly ({choices.nextAssemblyCode})</option>}</Select></Field>
      {assembly === NEW_ASSEMBLY && <Field label="Assembly name" error={issueOf('assemblyName')}><input required maxLength={1000} value={fields.assemblyName} onChange={(event) => set('assemblyName', event.target.value)} /></Field>}
      {text('partNo', 'Part number', true, 'Next free number in this assembly')}
      <div className="ui-wide">{text('partName', 'Part name')}</div>
      <Field label="Priority"><Select value={fields.priority} onChange={(event) => set('priority', event.target.value as Priority)}>{PRIORITIES.map((item) => <option key={item}>{item}</option>)}</Select></Field>
      <Field label="Quantity" error={issueOf('quantity')}><input type="text" inputMode="numeric" required value={fields.quantity} onChange={(event) => set('quantity', event.target.value)} /></Field>
      <div className="ui-wide">{text('material', 'Material')}</div>
      {mfg && <>
        {text('hardening', 'Hardening', false)}
        {text('surfaceTreatment', 'Surface treatment', false)}
        {text('drawnBy', 'Drawn by', false)}
      </>}
    </Group></fieldset>
    <PersistentMessage scope="designer-add-part-error" text={error} onDismiss={() => setError('')} />
  </Window>
}
