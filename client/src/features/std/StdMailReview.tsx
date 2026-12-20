import { useState } from 'react'
import { I } from '../../shared/ui/icons'
import { emailIssue } from '../../domain/input-rules'
import { mailNotice, sendBlocker, type MailStatus } from '../../lib/api'
import { stdDay } from './std-flow'
import type { StdLine, StdPoTermsByVendor, StdRfqTermsByVendor, StdView } from './std-api'
import { cleanPoTerms, poTermsInvalid, poTotals, StdPoTermsFields, StdPoTermsReview, StdPoTotals } from './StdPoTerms'
import { cleanRfqTerms, rfqTermsInvalid, StdRfqTermsFields, StdRfqTermsReview } from './StdRfqTerms'
import { Window, Group } from '../../shared/ui/Window'
import { Button } from '../../shared/ui/Button'
import { Message } from '../../shared/ui/Message'

type Kind = 'RFQ' | 'ORDER'

export function StdMailReview({ kind, lines, data, mailStatus, onClose, onConfirm }: { kind: Kind; lines: StdLine[]; data: StdView; mailStatus: MailStatus; onClose: () => void; onConfirm: (terms?: StdPoTermsByVendor | StdRfqTermsByVendor) => Promise<void> }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const groups = new Map<string, StdLine[]>()
  for (const line of lines) {
    const codes = kind === 'RFQ' ? (line.rfqVendorCodes ?? []).filter((code) => !line.rfqSentTo?.[code]) : !line.poSentAt && line.chosenVendorCode ? [line.chosenVendorCode] : []
    for (const code of codes) groups.set(code, [...groups.get(code) ?? [], line])
  }
  const recipients = [...groups].sort(([a], [b]) => a.localeCompare(b))
  const [poTermsByVendor, setPoTermsByVendor] = useState<StdPoTermsByVendor>(() => Object.fromEntries(recipients.map(([code, parts]) => {
    const ids = parts.map((line) => line.id).sort()
    const failed = [...data.dispatches].reverse().find((dispatch) => dispatch.kind === 'ORDER' && dispatch.status === 'failed' && dispatch.vendorCode === code && (dispatch.lineIds ?? [dispatch.lineId]).slice().sort().join('|') === ids.join('|'))
    return [code, failed?.poTerms ?? {}]
  })))
  const [rfqTermsByVendor, setRfqTermsByVendor] = useState<StdRfqTermsByVendor>(() => Object.fromEntries(recipients.map(([code, parts]) => {
    const ids = parts.map((line) => line.id).sort()
    const failed = [...data.dispatches].reverse().find((dispatch) => dispatch.kind === 'RFQ' && dispatch.status === 'failed' && dispatch.vendorCode === code && (dispatch.lineIds ?? [dispatch.lineId]).slice().sort().join('|') === ids.join('|'))
    return [code, failed?.rfqTerms ?? {}]
  })))
  const invalidTerms = recipients.some(([code]) => kind === 'ORDER' ? poTermsInvalid(poTermsByVendor[code] ?? {}) : rfqTermsInvalid(rfqTermsByVendor[code] ?? {}))
  const missing = recipients.find(([code]) => !!emailIssue(data.vendors.find((vendor) => vendor.code === code)?.email ?? ''))
  const unready = kind === 'ORDER' && recipients.some(([code, parts]) => parts.some((line) => {
    const quote = line.quotes?.find((item) => item.vendorCode === code)
    return !quote?.expectedAt || line.sourcing !== 'Direct' && (!quote.price || !line.rfqSentTo?.[code])
  }))
  const blocker = sendBlocker(mailStatus, [!!missing, 'A selected vendor needs a valid email address.'], [unready, 'A PO needs a winning quote and delivery date.'], [!recipients.length, 'No vendor emails remain to send.'])
  const submit = async () => {
    if (busy || blocker || invalidTerms) return
    setBusy(true); setError('')
    try { await onConfirm(kind === 'ORDER' ? Object.fromEntries(recipients.map(([code]) => [code, cleanPoTerms(poTermsByVendor[code] ?? {})])) : Object.fromEntries(recipients.map(([code]) => [code, cleanRfqTerms(rfqTermsByVendor[code] ?? {})]))); onClose() }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not send vendor mail.') }
    finally { setBusy(false) }
  }

  const word = kind === 'RFQ' ? 'RFQ' : 'PO'
  return <Window id="std-mail-review" size="l" title={`Review ${kind === 'RFQ' ? 'RFQs' : 'purchase orders'}`} line={`${recipients.length} vendor ${recipients.length === 1 ? 'email' : 'emails'} · ${lines.length} ${lines.length === 1 ? 'part' : 'parts'}`} closeLabel="Close mail review" busy={busy} onClose={onClose}
    summary="One email per vendor. Nothing is sent until you confirm."
    actions={<><Button disabled={busy} onClick={onClose}>Back</Button><Button kind="main" icon={I.send} disabled={!!blocker || invalidTerms} busy={busy} busyLabel="Sending…" onClick={() => void submit()}>{`Send ${word}s`}</Button></>}>
    {mailNotice(mailStatus) && <Message signal="idle">{mailNotice(mailStatus)?.text}</Message>}
    {recipients.map(([code, parts]) => {
      const vendor = data.vendors.find((item) => item.code === code), name = vendor?.name ?? code
      return <section key={code} className="ui-group" data-line aria-label={`Email to ${name}`}>
        <header><h3 className="!text-head">{name}</h3><p className="break-all">Vendor email: {vendor?.email || 'Email missing'} · {code}</p></header>
        <div>
          <ul className="pn-rows">{parts.map((line) => {
            const quote = line.quotes?.find((item) => item.vendorCode === code)
            return <li key={line.id}><div><b>{line.part.partNo}</b><small>{line.part.description || line.part.modelNo || line.part.partNo}</small></div><span className="text-right tabular-nums">Qty {line.orderQty}{kind === 'ORDER' && <small className="block text-small text-muted">{quote?.price ? `₹${quote.price}` : 'Price not recorded'} · Due {stdDay(quote?.expectedAt) ?? 'missing'}</small>}</span></li>
          })}</ul>
          {kind === 'ORDER' && <div aria-label={`Total for ${name}`} role="group"><StdPoTotals totals={poTotals(parts.map((line) => ({ price: line.quotes?.find((item) => item.vendorCode === code)?.price, quantity: line.orderQty })))} /></div>}
          <Group title={`${word} terms for ${name}`} aside="Optional" line={kind === 'ORDER' ? 'Up to 50 words each. The required delivery date above is separate.' : 'Up to 50 words each. Price is a request for pricing, not the quoted amount.'}>
            {kind === 'ORDER' ? <StdPoTermsFields id={`std-po-${code}`} value={poTermsByVendor[code] ?? {}} onChange={(next) => { setPoTermsByVendor((before) => ({ ...before, [code]: next })); setError('') }} disabled={busy} />
              : <StdRfqTermsFields id={`std-rfq-${code}`} value={rfqTermsByVendor[code] ?? {}} onChange={(next) => { setRfqTermsByVendor((before) => ({ ...before, [code]: next })); setError('') }} disabled={busy} />}
          </Group>
          <Group title="Terms to include in the email">{kind === 'ORDER' ? <StdPoTermsReview value={poTermsByVendor[code] ?? {}} /> : <StdRfqTermsReview value={rfqTermsByVendor[code] ?? {}} />}</Group>
        </div>
      </section>
    })}
    {!recipients.length ? <Message signal="todo" live={false}>No pending vendor emails for these parts. Refresh the sheet.</Message> : blocker && <Message>{blocker}</Message>}
    {invalidTerms && <Message>Reduce each {word} term to 50 words or fewer before sending.</Message>}
    {error && <Message>{error}</Message>}
  </Window>
}
