import type { StdRfqTerms } from './std-api'
import { poTermWordCount, TermsFields, TermsReview } from './StdPoTerms'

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

export const StdRfqTermsFields = (props: { id: string; value: StdRfqTerms; onChange: (next: StdRfqTerms) => void; disabled?: boolean }) =>
  <TermsFields {...props} fields={fields} value={{ ...props.value }} onChange={(next) => props.onChange(next as StdRfqTerms)} />
export const StdRfqTermsReview = ({ value }: { value: StdRfqTerms }) => <TermsReview fields={fields} value={{ ...value }} none="No optional RFQ terms entered." />
