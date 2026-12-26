import { useState } from 'react'
import { I } from '../../shared/ui/icons'
import { dayYearLabel } from '../../domain/days'
import { emailIssue } from '../../domain/input-rules'
import { mailNotice, sendBlocker, type MailStatus } from '../../lib/api'
import { stdDay } from './std-flow'
import { plusDays, quoteHasLead } from './std-lead'
import { todayIndia } from './StdOfflineEdit'
import type { StdLine, StdPoTermsByVendor, StdRfqTermsByVendor, StdView } from './std-api'
import { cleanPoTerms, poTermsInvalid, poTotals, StdPoTermsFields, StdPoTermsReview, StdPoTotals } from './StdPoTerms'
import { cleanRfqTerms, StdRfqRemarks } from './StdRfqTerms'
import { Window, Group } from '../../shared/ui/Window'
import { Button } from '../../shared/ui/Button'
import { Message } from '../../shared/ui/Message'
import { StdPartName } from './StdPartCell'
import { poQtyRest, stdPoQty } from './std-quotes'

type Kind = 'RFQ' | 'ORDER'

/**
 * The review before vendor emails go out: one email per vendor. An RFQ may carry one remark; a PO carries its terms.
 * Every PO part needs its unit price and lead time already recorded on Get quotation or in the Direct order. The
 * vendor is asked to dispatch by the PO day + its dispatch days; our transit days stay with us.
 */
export function StdMailReview({ kind, lines, data, mailStatus, onClose, onConfirm }: { kind: Kind; lines: StdLine[]; data: StdView; mailStatus: MailStatus; onClose: () => void; onConfirm: (terms?: StdPoTermsByVendor | StdRfqTermsByVendor) => Promise<void> }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const groups = new Map<string, StdLine[]>()
  for (const line of lines) {
    const codes = kind === 'RFQ' ? (line.rfqVendorCodes ?? []).filter((code) => !line.rfqSentTo?.[code]) : !line.poSentAt && line.chosenVendorCode ? [line.chosenVendorCode] : []
    for (const code of codes) groups.set(code, [...groups.get(code) ?? [], line])
  }
  const recipients = [...groups].sort(([a], [b]) => a.localeCompare(b))
  // A failed email's wording comes back, so a retry sends the same email.
  const failedOf = (kindOf: Kind, code: string, parts: StdLine[]) => {
    const ids = parts.map((line) => line.id).sort().join('|')
    return [...data.dispatches].reverse().find((dispatch) => dispatch.kind === kindOf && dispatch.status === 'failed' && dispatch.vendorCode === code && (dispatch.lineIds ?? [dispatch.lineId]).slice().sort().join('|') === ids)
  }
  const [poTermsByVendor, setPoTermsByVendor] = useState<StdPoTermsByVendor>(() => Object.fromEntries(recipients.map(([code, parts]) => [code, failedOf('ORDER', code, parts)?.poTerms ?? {}])))
  const [remarksByVendor, setRemarksByVendor] = useState<Record<string, string>>(() => Object.fromEntries(recipients.map(([code, parts]) => [code, failedOf('RFQ', code, parts)?.rfqTerms?.remarks ?? ''])))
  const invalidTerms = kind === 'ORDER' && recipients.some(([code]) => poTermsInvalid(poTermsByVendor[code] ?? {}))
  const missing = recipients.find(([code]) => !!emailIssue(data.vendors.find((vendor) => vendor.code === code)?.email ?? ''))
  const quoteOf = (line: StdLine, code: string) => line.quotes?.find((item) => item.vendorCode === code)
  const unpriced = kind === 'ORDER' && recipients.some(([code, parts]) => parts.some((line) => !quoteOf(line, code)?.price?.trim()))
  const unready = kind === 'ORDER' && recipients.some(([code, parts]) => parts.some((line) => {
    const quote = quoteOf(line, code)
    return !quoteHasLead(quote) || line.sourcing !== 'Direct' && !line.rfqSentTo?.[code]
  }))
  const blocker = sendBlocker(mailStatus, [!!missing, 'A selected vendor needs a valid email address.'], [unpriced, 'Every PO needs a unit price. Record it on Get quotation, then send.'], [unready, 'A PO needs a winning quote and its lead time.'], [!recipients.length, 'No vendor emails remain to send.'])
  const submit = async () => {
    if (busy || blocker || invalidTerms) return
    setBusy(true); setError('')
    try {
      if (kind === 'ORDER') await onConfirm(Object.fromEntries(recipients.map(([code]) => [code, cleanPoTerms(poTermsByVendor[code] ?? {})])))
      else await onConfirm(Object.fromEntries(recipients.map(([code]) => [code, cleanRfqTerms({ remarks: remarksByVendor[code] })])))
      onClose()
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not send vendor mail.') }
    finally { setBusy(false) }
  }

  const word = kind === 'RFQ' ? 'RFQ' : 'PO'
  return <Window id="std-mail-review" size="l" title={`Review ${kind === 'RFQ' ? 'RFQs' : 'purchase orders'}`} line={`${recipients.length} vendor ${recipients.length === 1 ? 'email' : 'emails'} · ${lines.length} ${lines.length === 1 ? 'part' : 'parts'}`} closeLabel="Close mail review" busy={busy} onClose={onClose}
    summary="One email per vendor. Nothing is sent until you confirm."
    actions={<><Button disabled={busy} onClick={onClose}>Back</Button><Button kind="main" icon={I.send} disabled={!!blocker || invalidTerms} busy={busy} busyLabel="Sending…" onClick={() => void submit()}>{`Send ${word}s`}</Button></>}>
    {mailNotice(mailStatus) && <Message signal="idle">{mailNotice(mailStatus)?.text}</Message>}
    {kind === 'ORDER' && lines.some((line) => stdPoQty(line) < line.orderQty) && <Message signal="hold" live={false} title="Part of the quantity">
      Some parts order fewer than they need. What stays to order moves to a new line of the same part, to quote or order later.
    </Message>}
    {recipients.map(([code, parts]) => {
      const vendor = data.vendors.find((item) => item.code === code), name = vendor?.name ?? code
      return <section key={code} className="ui-group" data-line aria-label={`Email to ${name}`}>
        <header><h3 className="!text-head">{name}</h3><p className="break-all">Vendor email: {vendor?.email || 'Email missing'} · {code}</p></header>
        <div>
          <ul className="pn-rows">{parts.map((line) => {
            // Sent today: the vendor dispatches by today + its days; an older quote keeps its delivery day.
            const quote = quoteOf(line, code), today = todayIndia()
            const due = quote?.dispatchDays !== undefined ? `Dispatch by ${dayYearLabel(plusDays(today, quote.dispatchDays))} · arrives ${dayYearLabel(plusDays(today, quote.dispatchDays + (quote.transitDays ?? 0)))}`
              : stdDay(quote?.expectedAt) ? `Delivery ${dayYearLabel(stdDay(quote?.expectedAt)!)}` : undefined
            return <li key={line.id}>
              <StdPartName part={line.part} />
              <span className="text-right tabular-nums">Qty {kind === 'ORDER' ? stdPoQty(line) : line.orderQty}{kind === 'ORDER' && stdPoQty(line) !== line.orderQty && <small className="block text-small text-muted">of {line.orderQty} · {poQtyRest(line.orderQty, String(stdPoQty(line)))}</small>}{kind === 'ORDER' && <small className="block text-small text-muted">{quote?.price ? `₹${quote.price}` : <span className="text-problem-ink">No price</span>} · {due ?? <span className="text-problem-ink">Lead time missing</span>}</small>}</span>
            </li>
          })}</ul>
          {kind === 'ORDER' && <div aria-label={`Total for ${name}`} role="group"><StdPoTotals totals={poTotals(parts.map((line) => ({ price: quoteOf(line, code)?.price || undefined, quantity: stdPoQty(line) })))} /></div>}
          {kind === 'ORDER' ? <>
            <Group title={`PO terms for ${name}`} aside="Optional" line="Up to 50 words each. Each part's dispatch date is sent with it.">
              <StdPoTermsFields id={`std-po-${code}`} value={poTermsByVendor[code] ?? {}} onChange={(next) => { setPoTermsByVendor((before) => ({ ...before, [code]: next })); setError('') }} disabled={busy} />
            </Group>
            <Group title="Terms to include in the email"><StdPoTermsReview value={poTermsByVendor[code] ?? {}} /></Group>
          </> : <StdRfqRemarks id={`std-rfq-${code}-remarks`} vendor={name} value={remarksByVendor[code] ?? ''} disabled={busy} onChange={(next) => { setRemarksByVendor((before) => ({ ...before, [code]: next })); setError('') }} />}
        </div>
      </section>
    })}
    {!recipients.length ? <Message signal="todo" live={false}>No pending vendor emails for these parts. Refresh the sheet.</Message> : blocker && <Message>{blocker}</Message>}
    {invalidTerms && <Message>Reduce each PO term to 50 words or fewer before sending.</Message>}
    {error && <Message>{error}</Message>}
  </Window>
}
