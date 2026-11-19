import { useState } from 'react'
import { CheckCircle2, X } from 'lucide-react'
import { useDemo } from '../../state/store'
import { tw } from '../../shared/styles/classes'
import { ProgressRail } from '../../shared/components/ui'

const region = 'flex flex-col items-start gap-2 border-t border-line-soft px-5 py-3 text-[12px] text-muted max-[640px]:px-3 max-[640px]:py-2.5 break-words'

/** Shown in the summary's place while a combined send runs; the server reports no progress, so the rail is indeterminate. */
export function BatchMailProgress({ kind, vendors }: { kind: 'rfq' | 'order'; vendors: number }) {
  const { batchSending } = useDemo()
  if (batchSending !== kind) return null
  return <div className={`${region} ${tw('enter-up')}`} role="status" aria-live="polite">
    <span><strong className="text-ink-soft">Sending {kind === 'rfq' ? 'RFQs' : 'purchase orders'} to {vendors} {vendors === 1 ? 'vendor' : 'vendors'}…</strong> Uploading drawings, then one combined email per vendor.</span>
    <ProgressRail label={`Sending ${kind === 'rfq' ? 'RFQ' : 'order'} emails`} />
  </div>
}

export function BatchMailSummary({ kind }: { kind: 'rfq' | 'order' }) {
  const { state, batchResult, batchSending, reconcileDelivery, mailBusy, dismissBatchResult } = useDemo()
  const [references, setReferences] = useState<Record<string, string>>({})
  if (batchSending === kind || !batchResult || batchResult.kind !== kind || batchResult.machineCode !== state.selectedMachineCode) return null
  const { response } = batchResult
  const sent = response.results.filter((result) => result.ok)
  const failed = response.results.filter((result) => !result.ok)
  const parts = new Set(sent.flatMap((result) => result.partIds))
  const numbers = (ids: string[]) => ids.map((id) => response.skippedParts?.find((part) => part.id === id)?.partNo ?? state.parts.find((part) => part.id === id)?.partNo ?? id).join(', ')
  return <div className={`${region} ${tw('enter-up')}`} role="status" aria-label="Combined email result">
    <button type="button" className="self-end rounded-md p-1 text-muted hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-line)]" aria-label="Dismiss email result" onClick={dismissBatchResult}><X size={15} aria-hidden="true" /></button>
    <span className="inline-flex flex-wrap items-center gap-1.5">{!!sent.length && <CheckCircle2 size={15} aria-hidden="true" className={`text-positive-ink ${tw('success-pop')}`} />}<strong>{sent.length} vendor {sent.length === 1 ? 'email' : 'emails'} {response.mode === 'simulated' ? 'simulated sent' : 'sent'}</strong> · {parts.size} parts included{response.mode === 'simulated' ? ' · No external delivery' : response.mode === 'preview' ? ' · Preview only: saved, not delivered' : response.redirectedTo ? ` · Test mode: delivered to ${response.redirectedTo}, not the vendors` : ''}</span>
    {!!failed.length && <span>Failed vendors: {failed.map((result) => `${state.vendors.find((vendor) => vendor.code === result.vendorCode)?.name ?? result.vendorCode}${result.status === 'uncertain' || result.status === 'sending' ? ' (delivery uncertain—check Sent before resending)' : ` (${result.error ?? 'not sent'})`}`).join('; ')}</span>}
    {!!response.skippedPartIds.length && <span>Skipped parts: {numbers(response.skippedPartIds)}</span>}
    {failed.filter((result) => ['uncertain', 'sending'].includes(result.status)).map((result) => <div className="flex w-full flex-wrap items-center gap-2" key={result.dispatchId}>
      <span>After reviewing the sending mailbox:</span>
      <button className={tw('button button-secondary')} disabled={mailBusy} onClick={() => void reconcileDelivery(result.dispatchId, 'not-sent')}>I checked Sent: not sent</button>
      <input className={tw('toolbar-select')} aria-label={`Gmail message reference for ${result.vendorCode}`} placeholder="Gmail message reference" value={references[result.dispatchId] ?? ''} onChange={(event) => setReferences((current) => ({ ...current, [result.dispatchId]: event.target.value }))} />
      <button className={tw('button button-secondary')} disabled={mailBusy || !references[result.dispatchId]?.trim()} onClick={() => void reconcileDelivery(result.dispatchId, 'sent', references[result.dispatchId])}>I checked Sent: sent</button>
    </div>)}
    {sent.filter((result) => result.poNumber).map((result) => <span className="max-w-full break-all" key={result.dispatchId}>PO: {result.poNumber}</span>)}
  </div>
}
