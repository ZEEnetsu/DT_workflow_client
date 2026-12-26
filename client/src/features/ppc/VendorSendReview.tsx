import { useState } from 'react'
import { MATERIAL_UNITS, instructionWords, type MaterialTerms, type MaterialUnit, type VendorMailTerms } from '../../domain/vendor-terms'
import type { Part, Vendor } from '../../domain/types'
import { orderQuantity } from '../../domain/model'
import { Select } from '../../shared/ui/Select'
import { Window, Group } from '../../shared/ui/Window'
import { Button } from '../../shared/ui/Button'
import { Field } from '../../shared/ui/Field'
import { Message } from '../../shared/ui/Message'

export interface SendGroup { vendorCode: string; parts: Part[] }

/** What a vendor email carries as attachments: every drawing, STEP and DXF of its parts, each file once. */
export function attachedLine(parts: Part[]) {
  const files = new Map<string, 'PDF' | 'STEP' | 'DXF'>()
  for (const part of parts) {
    if (part.drawing) files.set(part.drawing.id, 'PDF')
    if (part.step) files.set(part.step.id, 'STEP')
    if (part.dxf) files.set(part.dxf.id, 'DXF')
  }
  const kinds = (['PDF', 'STEP', 'DXF'] as const).filter((kind) => [...files.values()].includes(kind))
  return files.size ? `Attached: ${files.size} ${files.size === 1 ? 'file' : 'files'} (${kinds.join(', ')})` : 'No files attached'
}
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
  const house = material.source === 'house'
  const badSpec = house && !material.specification.trim()
  const badQty = house && (!Number.isFinite(material.quantity) || material.quantity < 0)
  const badUnit = house && !MATERIAL_UNITS.includes(material.unit)
  const badReturn = house && (material.expectedReturn === undefined || !Number.isFinite(material.expectedReturn) || material.expectedReturn < 0 || material.expectedReturn > material.quantity)
  return <section data-line className="grid gap-3">
    <h4 className="text-body font-semibold text-ink">{part.partNo} <span className="font-normal text-muted">{part.partName}</span></h4>
    <div className="grid gap-4 sm:grid-cols-2">
      <Field label="Raw material supplied by"><Select value={material.source} onChange={(event) => onChange(event.target.value === 'house' ? { source: 'house', specification: part.material, quantity: Number.NaN, unit: '' as MaterialUnit, expectedReturn: undefined } : { source: 'vendor' })}><option value="vendor">Vendor</option><option value="house">Denso Tech</option></Select></Field>
      {house && <>
        <Field label="Material specification" error={showErrors && badSpec && 'Enter the raw material specification.'}><input value={material.specification} onChange={(event) => onChange({ specification: event.target.value })} /></Field>
        <Field label="Supplied quantity" error={showErrors && badQty && 'Enter a quantity of zero or more.'}><input type="number" min="0" step="any" inputMode="decimal" value={Number.isNaN(material.quantity) ? '' : material.quantity} onChange={(event) => onChange({ quantity: event.target.value === '' ? Number.NaN : Number(event.target.value) })} /></Field>
        <Field label="Unit" error={showErrors && badUnit && 'Choose a unit.'}><Select value={material.unit} onChange={(event) => onChange({ unit: event.target.value as MaterialUnit })}><option value="">Choose unit</option>{MATERIAL_UNITS.map((unit) => <option key={unit} value={unit}>{unit}</option>)}</Select></Field>
        <Field label="Dimension or size note" optional><input value={material.sizeNote ?? ''} onChange={(event) => onChange({ sizeNote: event.target.value })} /></Field>
        <Field label="Expected leftover return" hint="Enter 0 if no leftover material is expected." error={showErrors && badReturn && `Enter a return from 0 to ${Number.isFinite(material.quantity) ? material.quantity : 'the supplied quantity'} ${material.unit || 'units'}.`}><input type="number" min="0" max={Number.isFinite(material.quantity) ? material.quantity : undefined} step="any" inputMode="decimal" value={material.expectedReturn ?? ''} onChange={(event) => onChange({ expectedReturn: event.target.value === '' ? undefined : Number(event.target.value) })} /></Field>
      </>}
    </div>
  </section>
}

function InstructionField({ id, value, onChange, showErrors, shared = false }: { id: string; value: string; onChange: (value: string) => void; showErrors: boolean; shared?: boolean }) {
  const words = instructionWords(value)
  return <Field label={shared ? 'Instruction for all vendors' : 'Instruction to vendor'} aside={`${words} / 250 words`} hint={`Required, 250 words maximum.${shared ? ' It appears in every vendor email of this send.' : ''}`}
    error={showErrors && (!words || words > 250) && `Enter 1 to 250 words for ${shared ? 'every vendor email' : 'this vendor email'}.`}>
    <textarea id={id} className="min-h-24" required value={value} onChange={(event) => onChange(event.target.value)} />
  </Field>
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
  return <div className="grid gap-6">
    {sharedRfqTerms && groups.length > 0 && <section aria-label="Shared RFQ instruction">
      <InstructionField id="instruction-all-rfq-vendors" value={values[groups[0].vendorCode].instruction} onChange={(instruction) => update(groups[0].vendorCode, null, instruction)} showErrors={showErrors} shared />
    </section>}
    {sharedRfqTerms && <Group label="Raw material for RFQ parts" title="Raw material" line="Choose once per part. These terms apply to every vendor receiving that part's RFQ.">
      {uniqueParts.map((part) => {
        const vendorCode = groups.find(({ parts }) => parts.some((item) => item.id === part.id))!.vendorCode
        return <MaterialCard key={part.id} part={part} material={values[vendorCode].materials[part.id]} onChange={(patch) => update(vendorCode, part.id, patch)} showErrors={showErrors} />
      })}
    </Group>}
    {sharedRfqTerms && <Group title="Goes to"><ul className="pn-rows">{groups.map(({ vendorCode, parts }) => {
      const recipient = vendors.find((vendor) => vendor.code === vendorCode)
      return <li key={vendorCode} aria-label={`Terms for ${recipient?.name ?? vendorCode}`}><div><b>{recipient?.name ?? vendorCode}</b><small>{recipient?.email ?? 'Recipient email unavailable'} · {vendorCode}</small><small>{attachedLine(parts)}</small></div><span>{parts.length} {parts.length === 1 ? 'part' : 'parts'}</span></li>
    })}</ul></Group>}
    {!sharedRfqTerms && groups.map(({ vendorCode, parts }) => {
      const group = values[vendorCode]
      const recipient = vendors.find((vendor) => vendor.code === vendorCode)
      const name = recipient?.name ?? vendorCode
      return <Group key={vendorCode} label={`Terms for ${name}`} title={name} aside={`${parts.length} ${parts.length === 1 ? 'part' : 'parts'}`} line={`To: ${recipient?.email ?? 'recipient email unavailable'} · ${vendorCode} · ${attachedLine(parts)}`}>
        <InstructionField id={`instruction-${vendorCode}`} value={group.instruction} onChange={(instruction) => update(vendorCode, null, instruction)} showErrors={showErrors} />
        {parts.map((part) => <MaterialCard key={part.id} part={part} material={group.materials[part.id]} onChange={(patch) => update(vendorCode, part.id, patch)} showErrors={showErrors} />)}
      </Group>
    })}
  </div>
}

export function VendorSendReview({ kind, groups, vendors, onClose, onConfirm }: { kind: 'rfq' | 'order'; groups: SendGroup[]; vendors: Vendor[]; onClose: () => void; onConfirm: (terms: SendTerms) => Promise<void> }) {
  const [values, setValues] = useState(() => initialSendTerms(groups, kind))
  const [reviewing, setReviewing] = useState(false)
  const [attempted, setAttempted] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const issues = termsIssues(groups, values)
  const submit = async (event: React.FormEvent) => {
    event.preventDefault(); setAttempted(true); setError('')
    if (issues.length) { setReviewing(false); return }
    if (!reviewing) { setReviewing(true); return }
    setBusy(true)
    try { await onConfirm(values); onClose() } catch (failure) { setError(failure instanceof Error ? failure.message : 'Could not send vendor mail.') } finally { setBusy(false) }
  }
  // A direct order may go without a unit price: the review names those parts before anything is sent.
  const unpriced = kind === 'order' ? groups.flatMap((group) => group.parts).filter((part) => {
    const flow = part.ppc.vendor
    return !flow?.quotes.find((quote) => quote.vendorCode === flow.winningVendorCode)?.price?.trim()
  }) : []
  // Partial ordering: a PO for part of what is still to order (or more, as spare) is named before it goes.
  const partial = kind === 'order' ? groups.flatMap((group) => group.parts).flatMap((part) => {
    const qty = part.ppc.vendor?.poQty, toOrder = orderQuantity(part)
    if (qty === undefined || qty === toOrder) return []
    return [`${part.partNo}: ${qty} of ${toOrder} pcs${qty < toOrder ? `, ${toOrder - qty} stay to order` : `, ${qty - toOrder} spare`}`]
  }) : []
  return <Window id="vendor-send" size="l" title={`${reviewing ? 'Review' : 'Prepare'} ${kind === 'rfq' ? 'RFQ' : 'purchase order'}`} line={`${groups.length} vendor ${groups.length === 1 ? 'email' : 'emails'}. Nothing is sent before you have reviewed it.`} busy={busy} onClose={onClose} onSubmit={(event) => void submit(event)}
    actions={<><Button disabled={busy} onClick={reviewing ? () => setReviewing(false) : onClose}>{reviewing ? 'Back' : 'Cancel'}</Button><Button type="submit" kind="main" busy={busy} busyLabel="Sending…">{reviewing ? `Send ${kind === 'rfq' ? 'RFQ' : 'PO'}` : 'Review email'}</Button></>}>
    {reviewing && <Message signal="todo" live={false} title="Check before sending">The instruction and each part's material terms below go into every applicable vendor email. Each email carries its parts' drawings, STEP and DXF files as attachments; anyone who receives it can keep and forward them.</Message>}
    {reviewing && unpriced.length > 0 && <Message signal="todo" live={false} title={unpriced.length === 1 ? 'One part has no unit price' : `${unpriced.length} parts have no unit price`}>{unpriced.map((part) => part.partNo).join(', ')}: the PO shows “—” for {unpriced.length === 1 ? 'its price' : 'their prices'} and no order total. You can record a price later in the part’s details; it is not emailed.</Message>}
    {reviewing && partial.length > 0 && <Message signal="todo" live={false} title={partial.length === 1 ? 'Part of the quantity' : `${partial.length} parts ordered in part`}>{partial.join('; ')}.{partial.some((line) => line.endsWith('stay to order')) ? ' What stays to order remains on Get quotation for its next purchase order.' : ''}</Message>}
    <fieldset disabled={busy || reviewing}><VendorTermsFields groups={groups} vendors={vendors} values={values} onChange={(next) => { setValues(next); setReviewing(false) }} showErrors={attempted} sharedRfqTerms={kind === 'rfq'} /></fieldset>
    {attempted && issues.length > 0 && <Message>{issues[0]}</Message>}
    {error && <Message>{error}</Message>}
  </Window>
}
