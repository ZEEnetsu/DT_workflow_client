import { fieldClass } from '../../shared/components/Dialog'
import { money } from '../../shared/components/ui'
import type { StdPoTerms } from './std-api'

const fields = [
  ['paymentTerms', 'Payment terms'],
  ['freight', 'Freight'],
  ['delivery', 'Delivery'],
  ['warranty', 'Warranty'],
  ['packingAndForwarding', 'Packing and forwarding'],
] as const

export const poTermWordCount = (value: string) => value.trim().split(/\s+/u).filter(Boolean).length
export const poTermsInvalid = (terms: StdPoTerms) => fields.some(([key]) => poTermWordCount(terms[key] ?? '') > 50)
export const cleanPoTerms = (terms: StdPoTerms): StdPoTerms => Object.fromEntries(fields.map(([key]) => [key, terms[key]?.trim()]).filter(([, value]) => !!value))

/** Keep the review math aligned with the server's per-line paisa rounding. */
export function poTotals(lines: { price?: string; quantity: number }[]) {
  if (!lines.length || lines.some((line) => !line.price?.trim() || !Number.isFinite(Number(line.price)))) return null
  const subtotalPaise = lines.reduce((sum, line) => sum + Math.round(Number(line.price) * line.quantity * 100), 0)
  const gstPaise = Math.round(subtotalPaise * 18 / 100)
  return { subtotal: subtotalPaise / 100, gst: gstPaise / 100, grandTotal: (subtotalPaise + gstPaise) / 100 }
}

export function StdPoTotals({ totals }: { totals: ReturnType<typeof poTotals> }) {
  return totals ? <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-body tabular-nums"><dt className="text-muted">Subtotal</dt><dd className="text-right font-medium">{money(totals.subtotal)}</dd><dt className="text-muted">GST (18%)</dt><dd className="text-right font-medium">{money(totals.gst)}</dd><dt className="border-t border-line-soft pt-2 font-bold">Grand total</dt><dd className="border-t border-line-soft pt-2 text-right font-bold">{money(totals.grandTotal)}</dd></dl>
    : <p className="text-body text-ink-soft">Quantities only · GST 18%. Tax amount and total are not calculated until every part has a price.</p>
}

export function StdPoTermsFields({ id, value, onChange, disabled = false }: { id: string; value: StdPoTerms; onChange: (next: StdPoTerms) => void; disabled?: boolean }) {
  return <div className="grid gap-4 sm:grid-cols-2">{fields.map(([key, label]) => {
    const count = poTermWordCount(value[key] ?? '')
    const errorId = `${id}-${key}-error`
    return <div key={key} className={key === 'packingAndForwarding' ? 'sm:col-span-2' : undefined}>
      <label htmlFor={`${id}-${key}`} className="mb-1.5 block text-small font-bold text-ink-soft">{label} <span className="font-normal text-muted">(optional)</span></label>
      <textarea id={`${id}-${key}`} rows={2} className={`${fieldClass} resize-y aria-invalid:outline-danger`} value={value[key] ?? ''} disabled={disabled} aria-invalid={count > 50} aria-describedby={errorId} onChange={(event) => onChange({ ...value, [key]: event.target.value })} />
      <p id={errorId} className={`mt-1 text-small ${count > 50 ? 'text-danger-ink' : 'text-muted'}`}>{count}/50 words{count > 50 ? ' · Reduce this term to 50 words.' : ''}</p>
    </div>
  })}</div>
}

export function StdPoTermsReview({ value }: { value: StdPoTerms }) {
  const entries = fields.map(([key, label]) => [label, value[key]?.trim()] as const).filter(([, term]) => !!term)
  return entries.length ? <dl className="grid gap-2 text-body sm:grid-cols-2">{entries.map(([label, term]) => <div key={label} className="min-w-0"><dt className="text-small font-semibold text-muted">{label}</dt><dd className="mt-0.5 whitespace-pre-wrap break-words text-ink">{term}</dd></div>)}</dl> : <p className="text-small text-muted">No optional PO terms entered.</p>
}
