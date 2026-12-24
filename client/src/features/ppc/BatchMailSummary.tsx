import { useState } from 'react'
import { useDemo } from '../../state/store'
import { tw } from '../../shared/styles/classes'
import { ProgressRail } from '../../shared/components/ui'
import { Button } from '../../shared/ui/Button'
import { Message } from '../../shared/ui/Message'

const noun = (kind: 'rfq' | 'order') => kind === 'rfq' ? 'RFQs' : 'purchase orders'

/** Shown in the summary's place while a combined send runs; the server reports no progress, so the rail is indeterminate. */
export function BatchMailProgress({ kind, vendors }: { kind: 'rfq' | 'order'; vendors: number }) {
  const { batchSending } = useDemo()
  if (batchSending !== kind) return null
  return <Message signal="active" title={`Sending ${noun(kind)} to ${vendors} ${vendors === 1 ? 'vendor' : 'vendors'}…`}>
    <p>One combined email per vendor, with the drawings, STEP and DXF files attached.</p>
    <span className="mt-2 block"><ProgressRail label={`Sending ${kind === 'rfq' ? 'RFQ' : 'order'} emails`} /></span>
  </Message>
}

/**
 * What the last combined send did: emails sent, vendors that failed, parts that were skipped and why. A send whose
 * delivery is uncertain is settled here after checking the mailbox.
 */
export function BatchMailSummary({ kind }: { kind: 'rfq' | 'order' }) {
  const { state, batchResult, batchSending, reconcileDelivery, mailBusy, dismissBatchResult } = useDemo()
  const [references, setReferences] = useState<Record<string, string>>({})
  if (batchSending === kind || !batchResult || batchResult.kind !== kind || batchResult.machineCode !== state.selectedMachineCode) return null
  const { response } = batchResult
  const sent = response.results.filter((result) => result.ok)
  const failed = response.results.filter((result) => !result.ok)
  const parts = new Set(sent.flatMap((result) => result.partIds))
  const skipped = response.skippedPartIds.map((id) => response.skippedParts?.find((part) => part.id === id) ?? { id, partNo: state.parts.find((part) => part.id === id)?.partNo ?? id })
  const pending = sent.filter((result) => result.attachmentsPending)
  const uncertain = failed.filter((result) => ['uncertain', 'sending'].includes(result.status))
  const vendorName = (code: string) => state.vendors.find((vendor) => vendor.code === code)?.name ?? code
  const mode = response.mode === 'simulated' ? 'No external delivery' : response.mode === 'preview' ? 'Preview only: saved, not delivered' : response.redirectedTo ? `Test mode: delivered to ${response.redirectedTo}, not the vendors` : ''
  return <Message
    label="Combined email result"
    signal={failed.length || pending.length ? 'problem' : skipped.length ? 'todo' : 'done'}
    title={`${sent.length} vendor ${sent.length === 1 ? 'email' : 'emails'} ${response.mode === 'simulated' ? 'simulated sent' : 'sent'}`}
    onClose={dismissBatchResult}
    closeLabel="Dismiss email result"
  >
    <p>{parts.size} parts included{mode && ` · ${mode}`}</p>
    {!!failed.length && <p>Failed vendors: {failed.map((result) => `${vendorName(result.vendorCode)}${result.status === 'uncertain' || result.status === 'sending' ? ' (delivery uncertain—check Sent before resending)' : ` (${result.error ?? 'not sent'})`}`).join('; ')}</p>}
    {pending.map((result) => <p key={`files-${result.dispatchId}`}>{result.error ?? `Some files for ${vendorName(result.vendorCode)} did not go out. Send all pending again to send the rest.`}</p>)}
    {!!skipped.length && <div className="mt-1.5">
      <p className="font-semibold">Skipped parts</p>
      <ul className="list-disc pl-5">{skipped.map((part) => <li key={part.id}><b>{part.partNo}</b>: {'reason' in part && part.reason ? part.reason : 'Review this part before sending again.'}</li>)}</ul>
    </div>}
    {uncertain.map((result) => <div className="mt-2 flex w-full flex-wrap items-center gap-2" key={result.dispatchId}>
      <span>After reviewing the sending mailbox, {vendorName(result.vendorCode)}:</span>
      <Button disabled={mailBusy} onClick={() => void reconcileDelivery(result.dispatchId, 'not-sent')}>I checked Sent: not sent</Button>
      <input className={`${tw('field-control')} !w-56 max-w-full`} aria-label={`Gmail message reference for ${result.vendorCode}`} placeholder="Gmail message reference" value={references[result.dispatchId] ?? ''} onChange={(event) => setReferences((current) => ({ ...current, [result.dispatchId]: event.target.value }))} />
      <Button disabled={mailBusy || !references[result.dispatchId]?.trim()} onClick={() => void reconcileDelivery(result.dispatchId, 'sent', references[result.dispatchId])}>I checked Sent: sent</Button>
    </div>)}
    {sent.filter((result) => result.poNumber || result.rfqNumber).map((result) => <p className="break-all" key={result.dispatchId}>{result.poNumber ? `PO: ${result.poNumber}` : `RFQ: ${result.rfqNumber}`} · {vendorName(result.vendorCode)}</p>)}
  </Message>
}
