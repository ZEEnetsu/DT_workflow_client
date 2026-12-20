import { money } from '../../shared/components/ui'
import { tw } from '../../shared/styles/classes'
import { Facts } from '../../shared/ui/Details'
import { FieldError } from '../../shared/ui/Field'
import { Group } from '../../shared/ui/Window'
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
  return totals ? <dl className="m-0 ml-auto grid w-full max-w-72 grid-cols-[1fr_auto] gap-x-6 gap-y-1 tabular-nums [&>dd]:m-0 [&>dd]:text-right"><dt className="text-muted">Subtotal</dt><dd>{money(totals.subtotal)}</dd><dt className="text-muted">GST (18%)</dt><dd>{money(totals.gst)}</dd><dt className="font-semibold text-ink">Grand total</dt><dd className="text-read font-semibold text-ink">{money(totals.grandTotal)}</dd></dl>
    : <p className="text-muted">Quantities only · GST 18%. Tax amount and total are not calculated until every part has a price.</p>
}

type TermFields = readonly (readonly [key: string, label: string])[]

/** Optional wording for one vendor's email, with a word count for each field. */
export function TermsFields({ id, fields, value, onChange, disabled = false }: { id: string; fields: TermFields; value: Record<string, string | undefined>; onChange: (next: Record<string, string | undefined>) => void; disabled?: boolean }) {
  return <Group columns={2}>{fields.map(([key, label]) => {
    const count = poTermWordCount(value[key] ?? '')
    return <div key={key} className="ui-field">
      <label htmlFor={`${id}-${key}`} className="ui-field-label">{label}<small id={`${id}-${key}-count`}>{count}/50 words</small></label>
      <textarea id={`${id}-${key}`} rows={2} className={tw('field-control field-textarea')} value={value[key] ?? ''} disabled={disabled} aria-invalid={count > 50} aria-describedby={`${id}-${key}-count${count > 50 ? ` ${id}-${key}-error` : ''}`} onChange={(event) => onChange({ ...value, [key]: event.target.value })} />
      <FieldError id={`${id}-${key}-error`}>{count > 50 && 'Reduce this term to 50 words.'}</FieldError>
    </div>
  })}</Group>
}

/** The words that go into the email. */
export function TermsReview({ fields, value, none }: { fields: TermFields; value: Record<string, string | undefined>; none: string }) {
  const entries = fields.map(([key, label]) => [label, value[key]?.trim()] as const).filter(([, term]) => !!term)
  return entries.length ? <Facts className="whitespace-pre-wrap" items={entries} /> : <p className="text-muted">{none}</p>
}

export const StdPoTermsFields = (props: { id: string; value: StdPoTerms; onChange: (next: StdPoTerms) => void; disabled?: boolean }) =>
  <TermsFields {...props} fields={fields} value={{ ...props.value }} onChange={(next) => props.onChange(next as StdPoTerms)} />
export const StdPoTermsReview = ({ value }: { value: StdPoTerms }) => <TermsReview fields={fields} value={{ ...value }} none="No optional PO terms entered." />
