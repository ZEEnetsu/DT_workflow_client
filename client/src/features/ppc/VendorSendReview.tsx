import { useState } from 'react'
import { X } from 'lucide-react'
import { MATERIAL_UNITS, instructionWords, type MaterialTerms, type MaterialUnit, type VendorMailTerms } from '../../domain/vendor-terms'
import type { Part, Vendor } from '../../domain/types'
import { dialogClass, fieldClass, useModal } from '../../shared/components/Dialog'
import { tw } from '../../shared/styles/classes'

export interface SendGroup { vendorCode: string; parts: Part[] }
export type SendTerms = Record<string, VendorMailTerms>

export function sendGroups(kind: 'rfq' | 'order', parts: Part[]): SendGroup[] {
  const groups = new Map<string, Part[]>()
  for (const part of parts) {
    const flow = part.ppc.vendor
    if (!flow) continue
    const codes = kind === 'rfq' ? flow.selectedVendorCodes.filter((code) => code && !flow.rfqSentTo?.[code]) : flow.winningVendorCode ? [flow.winningVendorCode] : []
    for (const code of codes) groups.set(code, [...groups.get(code) ?? [], part])
  }
  return [...groups].map(([vendorCode, lines]) => ({ vendorCode, parts: lines }))
}

export function initialSendTerms(groups: SendGroup[], kind: 'rfq' | 'order'): SendTerms {
  return Object.fromEntries(groups.map(({ vendorCode, parts }) => {
    const previous = kind === 'order' ? parts[0]?.ppc.vendor?.rfqTermsByVendor?.[vendorCode] : undefined
    return [vendorCode, {
      instruction: previous?.instruction ?? '',
      materials: Object.fromEntries(parts.map((part) => {
        const stored = part.ppc.vendor?.rfqTermsByVendor?.[vendorCode]?.material
        return [part.id, stored?.source === 'house' ? stored : { source: 'vendor' }]
      })),
    }]
  }))
}

export function termsIssues(groups: SendGroup[], values: SendTerms): string[] {
  return groups.flatMap(({ vendorCode, parts }) => {
    const terms = values[vendorCode]
    const words = instructionWords(terms?.instruction ?? '')
    const errors = !words || words > 250 ? [`${vendorCode}: instruction must contain 1 to 250 words.`] : []
    for (const part of parts) {
      const material = terms?.materials[part.id]
      if (!material) errors.push(`${part.partNo}: choose who supplies the raw material.`)
      else if (material.source === 'house' && (!material.specification.trim() || !Number.isFinite(material.quantity) || material.quantity < 0 || !MATERIAL_UNITS.includes(material.unit))) errors.push(`${part.partNo}: enter material, quantity and unit.`)
      else if (material.source === 'house' && (material.expectedReturn === undefined || !Number.isFinite(material.expectedReturn) || material.expectedReturn < 0 || material.expectedReturn > material.quantity)) errors.push(`${part.partNo}: enter an expected return from 0 to ${material.quantity} ${material.unit}.`)
    }
    return errors
  })
}

function MaterialCard({ part, material, onChange, showErrors }: { part: Part; material: MaterialTerms; onChange: (patch: Record<string, unknown> | MaterialTerms) => void; showErrors: boolean }) {
  const field = (label: string, child: React.ReactNode, error?: string) => <label className="grid gap-1 text-small font-semibold text-ink-soft">{label}{child}{showErrors && error && <span className="text-small font-normal text-danger-ink">{error}</span>}</label>
  const house = material.source === 'house'
  const badSpec = house && !material.specification.trim()
  const badQty = house && (!Number.isFinite(material.quantity) || material.quantity < 0)
  const badUnit = house && !MATERIAL_UNITS.includes(material.unit)
  const badReturn = house && (material.expectedReturn === undefined || !Number.isFinite(material.expectedReturn) || material.expectedReturn < 0 || material.expectedReturn > material.quantity)
  return <div className="rounded-lg border border-line bg-surface p-3">
    <h4 className="text-small font-bold text-ink">{part.partNo} · {part.partName}</h4>
    <div className="mt-3 grid gap-3 sm:grid-cols-2">
      {field('Raw material supplied by', <select className={fieldClass} value={material.source} onChange={(event) => onChange(event.target.value === 'house' ? { source: 'house', specification: part.material, quantity: Number.NaN, unit: '' as MaterialUnit, expectedReturn: undefined } : { source: 'vendor' })}><option value="vendor">Vendor</option><option value="house">Denso Tech</option></select>)}
      {house && <>
        {field('Material specification', <input className={fieldClass} value={material.specification} aria-invalid={showErrors && badSpec} onChange={(event) => onChange({ specification: event.target.value })} />, badSpec ? 'Enter the raw material specification.' : undefined)}
        {field('Supplied quantity', <input className={fieldClass} type="number" min="0" step="any" inputMode="decimal" value={Number.isNaN(material.quantity) ? '' : material.quantity} aria-invalid={showErrors && badQty} onChange={(event) => onChange({ quantity: event.target.value === '' ? Number.NaN : Number(event.target.value) })} />, badQty ? 'Enter a quantity of zero or more.' : undefined)}
        {field('Unit', <select className={fieldClass} value={material.unit} aria-invalid={showErrors && badUnit} onChange={(event) => onChange({ unit: event.target.value as MaterialUnit })}><option value="">Choose unit</option>{MATERIAL_UNITS.map((unit) => <option key={unit} value={unit}>{unit}</option>)}</select>, badUnit ? 'Choose a unit.' : undefined)}
        {field('Dimension or size note · optional', <input className={fieldClass} value={material.sizeNote ?? ''} onChange={(event) => onChange({ sizeNote: event.target.value })} />)}
        {field('Expected leftover return', <input className={fieldClass} type="number" min="0" max={Number.isFinite(material.quantity) ? material.quantity : undefined} step="any" inputMode="decimal" value={material.expectedReturn ?? ''} aria-invalid={showErrors && badReturn} onChange={(event) => onChange({ expectedReturn: event.target.value === '' ? undefined : Number(event.target.value) })} />, badReturn ? `Enter a return from 0 to ${Number.isFinite(material.quantity) ? material.quantity : 'the supplied quantity'} ${material.unit || 'units'}.` : undefined)}
        <p className="sm:col-span-2 text-small text-muted">Enter 0 if no leftover material is expected.</p>
      </>}
    </div>
  </div>
}

function InstructionField({ id, value, onChange, showErrors, shared = false }: { id: string; value: string; onChange: (value: string) => void; showErrors: boolean; shared?: boolean }) {
  const words = instructionWords(value)
  const invalid = showErrors && (!words || words > 250)
  return <>
    <label className="block text-small font-bold text-ink-soft" htmlFor={id}>Instruction to vendor · required · 250 words maximum</label>
    <textarea id={id} className={`${fieldClass} mt-1.5 min-h-24`} value={value} aria-invalid={invalid} aria-describedby={invalid ? `${id}-error` : undefined} onChange={(event) => onChange(event.target.value)} />
    {invalid && <p id={`${id}-error`} className="mt-1 text-small text-danger-ink">Enter 1 to 250 words for {shared ? 'every vendor email' : 'this vendor email'}.</p>}
    <p className="mt-1 text-right text-small text-muted">{words} / 250 words</p>
  </>
}

export function VendorTermsFields({ groups, vendors, values, onChange, showErrors, sharedRfqTerms = false }: { groups: SendGroup[]; vendors: Vendor[]; values: SendTerms; onChange: (value: SendTerms) => void; showErrors: boolean; sharedRfqTerms?: boolean }) {
  const update = (vendorCode: string, partId: string | null, patch: Record<string, unknown> | string) => {
    const group = values[vendorCode]
    if (!partId) {
      if (sharedRfqTerms) onChange(Object.fromEntries(groups.map(({ vendorCode: code }) => [code, { ...values[code], instruction: String(patch) }])))
      else onChange({ ...values, [vendorCode]: { ...group, instruction: String(patch) } })
      return
    }
    const next = { ...values }
    for (const code of sharedRfqTerms ? groups.filter(({ parts }) => parts.some((part) => part.id === partId)).map(({ vendorCode }) => vendorCode) : [vendorCode]) {
      const current = values[code]
      next[code] = { ...current, materials: { ...current.materials, [partId]: 'source' in (patch as object) ? patch as MaterialTerms : { ...current.materials[partId], ...(patch as Record<string, unknown>) } as MaterialTerms } }
    }
    onChange(next)
  }
  const uniqueParts = [...new Map(groups.flatMap(({ parts }) => parts.map((part) => [part.id, part] as const))).values()]
  return <div className="grid gap-5">
    {sharedRfqTerms && groups.length > 0 && <section className="rounded-xl border border-line-soft bg-surface-soft p-4" aria-label="Shared RFQ instruction">
      <h3 className="text-body font-bold text-ink">Instruction for all vendors</h3>
      <p className="mb-4 mt-1 text-small text-muted">This instruction will appear in every vendor email in this send.</p>
      <InstructionField id="instruction-all-rfq-vendors" value={values[groups[0].vendorCode].instruction} onChange={(instruction) => update(groups[0].vendorCode, null, instruction)} showErrors={showErrors} shared />
    </section>}
    {sharedRfqTerms && <section className="rounded-xl border border-line-soft bg-surface-soft p-4" aria-label="Raw material for RFQ parts">
      <h3 className="text-body font-bold text-ink">Raw material</h3>
      <p className="mt-1 text-small text-muted">Choose once per part. These terms apply to every vendor receiving that part's RFQ.</p>
      <div className="mt-4 grid gap-3">{uniqueParts.map((part) => {
        const vendorCode = groups.find(({ parts }) => parts.some((item) => item.id === part.id))!.vendorCode
        return <MaterialCard key={part.id} part={part} material={values[vendorCode].materials[part.id]} onChange={(patch) => update(vendorCode, part.id, patch)} showErrors={showErrors} />
      })}</div>
    </section>}
    {groups.map(({ vendorCode, parts }) => {
      const group = values[vendorCode]
      const recipient = vendors.find((vendor) => vendor.code === vendorCode)
      const name = recipient?.name ?? vendorCode
      return <section key={vendorCode} className="rounded-xl border border-line-soft bg-surface-soft p-4" aria-label={`Terms for ${name}`}>
        <h3 className="text-body font-bold text-ink">{name} · {parts.length} {parts.length === 1 ? 'part' : 'parts'}</h3>
        <p className="mt-1 break-all text-small text-muted">To: {recipient?.email ?? 'Recipient email unavailable'} · {vendorCode}</p>
        {!sharedRfqTerms && <div className="mt-4"><InstructionField id={`instruction-${vendorCode}`} value={group.instruction} onChange={(instruction) => update(vendorCode, null, instruction)} showErrors={showErrors} /></div>}
        {!sharedRfqTerms && <div className="mt-4 grid gap-3">{parts.map((part) => <MaterialCard key={part.id} part={part} material={group.materials[part.id]} onChange={(patch) => update(vendorCode, part.id, patch)} showErrors={showErrors} />)}</div>}
      </section>
    })}
  </div>
}

export function VendorSendReview({ kind, groups, vendors, onClose, onConfirm }: { kind: 'rfq' | 'order'; groups: SendGroup[]; vendors: Vendor[]; onClose: () => void; onConfirm: (terms: SendTerms) => Promise<void> }) {
  const [values, setValues] = useState(() => initialSendTerms(groups, kind))
  const [reviewing, setReviewing] = useState(false)
  const [attempted, setAttempted] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const modal = useModal(onClose, busy)
  const issues = termsIssues(groups, values)
  const submit = async (event: React.FormEvent) => {
    event.preventDefault(); setAttempted(true); setError('')
    if (issues.length) { setReviewing(false); return }
    if (!reviewing) { setReviewing(true); return }
    setBusy(true)
    try { await onConfirm(values); onClose() } catch (failure) { setError(failure instanceof Error ? failure.message : 'Could not send vendor mail.') } finally { setBusy(false) }
  }
  return <dialog {...modal} aria-labelledby="vendor-send-title" className={`${dialogClass} flex max-w-[760px] flex-col overflow-hidden`}>
    <header className="flex shrink-0 items-start justify-between gap-3 border-b border-line-soft pb-4"><div><p className="text-small font-bold text-accent-ink">PPC / vendor mail</p><h2 id="vendor-send-title" className="mt-1 text-head font-bold">{reviewing ? 'Review' : 'Prepare'} {kind === 'rfq' ? 'RFQ' : 'purchase order'}</h2><p className="mt-1 text-body text-muted">{groups.length} vendor {groups.length === 1 ? 'email' : 'emails'} · confirm instructions and material terms before sending.</p></div><button type="button" className={tw('icon-button')} aria-label="Close" disabled={busy} onClick={onClose}><X size={18} /></button></header>
    <form onSubmit={(event) => void submit(event)} className="flex min-h-0 flex-col">
      <div className="min-h-0 overflow-y-auto py-4"><fieldset disabled={busy || reviewing} className="border-0 p-0"><VendorTermsFields groups={groups} vendors={vendors} values={values} onChange={(next) => { setValues(next); setReviewing(false) }} showErrors={attempted} sharedRfqTerms={kind === 'rfq'} /></fieldset>{reviewing && <div className="mt-4 rounded-lg bg-accent-soft p-3 text-body text-ink"><p>The instruction and each part's material terms above will be included in every applicable vendor email.</p><p className="mt-2">In live vendor mail, anyone who receives a drawing link can open and download the file, including after forwarding.</p></div>}{attempted && issues.length > 0 && <p role="alert" className="mt-3 text-body text-danger-ink">{issues[0]}</p>}{error && <p role="alert" className="mt-3 text-body text-danger-ink">{error}</p>}</div>
      <footer className="flex shrink-0 justify-end gap-2 border-t border-line-soft pt-4"><button type="button" className={tw('button button-secondary')} disabled={busy} onClick={reviewing ? () => setReviewing(false) : onClose}>{reviewing ? 'Back' : 'Cancel'}</button><button type="submit" className={tw('button button-primary')} disabled={busy}>{busy ? 'Sending…' : reviewing ? `Send ${kind === 'rfq' ? 'RFQ' : 'PO'}` : 'Review email'}</button></footer>
    </form>
  </dialog>
}
