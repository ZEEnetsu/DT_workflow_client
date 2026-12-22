import { useEffect, useState, type ReactNode } from 'react'
import { I } from '../../shared/ui/icons'
import { PersistentMessage } from '../../shared/components/PersistentMessage'
import { tw } from '../../shared/styles/classes'
import { Button } from '../../shared/ui/Button'
import { Empty, Message } from '../../shared/ui/Message'
import { mailNotice, useMailStatus } from '../../lib/api'
import { getStdOrder, sendStdMail, stdAction, stdReviewMailbox, type StdLine, type StdPoTermsByVendor, type StdRfqTermsByVendor, type StdView } from './std-api'
import { useStdOrder } from './StdOrderScope'
import { StdQuotation } from './StdQuotation'
import { StdOrders } from './StdOrders'
import { StdReceiving } from './StdReceiving'
import { StdMajorMain } from './StdMajorMain'
import { StdTruncatedText } from './StdTruncatedText'
import { StdMailReview } from './StdMailReview'
import { StdExternalVendorDialog } from './StdExternalVendorDialog'
import { useOnChange } from '../../shared/hooks/useOnChange'

export type PurchasePage = 'main' | 'quotations' | 'orders' | 'receiving'
export type PurchaseAction = <T>(action: () => Promise<T>, success: string) => Promise<T>
export type MailAction = (kind: 'RFQ' | 'ORDER', lines: StdLine[]) => Promise<void>
/** `addVendor` opens the window that adds a vendor for this order only. */
export interface PurchaseProps { data: StdView; busy: boolean; act: PurchaseAction; mail: MailAction; addVendor: () => void }


export function StdPurchase({ page }: { page: PurchasePage }) {
  const { code, orders } = useStdOrder()
  const sender = useMailStatus('/api/std/mail/status')
  const [data, setData] = useState<StdView | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [review, setReview] = useState<{ kind: 'RFQ' | 'ORDER'; ids: string[] } | null>(null)
  const [externalVendorOpen, setExternalVendorOpen] = useState(false)
  const refresh = async (current = code) => { if (current) setData(await getStdOrder(current)) }
  useOnChange([code, page], () => { setData(null); setError(''); setNotice(''); setReview(null) })
  useEffect(() => {
    if (page === 'main') return
    void refresh(code).catch((cause) => setError(cause instanceof Error ? cause.message : 'Could not load assigned STD parts.'))
  }, [code, page])
  const act: PurchaseAction = async (action, success) => {
    setBusy(true); setError(''); setNotice('')
    try { const result = await action(); await refresh(); setNotice(success); return result }
    catch (cause) { await refresh().catch(() => undefined); setError(cause instanceof Error ? cause.message : 'Action failed.'); throw cause }
    finally { setBusy(false) }
  }
  const send = async (kind: 'RFQ' | 'ORDER', lines: StdLine[], terms?: StdPoTermsByVendor | StdRfqTermsByVendor) => {
    if (!lines.length) return
    await act(async () => {
      const result = await sendStdMail(code, kind, lines.map((line) => ({ id: line.id, revision: line.revision })), terms)
      const failed = result.results.filter((item) => item.status !== 'sent')
      if (failed.length) throw new Error(`${result.results.length - failed.length} vendor email${result.results.length - failed.length === 1 ? '' : 's'} sent. ${failed.map((item) => `${item.vendorCode}: ${item.error ?? item.status}`).join(' · ')}`)
    }, `${kind === 'RFQ' ? 'RFQ' : 'Purchase order'} vendor mail sent.`)
  }
  const mail: MailAction = async (kind, lines) => { if (lines.length) setReview({ kind, ids: lines.map((line) => line.id) }) }
  const sheet = (view: StdView): PurchaseProps => ({ data: view, busy, act, mail, addVendor: () => setExternalVendorOpen(true) })

  return <>
    {/* The menu holds the pages; each sheet names itself. The sender shows only when mail needs attention. */}
    {mailNotice(sender) && <Message signal={mailNotice(sender)!.tone === 'red' ? 'problem' : 'todo'} live={false} className="mb-3">{mailNotice(sender)!.text}</Message>}
    <PersistentMessage scope={`std-purchase-${code}-error`} text={error} onDismiss={() => setError('')} className={`${tw('mail-banner')} mb-4 text-danger-ink`} />
    <PersistentMessage scope={`std-purchase-${code}-notice`} text={notice} kind="success" onDismiss={() => setNotice('')} className={`${tw('mail-banner')} mb-4`} />
    {!orders.length && <Empty title="No machine orders with STD parts yet">They appear here once the Electrical Head publishes an order.</Empty>}
    {page === 'main' && code && <StdMajorMain code={code} />}
    {page !== 'main' && data && <>
      <StdDispatchReview data={data} busy={busy} act={act} mail={mail} addVendor={() => setExternalVendorOpen(true)} />
      {page === 'quotations' ? <StdQuotation {...sheet(data)} /> : page === 'orders' ? <StdOrders {...sheet(data)} /> : <StdReceiving {...sheet(data)} />}
      {review && <StdMailReview kind={review.kind} lines={review.ids.map((id) => data.lines.find((line) => line.id === id)).filter((line): line is StdLine => !!line)} data={data} mailStatus={sender} onClose={() => setReview(null)} onConfirm={(terms) => send(review.kind, review.ids.map((id) => data.lines.find((line) => line.id === id)).filter((line): line is StdLine => !!line), terms)} />}
      {externalVendorOpen && <StdExternalVendorDialog data={data} act={act} onClose={() => setExternalVendorOpen(false)} />}
    </>}
  </>
}

function StdDispatchReview({ data, busy, act, mail }: PurchaseProps) {
  const current = data.dispatches.filter((dispatch) => dispatch.kind !== 'CANCEL' && ['failed', 'sending', 'uncertain'].includes(dispatch.status))
  if (!current.length) return null
  return <section className="std-mails" aria-label="STD vendor email review">
    <Message signal="todo" live={false} title={`${current.length} vendor ${current.length === 1 ? 'email needs' : 'emails need'} attention`}>Check the mailbox named on each uncertain email before choosing Sent or Not sent.</Message>
    <ul>{current.map((dispatch) => {
      const ids = dispatch.lineIds?.length ? dispatch.lineIds : [dispatch.lineId]
      const lines = ids.map((id) => data.lines.find((line) => line.id === id)).filter((line): line is StdLine => !!line)
      const failed = dispatch.status === 'failed'
      return <li key={dispatch.id}>
        <span><b>{dispatch.kind === 'ORDER' ? 'PO' : 'RFQ'} · {dispatch.vendorCode}</b><small>{lines.length} part{lines.length === 1 ? '' : 's'} · {failed ? 'Not sent' : `Check ${stdReviewMailbox(dispatch)}`}</small></span>
        <span className="std-mails-act">{failed
          ? <Button icon={I.send} disabled={busy || !lines.length} onClick={() => void mail(dispatch.kind === 'ORDER' ? 'ORDER' : 'RFQ', lines).catch(() => undefined)}>Retry email</Button>
          : <><Button disabled={busy} onClick={() => void act(() => stdAction(`dispatches/${dispatch.id}/reconcile`, 'POST', { mailboxChecked: true, delivery: 'not-sent' }), 'Email marked not sent.').catch(() => undefined)}>Not sent</Button><Button kind="main" disabled={busy} onClick={() => void act(() => stdAction(`dispatches/${dispatch.id}/reconcile`, 'POST', { mailboxChecked: true, delivery: 'sent' }), 'Email confirmed sent.').catch(() => undefined)}>Sent</Button></>}</span>
      </li>
    })}</ul>
  </section>
}

export function StdIdentityHead({ first, scrollDescription = false }: { first?: ReactNode; scrollDescription?: boolean }) {
  return <><th className={tw('std-pin-part')}>{first ?? 'Part no.'}</th><th className={tw('std-pin-model sticky-head')}>Model no.</th><th className={scrollDescription ? '' : tw('std-pin-description sticky-head')}>Description</th></>
}
export function StdIdentityCells({ line, first, scrollDescription = false }: { line: Pick<StdLine, 'part'>; first?: ReactNode; scrollDescription?: boolean }) {
  return <><td className={tw('std-pin-part')}><span className="inline-flex items-center gap-2">{first}<b className={tw('part-code')}>{line.part.partNo}</b></span></td><td className={tw('std-pin-model sticky-body')}><StdTruncatedText text={line.part.modelNo} kind="model" />{!scrollDescription && <span data-export="skip" className="hidden max-[900px]:block"><StdTruncatedText text={line.part.description} kind="description" /></span>}</td><td className={scrollDescription ? '' : tw('std-pin-description sticky-body')}><StdTruncatedText text={line.part.description} kind="description" /></td></>
}
