import { useState } from 'react'
import { Send, X } from 'lucide-react'
import { dialogClass, useModal } from '../../shared/components/Dialog'
import { tw } from '../../shared/styles/classes'
import { emailIssue } from '../../domain/input-rules'
import { mailNotice, sendBlocker, type MailStatus } from '../../lib/api'
import { stdDay } from './std-flow'
import type { StdLine, StdPoTermsByVendor, StdRfqTermsByVendor, StdView } from './std-api'
import { cleanPoTerms, poTermsInvalid, poTotals, StdPoTermsFields, StdPoTermsReview, StdPoTotals } from './StdPoTerms'
import { cleanRfqTerms, rfqTermsInvalid, StdRfqTermsFields, StdRfqTermsReview } from './StdRfqTerms'

type Kind = 'RFQ' | 'ORDER'

export function StdMailReview({ kind, lines, data, mailStatus, onClose, onConfirm }: { kind: Kind; lines: StdLine[]; data: StdView; mailStatus: MailStatus; onClose: () => void; onConfirm: (terms?: StdPoTermsByVendor | StdRfqTermsByVendor) => Promise<void> }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const modal = useModal(onClose, busy)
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

  return <dialog {...modal} aria-labelledby="std-mail-review-title" className={`${dialogClass} flex max-w-[760px] flex-col !overflow-hidden !p-0`}>
    <header className="flex shrink-0 items-start justify-between gap-3 border-b border-line-soft bg-surface-soft px-5 py-5 sm:px-7"><div><p className="text-xs font-bold uppercase tracking-wide text-accent">Purchase / STD vendor mail</p><h2 id="std-mail-review-title" className="mt-1 text-xl font-bold">Review {kind === 'RFQ' ? 'RFQs' : 'purchase orders'}</h2><p className="mt-1 text-sm text-muted">{recipients.length} vendor {recipients.length === 1 ? 'email' : 'emails'} · {lines.length} {lines.length === 1 ? 'part' : 'parts'}</p></div><button type="button" className={tw('icon-button')} aria-label="Close mail review" disabled={busy} onClick={onClose}><X size={18} /></button></header>
    <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-5 py-5 sm:px-7">
      {mailNotice(mailStatus) && <p role="status" className={`${tw('mail-banner')} text-sm`}>{mailNotice(mailStatus)?.text}</p>}
      {recipients.map(([code, parts]) => {
        const vendor = data.vendors.find((item) => item.code === code)
        return <section key={code} className="min-w-0 rounded-xl border border-line bg-surface-soft p-4" aria-label={`Email to ${vendor?.name ?? code}`}><h3 className="font-bold text-ink">{vendor?.name ?? code}</h3><p className="mt-1 break-all text-xs text-muted">Vendor email: {vendor?.email || 'Email missing'} · {code}</p><div className="mt-3 space-y-2">{parts.map((line) => {
          const quote = line.quotes?.find((item) => item.vendorCode === code)
          return <div key={line.id} className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1 rounded-lg bg-surface px-3 py-2 text-sm"><span className="min-w-0"><strong className="block break-all">{line.part.partNo}</strong><span className="break-words text-xs text-muted">{line.part.description || line.part.modelNo || line.part.partNo}</span></span><span className="text-xs text-ink-soft">Qty {line.orderQty}{kind === 'ORDER' && <> · {quote?.price ? `₹${quote.price}` : 'Price not recorded'} · Due {stdDay(quote?.expectedAt) ?? 'missing'}</>}</span></div>
        })}</div>{kind === 'ORDER' ? <div className="mt-4 space-y-4 border-t border-line-soft pt-4"><div><h4 className="text-sm font-bold text-ink">PO terms for {vendor?.name ?? code}</h4><p className="mt-1 text-xs text-muted">Optional · up to 50 words in each field. The required delivery date above is separate.</p></div><StdPoTermsFields id={`std-po-${code}`} value={poTermsByVendor[code] ?? {}} onChange={(next) => { setPoTermsByVendor((before) => ({ ...before, [code]: next })); setError('') }} disabled={busy} /><div className="rounded-lg border border-line bg-surface p-3"><p className="mb-2 text-xs font-bold uppercase tracking-wide text-muted">This vendor's PO total</p><StdPoTotals totals={poTotals(parts.map((line) => ({ price: line.quotes?.find((item) => item.vendorCode === code)?.price, quantity: line.orderQty })))} /></div><div className="rounded-lg border border-accent/30 bg-accent-soft/40 p-3"><p className="mb-2 text-xs font-bold uppercase tracking-wide text-accent">Terms to include in the email</p><StdPoTermsReview value={poTermsByVendor[code] ?? {}} /></div></div> : <div className="mt-4 space-y-4 border-t border-line-soft pt-4"><div><h4 className="text-sm font-bold text-ink">RFQ terms for {vendor?.name ?? code}</h4><p className="mt-1 text-xs text-muted">Optional wording for this vendor's email · up to 50 words in each field. Price is a request for pricing, not the vendor's quoted amount.</p></div><StdRfqTermsFields id={`std-rfq-${code}`} value={rfqTermsByVendor[code] ?? {}} onChange={(next) => { setRfqTermsByVendor((before) => ({ ...before, [code]: next })); setError('') }} disabled={busy} /><div className="rounded-lg border border-accent/30 bg-accent-soft/40 p-3"><p className="mb-2 text-xs font-bold uppercase tracking-wide text-accent">Terms to include in the email</p><StdRfqTermsReview value={rfqTermsByVendor[code] ?? {}} /></div></div>}</section>
      })}
      {!recipients.length && <p className="text-sm text-danger-ink">No pending vendor emails for these parts. Refresh the sheet.</p>}
      {blocker && <p role="alert" className="text-sm text-danger-ink">{blocker}</p>}
      {invalidTerms && <p role="alert" className="text-sm text-danger-ink">Reduce each {kind === 'ORDER' ? 'PO' : 'RFQ'} term to 50 words or fewer before sending.</p>}
      {error && <p role="alert" className="text-sm text-danger-ink">{error}</p>}
    </div>
    <footer className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-line-soft bg-surface-soft px-5 py-4 sm:px-7"><p className="m-0 text-xs text-muted">One email per vendor. Nothing is sent until you confirm.</p><div className="flex gap-2"><button type="button" className={tw('button button-secondary')} disabled={busy} onClick={onClose}>Back</button><button type="button" className={tw('button button-primary')} disabled={busy || !!blocker || invalidTerms} onClick={() => void submit()}><Send size={15} />{busy ? 'Sending…' : `Send ${kind === 'RFQ' ? 'RFQs' : 'POs'}`}</button></div></footer>
  </dialog>
}
