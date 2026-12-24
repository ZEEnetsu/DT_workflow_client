import { useRef, useState, type ReactNode } from 'react'
import { shortDate, shortDateTime } from '../../shared/components/ui'
import { Button } from '../../shared/ui/Button'
import { Facts, Section } from '../../shared/ui/Details'
import { I } from '../../shared/ui/icons'
import { Message } from '../../shared/ui/Message'
import { PanelHead, SidePanel } from '../../shared/ui/SidePanel'
import { Nil, Note, Status } from '../../shared/ui/Status'
import { Window } from '../../shared/ui/Window'
import { NoticeEmailStatus } from '../director/NoticeEmail'
import { CancelWindow, type CancelWindowLine } from './CancelWindow'
import { pcs, stageSignal } from './look'
import { cancelDoc, declineCancel, previewCancel, requestCancel, settleStdNotice, type NoticeOutcome, type RegisterDoc, type RegisterLine, type RegisterRequest } from './register-api'

/** Who looks at the registers: PPC asks, the Director decides MFG, Purchase Major cancels STD itself. */
export type RegisterRole = 'ppc' | 'director' | 'purchase'
type Act = 'request' | 'cancel' | 'approve' | 'decline'

const failure = (error: unknown, fallback: string) => error instanceof Error ? error.message : fallback
const plural = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`

/** What a part is called: STD parts lead with their Model no. */
export const lineTitle = (line: RegisterLine) => line.modelNo || line.partNo
export const lineText = (line: RegisterLine) => line.modelNo ? [line.description || line.partName, line.partNo !== line.modelNo ? line.partNo : ''].filter(Boolean).join(' · ') : [line.partName, line.assemblyName].filter(Boolean).join(' · ')
/** The document's name, as the head and the messages say it. */
export const docName = (doc: RegisterDoc) => doc.kind === 'PO' ? (doc.poNumber ? `PO ${doc.poNumber}` : `Off-system PO · ${doc.vendorName}`) : `RFQ · ${doc.vendorName}`

/** PPC's open requests on this document, one per request: who asked, when, why, and for which parts. */
export function requestsOf(doc: RegisterDoc) {
  const groups = new Map<string, { request: RegisterRequest; lines: RegisterLine[] }>()
  for (const line of doc.lines) {
    if (!line.request) continue
    const key = line.request.id ?? `${line.request.at}|${line.request.by}|${line.request.reason}`
    const group = groups.get(key) ?? { request: line.request, lines: [] }
    group.lines.push(line)
    groups.set(key, group)
  }
  return [...groups.values()]
}

/** What the role may do on this document now, and why not when it may not. */
export function abilities(doc: RegisterDoc, role: RegisterRole, has: (permission: string) => boolean) {
  const open = doc.lines.filter((line) => line.open)
  const unasked = open.filter((line) => !line.request)
  const asked = open.filter((line) => line.request)
  const active = doc.batch.status === 'Active'
  const request = role === 'ppc' && doc.scope === 'mfg' && has('parts.planning:write') && !doc.cancellation && unasked.length > 0
  const cancel = !doc.cancellation && open.length > 0 && !doc.pendingEmail && (role === 'director' ? doc.scope === 'mfg' && has('orders:cancel') : role === 'purchase' && doc.scope === 'std' && has('std:cancel'))
  return {
    open, unasked, asked,
    request: request && active,
    /** PPC asks only while the order is Active. */
    requestBlocked: request && !active ? `The order is ${doc.batch.status.toLowerCase()}, so a cancellation can't be requested now.` : undefined,
    cancel,
    decide: role === 'director' && doc.scope === 'mfg' && has('orders:cancel') && asked.length > 0,
  }
}

/**
 * One PO or RFQ: its vendor, dates and parts, PPC's open request, and how it was cancelled. The foot holds what the
 * role can do: PPC asks for a cancellation, the Director approves, declines or cancels, Purchase cancels STD work.
 */
export function RegisterDrawer({ doc, role, has, onClose, onChanged }: {
  doc: RegisterDoc; role: RegisterRole; has: (permission: string) => boolean
  onClose: () => void
  /** After a change: the toast's text, and whether it reads as a problem. */
  onChanged: (text: string, tone?: 'success' | 'error') => void
}) {
  const [acting, setActing] = useState<Act | null>(null)
  const can = abilities(doc, role, has)
  const requests = requestsOf(doc)
  const po = doc.kind === 'PO'
  const noun = po ? 'PO' : 'RFQ'
  const verb = po ? 'Cancel PO' : 'Withdraw RFQ'
  const received = doc.lines.reduce((sum, line) => sum + (line.received ?? 0), 0)
  const total = doc.lines.reduce((sum, line) => sum + line.quantity, 0)
  const priced = doc.lines.filter((line) => line.price).length
  const close = () => setActing(null)
  const done = (text: string, tone: 'success' | 'error' = 'success') => { setActing(null); onChanged(text, tone) }
  const toLines = (list: RegisterLine[]): CancelWindowLine[] => list.map((line) => ({
    id: line.id, title: lineTitle(line), stage: line.stage, open: line.open,
    line: [lineText(line), pcs(line.quantity), line.received ? `${line.received} received` : '', !line.open && line.stage === 'Received' ? 'received, stays' : ''].filter(Boolean).join(' · '),
  }))
  const picked = (ids: string[]) => doc.lines.filter((line) => ids.includes(line.id))
  const emailed = !doc.offSystem && { vendorName: doc.vendorName, preview: (ids: string[], note?: string) => previewCancel(doc, picked(ids), note) }
  /** The toast after a cancellation, from how the vendor's email went. */
  const outcome = (result: NoticeOutcome, count: number) => {
    const what = `${po ? `${docName(doc)} cancelled` : `RFQ to ${doc.vendorName} withdrawn`} for ${plural(count, 'part')}`
    if (result.status === 'recorded') return done(`${what}. Recorded only: no email for off-system work.`)
    if (result.status === 'sent') return done(`${what}. ${doc.vendorName} was emailed.`)
    if (doc.scope === 'std') return done(`The email to ${doc.vendorName} may not have gone out, so nothing is cancelled yet. Check the sending mailbox, then record what happened in the details.`, 'error')
    return done(`${what}, but the email to ${doc.vendorName} did not go out${result.error ? `: ${result.error}` : ''}. Retry it in the details.`, 'error')
  }

  const head = <span className="flex flex-wrap items-center gap-x-3 gap-y-1">{[doc.vendorName, doc.batch.name].join(' · ')}<Status signal={stageSignal(doc.status)}>{doc.status}</Status></span>
  return <SidePanel label={`${docName(doc)} details`} onClose={onClose}>
    <div className="pn" data-register-doc={doc.id}>
      <PanelHead title={docName(doc)} line={head} closeLabel={`Close ${noun} details`} onClose={onClose} />
      <div className="pn-body">
        {requests.map(({ request, lines }) => <Note key={request.id ?? request.at} signal="todo">
          <b>{po ? 'PPC asks to cancel this PO' : 'PPC asks to withdraw this RFQ'}</b>{` for ${lines.length === doc.lines.length ? doc.lines.length === 1 ? 'its part' : `all ${doc.lines.length} parts` : lines.map(lineTitle).join(', ')}.`}
          <span className="block">“{request.reason}”</span>
          <small className="block text-muted">{request.by} · {shortDateTime(request.at)}</small>
        </Note>)}
        {doc.pendingEmail && <PendingEmail doc={doc} canSettle={role === 'purchase' && has('std:cancel')} onSettled={(text, tone) => onChanged(text, tone)} />}
        {can.requestBlocked && <Note signal="hold">{can.requestBlocked}</Note>}
        <Section title={po ? 'Purchase order' : 'Request for quotation'}><Facts items={[
          ['Vendor', <>{doc.vendorName}<small className="block text-muted">{doc.vendorCode}</small></>],
          ['Order', <>{doc.batch.name}<small className="block text-muted">{[doc.batch.code, doc.batch.status !== 'Active' ? doc.batch.status : ''].filter(Boolean).join(' · ')}</small></>],
          po && !!doc.poNumber && ['PO no.', <span className="tabular-nums">{doc.poNumber}</span>],
          [po ? 'Order date' : 'Sent on', doc.date ? shortDate(doc.date) : <Nil />],
          po && ['Due', doc.due ? shortDate(doc.due) : <Nil />],
          ['Quantity', po && received ? `${pcs(total)} · ${received} received` : pcs(total)],
          !po && ['Quotes', `${priced} of ${plural(doc.lines.length, 'part')} priced`],
          ['Email', doc.offSystem ? <>Off-system<small className="block text-muted">{po ? 'Placed outside the app: no email goes to the vendor.' : 'Asked outside the app: no email goes to the vendor.'}</small></> : po ? 'Emailed with the PO' : 'Emailed with the RFQ'],
        ]} /></Section>
        <Section title="Parts" aside={<small>{plural(doc.lines.length, 'part')}</small>}><PartList doc={doc} /></Section>
        {doc.cancellation && <Section title={po ? 'Cancelled' : 'Withdrawn'}><Facts items={[
          ['By', <>{doc.cancellation.by}<small className="block text-muted">{shortDateTime(doc.cancellation.at)}</small></>],
          ['Reason', doc.cancellation.reason ? <span className="whitespace-pre-line">{doc.cancellation.reason}</span> : <Nil />],
          !!doc.cancellation.note && [`Note to ${doc.vendorName}`, <span className="whitespace-pre-line">{doc.cancellation.note}</span>],
          ['Email', doc.offSystem ? 'Recorded only: no email' : doc.cancellation.email && doc.scope === 'mfg'
            ? <NoticeEmailStatus dispatchId={doc.cancellation.email.dispatchId} status={doc.cancellation.email.status} vendorName={doc.vendorName} onSettled={(text) => onChanged(text)} />
            : `${doc.vendorName} was emailed`],
        ]} /></Section>}
      </div>
      <Foot>
        {can.decide && <>
          <Button kind="reject" icon={I.x} onClick={() => setActing('decline')}>Decline request</Button>
          <Button kind="main" icon={I.check} onClick={() => setActing('approve')}>{po ? 'Approve cancellation' : 'Approve withdrawal'}</Button>
        </>}
        {can.cancel && <Button kind={can.decide ? 'plain' : 'reject'} icon={I.ban} onClick={() => setActing('cancel')}>{verb}…</Button>}
        {can.request && <Button kind="main" icon={I.send} onClick={() => setActing('request')}>{po ? 'Request cancellation…' : 'Request withdrawal…'}</Button>}
      </Foot>
    </div>
    {acting === 'request' && <CancelWindow id="rg-request" main title={po ? `Ask to cancel ${docName(doc)}` : `Ask to withdraw the RFQ to ${doc.vendorName}`}
      line={`${doc.vendorName} · ${doc.batch.name}. The Director decides; nothing changes until then.`}
      lines={toLines(doc.lines.map((line) => line.request ? { ...line, open: false, stage: 'Requested' } : line))} confirm="Send request" busyLabel="Sending…"
      reason={{ required: true, hint: 'The Director reads it with the request.' }}
      notes={<p className="text-small text-muted">Parts already asked about or received can't be ticked.</p>}
      onSubmit={async ({ ids, reason }) => { await requestCancel(doc, picked(ids), reason); done(`Request sent to the Director for ${plural(ids.length, 'part')}.`) }} onClose={close} />}
    {(acting === 'cancel' || acting === 'approve') && <CancelWindow id="rg-cancel" title={po ? `Cancel ${docName(doc)}?` : `Withdraw the RFQ to ${doc.vendorName}?`}
      line={`${doc.vendorName} · ${doc.batch.name}`} lines={toLines(doc.lines)} only={acting === 'approve' ? can.asked.map((line) => line.id) : undefined}
      confirm={po ? 'Cancel PO' : 'Withdraw RFQ'} busyLabel={po ? 'Cancelling…' : 'Withdrawing…'}
      reason={doc.scope === 'std' ? { required: true, hint: 'Kept in the part history. The vendor does not see it.' } : { required: false, hint: 'Kept internal. The vendor does not see it.' }}
      email={emailed || undefined}
      notes={<CancelNotes doc={doc} />}
      onSubmit={async ({ ids, reason, note }) => {
        const result = await cancelDoc(doc, picked(ids), { reason, note })
        if (result.status === 'failed') throw new Error(`The email to ${doc.vendorName} did not go out${result.error ? ` (${result.error})` : ''}, so nothing was cancelled. Try again.`)
        outcome(result, ids.length)
      }} onClose={close} />}
    {acting === 'decline' && <DeclineWindow doc={doc} lines={can.asked} onClose={close} onDone={(count) => done(`Request declined for ${plural(count, 'part')}. PPC was told; the ${noun} stays as it is.`)} />}
  </SidePanel>
}

/** The foot shows only when there is something to do. */
function Foot({ children }: { children: ReactNode }) {
  const list = (Array.isArray(children) ? children : [children]).filter(Boolean)
  return list.length ? <footer className="pn-foot">{children}</footer> : null
}

/** The parts: one compact block for a single part, rows for more. */
function PartList({ doc }: { doc: RegisterDoc }) {
  const po = doc.kind === 'PO'
  const facts = (line: RegisterLine) => [pcs(line.quantity), po && line.received ? `${line.received} received` : '', po && line.due && line.due !== doc.due ? `due ${shortDate(line.due)}` : '', !po ? line.price ? `quoted ₹${line.price}` : 'no quote yet' : ''].filter(Boolean).join(' · ')
  if (doc.lines.length === 1) {
    const [line] = doc.lines
    return <div className="flex items-start gap-3"><div className="min-w-0 flex-1"><b>{lineTitle(line)}</b><small className="block text-muted">{lineText(line)}</small><small className="block text-muted">{facts(line)}</small></div><Status signal={stageSignal(line.stage)}>{line.stage}</Status></div>
  }
  return <ul className="pn-rows" aria-label="Parts">{doc.lines.map((line) => <li key={line.id}>
    <div className="min-w-0 flex-1"><b>{lineTitle(line)}</b><small className="block text-muted">{lineText(line)}</small><small className="block text-muted">{facts(line)}</small></div>
    <Status signal={stageSignal(line.stage)}>{line.stage}</Status>
  </li>)}</ul>
}

/** What else a cancellation does, said before the buttons. */
function CancelNotes({ doc }: { doc: RegisterDoc }) {
  const po = doc.kind === 'PO'
  const items = doc.scope === 'std'
    ? [po ? 'The lines go back to Electrical Head for stock and approval, and the PO number is released.' : 'The vendor leaves these lines\' RFQ; its quote is removed.', doc.offSystem ? 'No email: it is recorded only.' : 'It takes effect once the email has gone out.']
    : [po ? 'The parts go back to PPC to order again.' : 'The vendor leaves these parts\' RFQ; its quote is removed.', doc.offSystem ? 'No email: it is recorded only.' : `${doc.vendorName} is emailed.`]
  return <ul className="grid list-disc gap-1 pl-5 text-small text-muted">{items.map((text) => <li key={text}>{text}</li>)}</ul>
}

/** The Director keeps the PO or RFQ PPC asked about. */
function DeclineWindow({ doc, lines, onClose, onDone }: { doc: RegisterDoc; lines: RegisterLine[]; onClose: () => void; onDone: (count: number) => void }) {
  const [busy, setBusy] = useState(false), [error, setError] = useState('')
  const confirm = useRef<HTMLButtonElement>(null)
  const run = async () => {
    setBusy(true); setError('')
    try { await declineCancel(doc, lines); onDone(lines.length) } catch (cause) { setError(failure(cause, 'Could not decline the request.')); setBusy(false) }
  }
  return <Window id="rg-decline" question="todo" title={`Keep ${docName(doc)}?`} line={`${doc.vendorName} · ${doc.batch.name}`} busy={busy} initialFocus={confirm} onClose={onClose}
    actions={<><Button disabled={busy} onClick={onClose}>Back</Button><Button ref={confirm} kind="main" icon={I.x} busy={busy} busyLabel="Declining…" onClick={() => void run()}>Decline request</Button></>}>
    <p>{`PPC's request for ${lines.length === 1 ? lineTitle(lines[0]) : plural(lines.length, 'part')} is declined. The ${doc.kind} stays as it is, and PPC is told.`}</p>
    {error && <Message>{error}</Message>}
  </Window>
}

/** A cancel or withdraw email that may have reached the vendor: Purchase checks the mailbox and records what happened. */
function PendingEmail({ doc, canSettle, onSettled }: { doc: RegisterDoc; canSettle: boolean; onSettled: (text: string, tone?: 'success' | 'error') => void }) {
  const pending = doc.pendingEmail!
  const [busy, setBusy] = useState(false), [error, setError] = useState('')
  const settle = async (delivery: 'sent' | 'not-sent') => {
    setBusy(true); setError('')
    try {
      await settleStdNotice(pending.dispatchId, delivery)
      onSettled(delivery === 'sent' ? `Recorded as sent: the ${pending.kind === 'PO' ? 'cancellation' : 'withdrawal'} now applies.` : 'Recorded as not sent. Nothing changed; cancel again when ready.')
    } catch (cause) { setError(failure(cause, 'Could not record the email.')) } finally { setBusy(false) }
  }
  const what = pending.kind === 'PO' ? 'cancellation' : 'withdrawal'
  // A note is a paragraph, so the buttons stand below it.
  return <div className="grid gap-2">
    <Note signal="todo">
      <b>{pending.status === 'sending' ? `The ${what} email is being sent` : `The ${what} email may not have gone out`}</b>
      <span className="block">{`Nothing changes until it is settled. Check ${pending.mailbox ?? 'the sending mailbox'} for the message to ${doc.vendorName}.`}</span>
    </Note>
    {canSettle && pending.status === 'uncertain' && <span className="flex flex-wrap gap-2">
      <Button busy={busy} busyLabel="Saving…" onClick={() => void settle('sent')}>It was sent</Button>
      <Button kind="quiet" disabled={busy} onClick={() => void settle('not-sent')}>Not sent</Button>
    </span>}
    {error && <Message onClose={() => setError('')}>{error}</Message>}
  </div>
}
