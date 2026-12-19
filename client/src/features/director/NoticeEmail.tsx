import { useState } from 'react'
import { MailCheck, MailQuestion, MailX, RefreshCw } from 'lucide-react'
import { reconcileCancellationEmail, retryCancellationEmail, type NoticeResult } from '../../lib/vendor-orders-api'
import { PersistentMessage } from '../../shared/components/PersistentMessage'
import { BusyIcon } from '../../shared/components/ui'
import { tw } from '../../shared/styles/classes'

/** How a notice to a vendor went; a failed one is sent again here, an uncertain one is settled after checking the mailbox. */
export function NoticeEmailStatus({ dispatchId, status, vendorName, sentLabel = 'Vendor emailed', onSettled }: { dispatchId: string; status: string; vendorName: string; sentLabel?: string; onSettled: (message: string) => void }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const act = async (run: () => Promise<NoticeResult>, done: (result: NoticeResult) => string) => {
    setBusy(true); setError('')
    try { onSettled(done(await run())) } catch (reason) { setError(reason instanceof Error ? reason.message : 'Could not update the email.') } finally { setBusy(false) }
  }
  const retry = () => act(() => retryCancellationEmail(dispatchId), (result) => result.status === 'sent' ? `${vendorName} was emailed.` : `The email to ${vendorName} still did not go out${result.error ? `: ${result.error}` : ''}.`)
  const review = (outcome: 'sent' | 'not-sent') => act(() => reconcileCancellationEmail(dispatchId, outcome), () => outcome === 'sent' ? 'Recorded as sent.' : 'Recorded as not sent. Retry when ready.')
  return <div className={tw('vo-email')}>
    {status === 'sent' && <span className="inline-flex items-center gap-1.5 text-positive-ink"><MailCheck size={14} />{sentLabel}</span>}
    {(status === 'pending' || status === 'prepared' || status === 'sending') && <span className="inline-flex items-center gap-1.5 text-muted"><MailQuestion size={14} />Email being sent</span>}
    {status === 'superseded' && <span className="inline-flex items-center gap-1.5 text-muted"><MailX size={14} />Not sent: a later change replaced it</span>}
    {status === 'failed' && <>
      <span className="inline-flex items-center gap-1.5 text-danger-ink"><MailX size={14} />Email not sent</span>
      <button type="button" className={tw('button button-secondary')} disabled={busy} onClick={() => void retry()}><BusyIcon busy={busy} icon={RefreshCw} size={13} />Retry</button>
    </>}
    {status === 'uncertain' && <>
      <span className="inline-flex items-center gap-1.5 text-warning-ink"><MailQuestion size={14} />Delivery uncertain · check the sending mailbox</span>
      <button type="button" className={tw('button button-secondary')} disabled={busy} onClick={() => void review('sent')}>It was sent</button>
      <button type="button" className={tw('button button-ghost')} disabled={busy} onClick={() => void review('not-sent')}>Not sent</button>
    </>}
    <PersistentMessage scope={`director-vendor-email-${dispatchId}-error`} text={error} onDismiss={() => setError('')} className="basis-full text-danger-ink" />
  </div>
}
