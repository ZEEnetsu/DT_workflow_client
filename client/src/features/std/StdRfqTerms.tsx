import { fieldClass } from '../../shared/components/Dialog'
import type { StdRfqTerms } from './std-api'
import { poTermWordCount } from './StdPoTerms'

const fields = [
  ['price', 'Price'],
  ['freight', 'Freight'],
  ['packingAndForwarding', 'Packing and Forwarding'],
  ['delivery', 'Delivery'],
  ['payment', 'Payment'],
  ['validity', 'Validity'],
  ['insurance', 'Insurance'],
] as const

export const rfqTermsInvalid = (terms: StdRfqTerms) => fields.some(([key]) => poTermWordCount(terms[key] ?? '') > 50)
export const cleanRfqTerms = (terms: StdRfqTerms): StdRfqTerms => Object.fromEntries(fields.map(([key]) => [key, terms[key]?.trim()]).filter(([, value]) => !!value))

export function StdRfqTermsFields({ id, value, onChange, disabled = false }: { id: string; value: StdRfqTerms; onChange: (next: StdRfqTerms) => void; disabled?: boolean }) {
  return <div className="grid gap-4 sm:grid-cols-2">{fields.map(([key, label]) => {
    const count = poTermWordCount(value[key] ?? '')
    const errorId = `${id}-${key}-error`
    return <div key={key} className="min-w-0">
      <label htmlFor={`${id}-${key}`} className="mb-1.5 block text-small font-bold text-ink-soft">{label} <span className="font-normal text-muted">(optional)</span></label>
      <textarea id={`${id}-${key}`} rows={2} className={`${fieldClass} resize-y aria-invalid:outline-danger`} value={value[key] ?? ''} disabled={disabled} aria-invalid={count > 50} aria-describedby={errorId} onChange={(event) => onChange({ ...value, [key]: event.target.value })} />
      <p id={errorId} className={`mt-1 text-small ${count > 50 ? 'text-danger-ink' : 'text-muted'}`}>{count}/50 words{count > 50 ? ' · Reduce this term to 50 words.' : ''}</p>
    </div>
  })}</div>
}

export function StdRfqTermsReview({ value }: { value: StdRfqTerms }) {
  const entries = fields.map(([key, label]) => [label, value[key]?.trim()] as const).filter(([, term]) => !!term)
  return entries.length ? <dl className="grid gap-2 text-body sm:grid-cols-2">{entries.map(([label, term]) => <div key={label} className="min-w-0"><dt className="text-small font-semibold text-muted">{label}</dt><dd className="mt-0.5 whitespace-pre-wrap break-words text-ink">{term}</dd></div>)}</dl> : <p className="text-small text-muted">No optional RFQ terms entered.</p>
}
