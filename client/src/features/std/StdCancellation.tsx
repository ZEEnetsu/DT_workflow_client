import { PersistentMessage } from '../../shared/components/PersistentMessage'
import { useEffect, useState } from 'react'
import { PageHeading } from '../../shared/components/ui'
import { tw } from '../../shared/styles/classes'
import { mailNotice, useMailStatus } from '../../lib/api'
import { cancellableStd, showDateTime, stdAction, stdReviewMailbox } from './std-api'

type Line = Awaited<ReturnType<typeof cancellableStd>>['lines'][number]

export function StdCancellation() {
  const sender = useMailStatus('/api/std/mail/status')
  const [lines, setLines] = useState<Line[]>([])
  const [reasons, setReasons] = useState<Record<string, string>>({})
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(false)
  const load = async () => setLines((await cancellableStd()).lines)
  useEffect(() => { void load().catch((cause) => setError(cause instanceof Error ? cause.message : 'Could not load STD orders.')) }, [])
  const run = async (action: () => Promise<unknown>, message: string) => {
    setBusy(true); setError(''); setNotice('')
    try { await action(); await load(); setNotice(message) }
    catch (cause) { await load().catch(() => undefined); setError(cause instanceof Error ? cause.message : 'Action failed.') }
    finally { setBusy(false) }
  }
  return <>
    <PageHeading eyebrow="DIRECTOR / STD" title="Cancel STD purchase orders" />
    {sender.state === 'ready' && <p className="mb-3 break-words text-body text-muted">Purchase sender: <strong className="text-ink">{sender.account ?? sender.fromAddress ?? 'Purchase preview mailbox'}</strong> · {sender.mode}</p>}
    {mailNotice(sender) && <p role="status" className={`${tw('mail-banner')} mb-4 text-body`}>{mailNotice(sender)?.text}</p>}
    <PersistentMessage scope="std-cancellation-error" text={error} onDismiss={() => setError('')} className="mb-4 text-danger-ink" />
    <PersistentMessage scope="std-cancellation-notice" text={notice} kind="success" onDismiss={() => setNotice('')} className="mb-4" />
    <p className="mb-4 text-body text-muted">Only orders without receipts can be cancelled. Off-system orders are recorded as cancelled without sending email. Electrical Head can then correct stock and approve the new shortage.</p>
    <section className={`${tw('surface')} p-5`}>
      {!lines.length && <p className="text-body text-muted">No cancellable STD purchase orders.</p>}
      <div className="grid gap-4">{lines.map((line) => {
        const pending = line.dispatches.find((dispatch) => dispatch.status === 'sending' || dispatch.status === 'uncertain')
        return <div key={line.id} className="rounded-lg border border-line p-4">
          <h2 className="font-bold">{line.part.partNo} · {line.part.description}</h2>
          <p className="text-body text-muted">{line.orderCode} · {line.poNumber || 'No external reference'} · {line.orderQty} parts · {line.poSource === 'manual' ? 'placed off-system' : 'sent'} {showDateTime(line.poSentAt)}</p>
          {pending ? (
            <div className="mt-3">
              <p className="break-words text-body text-danger-ink">Cancellation email delivery is uncertain. Check {stdReviewMailbox(pending)} before choosing its outcome.</p>
              <div className="mt-2 flex flex-wrap gap-2">
                <button className={tw('button button-secondary')} disabled={busy} onClick={() => void run(() => stdAction(`dispatches/${pending.id}/reconcile`, 'POST', { mailboxChecked: true, delivery: 'not-sent' }), 'Marked email not sent. You may retry cancellation.')}>Not sent</button>
                <button className={tw('button button-primary')} disabled={busy} onClick={() => void run(() => stdAction(`dispatches/${pending.id}/reconcile`, 'POST', { mailboxChecked: true, delivery: 'sent' }), 'Cancellation confirmed sent.')}>Sent</button>
              </div>
            </div>
          ) : (
            <div className="mt-3 flex flex-wrap items-end gap-2">
              <label className="grid min-w-64 flex-1 gap-1 text-small text-muted">Reason<input className="rounded-lg border border-line bg-surface px-3 py-2 text-body text-ink" value={reasons[line.id] ?? ''} onChange={(event) => setReasons({ ...reasons, [line.id]: event.target.value })} /></label>
              <button className={tw('button button-primary')} disabled={busy || !(reasons[line.id] ?? '').trim()} onClick={() => void run(() => line.poSource === 'manual' ? stdAction(`lines/${line.id}/manual-cancel`, 'POST', { revision: line.revision, reason: reasons[line.id] }) : stdAction(`lines/${line.id}/cancel`, 'POST', { revision: line.revision, reason: reasons[line.id], requestId: crypto.randomUUID() }), line.poSource === 'manual' ? 'Off-system PO cancelled.' : 'Cancellation sent to vendor.')}>Cancel PO</button>
            </div>
          )}
        </div>
      })}</div>
    </section>
  </>
}
