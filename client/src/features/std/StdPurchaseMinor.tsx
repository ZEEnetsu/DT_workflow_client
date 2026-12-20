import { useEffect, useState } from 'react'
import { PackageCheck } from 'lucide-react'
import { PageHeading, StatusBadge } from '../../shared/components/ui'
import { tw } from '../../shared/styles/classes'
import { minorLines, stdAction, type MinorLine } from './std-api'
import { Window } from '../../shared/ui/Window'
import { Button } from '../../shared/ui/Button'
import { Message } from '../../shared/ui/Message'
import { Facts } from '../../shared/ui/Details'

const quantity = (value: number) => value.toLocaleString('en-IN')
const completed = (line: MinorLine) => line.orderQty > 0 && line.receivedQty >= line.orderQty

export function StdPurchaseMinor() {
  const [lines, setLines] = useState<MinorLine[]>([])
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [review, setReview] = useState<MinorLine | null>(null)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const refresh = async () => { const latest = (await minorLines()).lines; setLines(latest); return latest }

  useEffect(() => {
    let live = true
    const load = async () => {
      try { const result = await minorLines(); if (live) { setLines(result.lines); setError('') } }
      catch (cause) { if (live) setError(cause instanceof Error ? cause.message : 'Could not load Minor parts.') }
      finally { if (live) setLoading(false) }
    }
    void load()
    window.addEventListener('focus', load)
    return () => { live = false; window.removeEventListener('focus', load) }
  }, [])

  const receive = async () => {
    if (!review || busy) return
    setBusy(true); setError(''); setNotice('')
    try {
      await stdAction(`minor/lines/${review.id}/receive`, 'POST', { revision: review.revision })
      await refresh()
      setReview(null)
      setNotice(`${review.part.partNo} marked as received.`)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not record receipt.')
      const latest = await refresh().catch(() => null)
      if (latest) setReview(latest.find((line) => line.id === review.id && !completed(line)) ?? null)
    } finally { setBusy(false) }
  }

  const action = (line: MinorLine) => completed(line)
    ? <StatusBadge tone="green">Received</StatusBadge>
    : <button type="button" className={tw('button button-primary')} disabled={busy || line.orderStatus !== 'Active' || !line.approvedAt || !!line.poSentAt} onClick={() => { setError(''); setReview(line) }} aria-label={`Mark ${line.part.partNo} as received`}>Mark as Received</button>

  return <>
    <PageHeading eyebrow="PURCHASE MINOR / STD" title="Minor parts" />
    <p className="mb-5 text-body text-muted">Assigned parts from all machine orders · most recently routed first</p>
    {error && <div role="alert" className={`${tw('mail-banner')} mb-4 p-3 text-body text-danger-ink`}>{error}</div>}
    {notice && <div role="status" className={`${tw('mail-banner')} mb-4 p-3 text-body`}>{notice}</div>}
    {loading ? <p role="status" className="text-body text-muted">Loading assigned parts…</p> : !lines.length ? <section className={`${tw('surface')} p-6 text-body text-muted`}>No parts have been routed to Purchase Minor yet.</section> : <>
      <section className={`${tw('surface')} hidden overflow-hidden md:block`} aria-label="Purchase Minor sheet">
        <div className="overflow-x-auto"><table className={`${tw('data-table')} w-full min-w-[850px]`}><thead><tr><th>Machine Name</th><th>Part no.</th><th>Description</th><th>Model No.</th><th>QTY</th><th>Make</th><th>Action</th></tr></thead><tbody>{lines.map((line) => <tr key={line.id} className={tw('part-row')}><td><strong>{line.machineName}</strong><span className="block text-small text-muted">{line.orderCode}</span></td><td className="font-semibold">{line.part.partNo}</td><td className="max-w-[280px] break-words">{line.part.description || '—'}</td><td>{line.part.modelNo}</td><td className={tw('number-col')}>{quantity(line.orderQty)}</td><td>{line.part.make}</td><td>{action(line)}</td></tr>)}</tbody></table></div>
      </section>
      <section className="grid gap-3 md:hidden" aria-label="Purchase Minor sheet">{lines.map((line) => <article key={line.id} className={`${tw('surface')} min-w-0 p-4`}><div className="grid gap-3"><div><span className="text-small font-bold text-muted">Machine Name</span><p className="mt-1 break-words font-bold">{line.machineName} <span className="font-normal text-muted">· {line.orderCode}</span></p></div><div><span className="text-small font-bold text-muted">Part no.</span><p className="mt-1 break-all font-semibold">{line.part.partNo}</p></div><div><span className="text-small font-bold text-muted">Description</span><p className="mt-1 break-words">{line.part.description || '—'}</p></div><div className="grid grid-cols-2 gap-3"><div><span className="text-small font-bold text-muted">Model No.</span><p className="mt-1 break-words">{line.part.modelNo}</p></div><div><span className="text-small font-bold text-muted">QTY</span><p className="mt-1 font-semibold">{quantity(line.orderQty)}</p></div></div><div><span className="text-small font-bold text-muted">Make</span><p className="mt-1 break-words">{line.part.make}</p></div><div className="border-t border-line pt-3">{action(line)}</div></div></article>)}</section>
    </>}
    {review && <ReceiptReview line={review} busy={busy} error={error} onClose={() => { setReview(null); setError('') }} onConfirm={() => void receive()} />}
  </>
}

function ReceiptReview({ line, busy, error, onClose, onConfirm }: { line: MinorLine; busy: boolean; error: string; onClose: () => void; onConfirm: () => void }) {
  return <Window id="minor-receipt" size="s" title={`Mark ${line.part.partNo} as received`} line="The full remaining quantity is recorded." busy={busy} onClose={onClose}
    actions={<><Button disabled={busy} onClick={onClose}>Cancel</Button><Button kind="main" icon={PackageCheck} busy={busy} busyLabel="Saving…" onClick={onConfirm}>Confirm receipt</Button></>}>
    <Facts items={[['Machine', `${line.machineName} · ${line.orderCode}`], ['Part', line.part.description || line.part.modelNo], ['Quantity', <b key="quantity">{quantity(line.orderQty - line.receivedQty)} remaining</b>]]} />
    <p className="text-muted">The time and your account are saved with it. The part stays in the list as Received.</p>
    {error && <Message>{error}</Message>}
  </Window>
}
