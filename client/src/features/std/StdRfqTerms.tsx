import type { StdRfqTerms } from './std-api'
import { Field } from '../../shared/ui/Field'

export const RFQ_REMARKS_MAX = 500
/** What goes to the server: the remark as written, or nothing. Older keys of a failed RFQ are not sent again. */
export const cleanRfqTerms = (terms: StdRfqTerms): StdRfqTerms => terms.remarks?.trim() ? { remarks: terms.remarks.trim() } : {}

/** The one optional remark an RFQ email carries, quoted as written below the parts. */
export function StdRfqRemarks({ id, vendor, value, onChange, disabled }: { id: string; vendor: string; value: string; onChange: (next: string) => void; disabled?: boolean }) {
  return <Field label="Remarks in the email" aside={`Optional · ${value.length} / ${RFQ_REMARKS_MAX}`} hint={`Sent to ${vendor} as written, below the parts. Leave empty for none.`}>
    <textarea id={id} rows={3} maxLength={RFQ_REMARKS_MAX} disabled={disabled} value={value} onChange={(event) => onChange(event.target.value)} placeholder="For example: quote per piece, with delivery time" />
  </Field>
}
