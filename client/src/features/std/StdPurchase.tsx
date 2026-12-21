import { useEffect, useState, type ReactNode } from 'react'
import { Link } from 'react-router'
import { I } from '../../shared/ui/icons'
import { PageHeading } from '../../shared/components/ui'
import { PersistentMessage } from '../../shared/components/PersistentMessage'
import { tw } from '../../shared/styles/classes'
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
export interface PurchaseProps { data: StdView; busy: boolean; act: PurchaseAction; mail: MailAction }

const titles: Record<PurchasePage, string> = { main: 'Main sheet', quotations: 'Get quotation', orders: 'Purchase orders', receiving: 'Receiving' }
const pages = [{ key: 'main', icon: I.sheet }, { key: 'quotations', icon: I.award }, { key: 'orders', icon: I.truck }, { key: 'receiving', icon: I.box }] as const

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

  return <>
    {/* The rebuilt Get quotation names itself with its open tab; the others keep their heading until the Purchase step. */}
    {page !== 'quotations' && <PageHeading eyebrow="PURCHASE / STD" title={titles[page]} />}
    <nav className="mb-4 flex flex-wrap gap-2" aria-label="STD Purchase sheets">{pages.map(({ key, icon: Icon }) => <Link key={key} to={`/purchase/${key}`} aria-current={page === key ? 'page' : undefined} className={tw(`button ${page === key ? 'button-primary' : 'button-secondary'}`)}><Icon size={16} />{titles[key]}</Link>)}<Link to="/purchase/vendors" className={tw('button button-secondary')}><I.shop size={16} />Vendor directory</Link>{data && <button type="button" className={tw('button button-secondary')} onClick={() => setExternalVendorOpen(true)}><I.shop size={16} />External vendor</button>}</nav>
    {sender.state === 'ready' && <p className="mb-3 break-words text-body text-muted">Purchase sender: <strong className="text-ink">{sender.account ?? sender.fromAddress ?? 'Purchase preview mailbox'}</strong> · {sender.mode}</p>}
    {mailNotice(sender) && <p role="status" className={`${tw('mail-banner')} mb-4 text-body`}>{mailNotice(sender)?.text}</p>}
    <PersistentMessage scope={`std-purchase-${code}-error`} text={error} onDismiss={() => setError('')} className={`${tw('mail-banner')} mb-4 text-danger-ink`} />
    <PersistentMessage scope={`std-purchase-${code}-notice`} text={notice} kind="success" onDismiss={() => setNotice('')} className={`${tw('mail-banner')} mb-4`} />
    {!orders.length && <section className={`${tw('surface')} mb-5 p-6 text-body text-muted`}>No published machine orders with STD parts yet.</section>}
    {page === 'main' && code && <StdMajorMain code={code} />}
    {page !== 'main' && data && <>
      <StdDispatchReview data={data} busy={busy} act={act} mail={mail} />
      {page === 'quotations' ? <StdQuotation data={data} busy={busy} act={act} mail={mail} /> : page === 'orders' ? <StdOrders data={data} busy={busy} act={act} mail={mail} /> : <StdReceiving data={data} busy={busy} act={act} mail={mail} />}
      {review && <StdMailReview kind={review.kind} lines={review.ids.map((id) => data.lines.find((line) => line.id === id)).filter((line): line is StdLine => !!line)} data={data} mailStatus={sender} onClose={() => setReview(null)} onConfirm={(terms) => send(review.kind, review.ids.map((id) => data.lines.find((line) => line.id === id)).filter((line): line is StdLine => !!line), terms)} />}
      {externalVendorOpen && <StdExternalVendorDialog data={data} act={act} onClose={() => setExternalVendorOpen(false)} />}
    </>}
  </>
}

function StdDispatchReview({ data, busy, act, mail }: PurchaseProps) {
  const current = data.dispatches.filter((dispatch) => dispatch.kind !== 'CANCEL' && ['failed', 'sending', 'uncertain'].includes(dispatch.status))
  if (!current.length) return null
  return <section className={`${tw('surface')} mb-4 p-4`} aria-label="STD vendor email review"><h2 className="text-body font-bold">Vendor emails needing attention</h2><div className="mt-2 space-y-2">{current.map((dispatch) => {
    const ids = dispatch.lineIds?.length ? dispatch.lineIds : [dispatch.lineId]
    const lines = ids.map((id) => data.lines.find((line) => line.id === id)).filter((line): line is StdLine => !!line)
    return <div key={dispatch.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-line p-3 text-body"><span>{dispatch.kind === 'ORDER' ? 'PO' : 'RFQ'} · {dispatch.vendorCode} · {lines.length} part{lines.length === 1 ? '' : 's'} · {dispatch.status === 'failed' ? 'Not sent' : `Check ${stdReviewMailbox(dispatch)}`}</span><div className="flex gap-2">{dispatch.status === 'failed' ? <button className={tw('button button-secondary')} disabled={busy || !lines.length} onClick={() => void mail(dispatch.kind === 'ORDER' ? 'ORDER' : 'RFQ', lines).catch(() => undefined)}>Retry email</button> : <><button className={tw('button button-secondary')} disabled={busy} onClick={() => void act(() => stdAction(`dispatches/${dispatch.id}/reconcile`, 'POST', { mailboxChecked: true, delivery: 'not-sent' }), 'Email marked not sent.').catch(() => undefined)}>Not sent</button><button className={tw('button button-primary')} disabled={busy} onClick={() => void act(() => stdAction(`dispatches/${dispatch.id}/reconcile`, 'POST', { mailboxChecked: true, delivery: 'sent' }), 'Email confirmed sent.').catch(() => undefined)}>Sent</button></>}</div></div>
  })}</div><p className="mt-2 text-small text-muted">Check the mailbox named on each uncertain email before choosing Sent or Not sent.</p></section>
}

export function StdIdentityHead({ first, scrollDescription = false }: { first?: ReactNode; scrollDescription?: boolean }) {
  return <><th className={tw('std-pin-part')}>{first ?? 'Part no.'}</th><th className={tw('std-pin-model sticky-head')}>Model no.</th><th className={scrollDescription ? '' : tw('std-pin-description sticky-head')}>Description</th></>
}
export function StdIdentityCells({ line, first, scrollDescription = false }: { line: Pick<StdLine, 'part'>; first?: ReactNode; scrollDescription?: boolean }) {
  return <><td className={tw('std-pin-part')}><span className="inline-flex items-center gap-2">{first}<b className={tw('part-code')}>{line.part.partNo}</b></span></td><td className={tw('std-pin-model sticky-body')}><StdTruncatedText text={line.part.modelNo} kind="model" />{!scrollDescription && <span data-export="skip" className="hidden max-[900px]:block"><StdTruncatedText text={line.part.description} kind="description" /></span>}</td><td className={scrollDescription ? '' : tw('std-pin-description sticky-body')}><StdTruncatedText text={line.part.description} kind="description" /></td></>
}
