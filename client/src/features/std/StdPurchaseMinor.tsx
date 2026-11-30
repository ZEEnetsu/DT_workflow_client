import { useEffect, useState } from 'react'
import { PackageCheck, X } from 'lucide-react'
import { PageHeading, StatusBadge } from '../../shared/components/ui'
import { dialogClass, useModal } from '../../shared/components/Dialog'
import { tw } from '../../shared/styles/classes'
import { minorLines, stdAction, type MinorLine } from './std-api'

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
    <p className="mb-5 text-sm text-muted">Assigned parts from all machine orders · most recently routed first</p>
    {error && <div role="alert" className={`${tw('mail-banner')} mb-4 p-3 text-sm text-danger-ink`}>{error}</div>}
    {notice && <div role="status" className={`${tw('mail-banner')} mb-4 p-3 text-sm`}>{notice}</div>}
    {loading ? <p role="status" className="text-sm text-muted">Loading assigned parts…</p> : !lines.length ? <section className={`${tw('surface')} p-6 text-sm text-muted`}>No parts have been routed to Purchase Minor yet.</section> : <>
      <section className={`${tw('surface')} hidden overflow-hidden md:block`} aria-label="Purchase Minor sheet">
        <div className="overflow-x-auto"><table className={`${tw('data-table')} w-full min-w-[850px]`}><thead><tr><th>Machine Name</th><th>Part no.</th><th>Description</th><th>Model No.</th><th>QTY</th><th>Make</th><th>Action</th></tr></thead><tbody>{lines.map((line) => <tr key={line.id} className={tw('part-row')}><td><strong>{line.machineName}</strong><span className="block text-xs text-muted">{line.orderCode}</span></td><td className="font-semibold">{line.part.partNo}</td><td className="max-w-[280px] break-words">{line.part.description || '—'}</td><td>{line.part.modelNo}</td><td className={tw('number-col')}>{quantity(line.orderQty)}</td><td>{line.part.make}</td><td>{action(line)}</td></tr>)}</tbody></table></div>
      </section>
      <section className="grid gap-3 md:hidden" aria-label="Purchase Minor sheet">{lines.map((line) => <article key={line.id} className={`${tw('surface')} min-w-0 p-4`}><div className="grid gap-3"><div><span className="text-[11px] font-bold uppercase tracking-wide text-muted">Machine Name</span><p className="mt-1 break-words font-bold">{line.machineName} <span className="font-normal text-muted">· {line.orderCode}</span></p></div><div><span className="text-[11px] font-bold uppercase tracking-wide text-muted">Part no.</span><p className="mt-1 break-all font-semibold">{line.part.partNo}</p></div><div><span className="text-[11px] font-bold uppercase tracking-wide text-muted">Description</span><p className="mt-1 break-words">{line.part.description || '—'}</p></div><div className="grid grid-cols-2 gap-3"><div><span className="text-[11px] font-bold uppercase tracking-wide text-muted">Model No.</span><p className="mt-1 break-words">{line.part.modelNo}</p></div><div><span className="text-[11px] font-bold uppercase tracking-wide text-muted">QTY</span><p className="mt-1 font-semibold">{quantity(line.orderQty)}</p></div></div><div><span className="text-[11px] font-bold uppercase tracking-wide text-muted">Make</span><p className="mt-1 break-words">{line.part.make}</p></div><div className="border-t border-line pt-3">{action(line)}</div></div></article>)}</section>
    </>}
    {review && <ReceiptReview line={review} busy={busy} error={error} onClose={() => { setReview(null); setError('') }} onConfirm={() => void receive()} />}
  </>
}

function ReceiptReview({ line, busy, error, onClose, onConfirm }: { line: MinorLine; busy: boolean; error: string; onClose: () => void; onConfirm: () => void }) {
  const modal = useModal(onClose, busy)
  return <dialog {...modal} aria-labelledby="minor-receipt-title" className={`${dialogClass} max-w-[480px] !p-0`}>
    <header className="flex items-start justify-between gap-3 border-b border-line bg-surface-soft px-5 py-5 sm:px-6"><div><p className="text-[11px] font-bold uppercase tracking-wide text-accent">Purchase Minor / Receipt</p><h2 id="minor-receipt-title" className="mt-1 text-xl font-bold">Mark part as received</h2><p className="mt-1 text-sm text-muted">Review the full remaining quantity before recording receipt.</p></div><button type="button" className={tw('icon-button')} aria-label="Close" disabled={busy} onClick={onClose}><X size={18} /></button></header>
    <div className="grid gap-4 px-5 py-5 text-sm sm:px-6"><div className="rounded-xl border border-line bg-surface-soft p-4"><dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2"><dt className="text-muted">Machine</dt><dd className="min-w-0 break-words font-semibold">{line.machineName} · {line.orderCode}</dd><dt className="text-muted">Part</dt><dd className="break-all font-semibold">{line.part.partNo}</dd><dt className="text-muted">Quantity</dt><dd className="font-bold">{quantity(line.orderQty - line.receivedQty)} remaining</dd></dl></div><p className="text-xs text-muted">Receipt time and your account will be saved automatically. This part will remain visible as Received.</p>{error && <p role="alert" className="text-sm text-danger-ink">{error}</p>}</div>
    <footer className="flex flex-wrap justify-end gap-2 border-t border-line px-5 py-4 sm:px-6"><button type="button" className={tw('button button-secondary')} disabled={busy} onClick={onClose}>Cancel</button><button type="button" className={tw('button button-primary')} disabled={busy} onClick={onConfirm}><PackageCheck size={16} /> Confirm receipt</button></footer>
  </dialog>
}
