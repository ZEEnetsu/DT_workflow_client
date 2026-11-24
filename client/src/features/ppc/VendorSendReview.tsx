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

export function VendorTermsFields({ groups, vendors, values, onChange, showErrors }: { groups: SendGroup[]; vendors: Vendor[]; values: SendTerms; onChange: (value: SendTerms) => void; showErrors: boolean }) {
  const update = (vendorCode: string, partId: string | null, patch: Record<string, unknown> | string) => {
    const group = values[vendorCode]
    onChange({ ...values, [vendorCode]: partId ? { ...group, materials: { ...group.materials, [partId]: 'source' in (patch as object) ? patch as MaterialTerms : { ...group.materials[partId], ...(patch as Record<string, unknown>) } as MaterialTerms } } : { ...group, instruction: String(patch) } })
  }
  return <div className="grid gap-5">
    {groups.map(({ vendorCode, parts }) => {
      const group = values[vendorCode]
      const recipient = vendors.find((vendor) => vendor.code === vendorCode)
      const name = recipient?.name ?? vendorCode
      const words = instructionWords(group.instruction)
      const instructionError = showErrors && (!words || words > 250)
      return <section key={vendorCode} className="rounded-xl border border-line-soft bg-surface-soft p-4" aria-label={`Terms for ${name}`}>
        <h3 className="text-sm font-bold text-ink">{name} · {parts.length} {parts.length === 1 ? 'part' : 'parts'}</h3>
        <p className="mt-1 break-all text-xs text-muted">To: {recipient?.email ?? 'Recipient email unavailable'} · {vendorCode}</p>
        <label className="mt-4 block text-xs font-bold text-ink-soft" htmlFor={`instruction-${vendorCode}`}>Instruction to vendor · required · 250 words maximum</label>
        <textarea id={`instruction-${vendorCode}`} className={`${fieldClass} mt-1.5 min-h-24`} value={group.instruction} aria-invalid={instructionError} aria-describedby={instructionError ? `instruction-error-${vendorCode}` : undefined} onChange={(event) => update(vendorCode, null, event.target.value)} />
        {instructionError && <p id={`instruction-error-${vendorCode}`} className="mt-1 text-xs text-danger-ink">Enter 1 to 250 words for this vendor email.</p>}
        <p className="mt-1 text-right text-xs text-muted">{words} / 250 words</p>
        <div className="mt-4 grid gap-3">{parts.map((part) => {
          const material = group.materials[part.id]
          const field = (label: string, child: React.ReactNode, error?: string) => <label className="grid gap-1 text-xs font-semibold text-ink-soft">{label}{child}{showErrors && error && <span className="text-[11px] font-normal text-danger-ink">{error}</span>}</label>
          const house = material.source === 'house'
          const badSpec = house && !material.specification.trim()
          const badQty = house && (!Number.isFinite(material.quantity) || material.quantity < 0)
          const badUnit = house && !MATERIAL_UNITS.includes(material.unit)
          const badReturn = material.source === 'house' && (material.expectedReturn === undefined || !Number.isFinite(material.expectedReturn) || material.expectedReturn < 0 || material.expectedReturn > material.quantity)
          return <div key={part.id} className="rounded-lg border border-line bg-surface p-3">
            <h4 className="text-xs font-bold text-ink">{part.partNo} · {part.partName}</h4>
            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              {field('Raw material supplied by', <select className={fieldClass} value={material.source} onChange={(event) => update(vendorCode, part.id, event.target.value === 'house' ? { source: 'house', specification: part.material, quantity: Number.NaN, unit: '' as MaterialUnit, expectedReturn: undefined } : { source: 'vendor' })}><option value="vendor">Vendor</option><option value="house">Denso Tech</option></select>)}
              {house && <>
                {field('Material specification', <input className={fieldClass} value={material.specification} aria-invalid={showErrors && badSpec} onChange={(event) => update(vendorCode, part.id, { specification: event.target.value })} />, badSpec ? 'Enter the raw material specification.' : undefined)}
                {field('Supplied quantity', <input className={fieldClass} type="number" min="0" step="any" inputMode="decimal" value={Number.isNaN(material.quantity) ? '' : material.quantity} aria-invalid={showErrors && badQty} onChange={(event) => update(vendorCode, part.id, { quantity: event.target.value === '' ? Number.NaN : Number(event.target.value) })} />, badQty ? 'Enter a quantity of zero or more.' : undefined)}
                {field('Unit', <select className={fieldClass} value={material.unit} aria-invalid={showErrors && badUnit} onChange={(event) => update(vendorCode, part.id, { unit: event.target.value as MaterialUnit })}><option value="">Choose unit</option>{MATERIAL_UNITS.map((unit) => <option key={unit} value={unit}>{unit}</option>)}</select>, badUnit ? 'Choose a unit.' : undefined)}
                {field('Dimension or size note · optional', <input className={fieldClass} value={material.sizeNote ?? ''} onChange={(event) => update(vendorCode, part.id, { sizeNote: event.target.value })} />)}
                {field('Expected leftover return', <input className={fieldClass} type="number" min="0" max={Number.isFinite(material.quantity) ? material.quantity : undefined} step="any" inputMode="decimal" value={material.expectedReturn ?? ''} aria-invalid={showErrors && badReturn} onChange={(event) => update(vendorCode, part.id, { expectedReturn: event.target.value === '' ? undefined : Number(event.target.value) })} />, badReturn ? `Enter a return from 0 to ${Number.isFinite(material.quantity) ? material.quantity : 'the supplied quantity'} ${material.unit || 'units'}.` : undefined)}
                <p className="sm:col-span-2 text-xs text-muted">Enter 0 if no leftover material is expected.</p>
              </>}
            </div>
          </div>
        })}</div>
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
    <header className="flex shrink-0 items-start justify-between gap-3 border-b border-line-soft pb-4"><div><p className="text-xs font-bold uppercase tracking-wide text-accent">PPC / vendor mail</p><h2 id="vendor-send-title" className="mt-1 text-xl font-bold">{reviewing ? 'Review' : 'Prepare'} {kind === 'rfq' ? 'RFQ' : 'purchase order'}</h2><p className="mt-1 text-sm text-muted">{groups.length} vendor {groups.length === 1 ? 'email' : 'emails'} · confirm instructions and material terms before sending.</p></div><button type="button" className={tw('icon-button')} aria-label="Close" disabled={busy} onClick={onClose}><X size={18} /></button></header>
    <form onSubmit={(event) => void submit(event)} className="flex min-h-0 flex-col">
      <div className="min-h-0 overflow-y-auto py-4"><fieldset disabled={busy || reviewing} className="border-0 p-0"><VendorTermsFields groups={groups} vendors={vendors} values={values} onChange={(next) => { setValues(next); setReviewing(false) }} showErrors={attempted} /></fieldset>{reviewing && <div className="mt-4 rounded-lg bg-accent-soft p-3 text-sm text-ink"><p>These instructions and material quantities will be included in each vendor email exactly as reviewed above.</p><p className="mt-2">In live vendor mail, anyone who receives a drawing link can open and download the file, including after forwarding.</p></div>}{attempted && issues.length > 0 && <p role="alert" className="mt-3 text-sm text-danger-ink">{issues[0]}</p>}{error && <p role="alert" className="mt-3 text-sm text-danger-ink">{error}</p>}</div>
      <footer className="flex shrink-0 justify-end gap-2 border-t border-line-soft pt-4"><button type="button" className={tw('button button-secondary')} disabled={busy} onClick={reviewing ? () => setReviewing(false) : onClose}>{reviewing ? 'Back' : 'Cancel'}</button><button type="submit" className={tw('button button-primary')} disabled={busy}>{busy ? 'Sending…' : reviewing ? `Send ${kind === 'rfq' ? 'RFQ' : 'PO'}` : 'Review email'}</button></footer>
    </form>
  </dialog>
}
