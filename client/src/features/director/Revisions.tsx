import { useEffect, useId, useState } from 'react'
import { useSearchParams } from 'react-router'
import { ArrowRight, Ban, Check, ChevronDown, CircleAlert, ClipboardCheck, FileStack, RefreshCw, Repeat2, Undo2 } from 'lucide-react'
import { orderLabel } from '../../domain/orders'
import { listRevisions, type RevisionList, type RevisionOrder, type RevisionOutcome, type RevisionRequest } from '../../lib/revisions-api'
import { PersistentMessage } from '../../shared/components/PersistentMessage'
import { RevisionFileLinks, REVISION_STAGE_TONE } from '../../shared/components/Revision'
import { PageHeading, PartPreview, SearchBox, shortDate, shortDateTime, StatusBadge } from '../../shared/components/ui'
import { useLiveQuery } from '../../shared/hooks/useLiveQuery'
import { tw } from '../../shared/styles/classes'
import { NoticeEmailStatus } from './NoticeEmail'
import { ApproveDialog, RejectDialog } from './RevisionDialogs'
import { choiceKey, droppedCad, effectOf, OUTCOME_LABEL, type RevisionChoice, type RevisionChoices } from './revision-effects'

/** Tells the sidebar's count that a request was decided here. */
export const REVISIONS_CHANGED = 'denso:revisions-changed'

type Result = { tone: 'ok' | 'error'; text: string }
const STATUS_LOOK = { Pending: { tone: 'amber', icon: Check }, Approved: { tone: 'green', icon: Check }, Rejected: { tone: 'red', icon: Ban }, Withdrawn: { tone: 'neutral', icon: Undo2 } } as const
const OUTCOMES: { value: RevisionOutcome; icon: typeof Check }[] = [{ value: 'record', icon: ClipboardCheck }, { value: 'reorder', icon: Repeat2 }]
const EMAIL_SENT = { REVISION: 'Revised drawing emailed', CANCEL: 'Cancellation emailed', WITHDRAW: 'RFQ withdrawal emailed' } as const

/** One open order: where the part is, and Record only or Reorder. Nothing is chosen for the Director. */
function OrderChoice({ order, choice, missing, onChange }: { order: RevisionOrder; choice?: RevisionChoice; missing: boolean; onChange: (choice: RevisionChoice) => void }) {
  const id = useId()
  const vendors = order.openWith.map((work) => work.poNumber ? `${work.vendorName} (${work.poNumber})` : work.vendorName).join(', ')
  return <li className={`grid gap-3 rounded-xl border p-3.5 ${missing ? 'border-danger-ink' : 'border-line'}`}>
    <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5 text-[12.5px] text-ink-soft">
      <strong id={`${id}-order`} className="text-[13px] font-extrabold text-ink">{order.label}</strong>
      {order.stage && <StatusBadge tone={REVISION_STAGE_TONE[order.stage]}>{order.stage}</StatusBadge>}
      {order.orderStatus === 'On hold' && <StatusBadge tone="amber">On hold</StatusBadge>}
      <span className="min-w-0 break-words">{order.detail}</span>
      {!order.choice && <span className="ml-auto font-bold">{OUTCOME_LABEL.auto}</span>}
    </div>
    {order.choice && <div role="radiogroup" aria-labelledby={`${id}-order`} aria-describedby={missing ? `${id}-error` : undefined} className="grid grid-cols-2 gap-2.5 max-[640px]:grid-cols-1">
      {OUTCOMES.map(({ value, icon: Icon }) => {
        const blocked = value === 'reorder' ? order.reorderBlocked : undefined
        const on = choice?.outcome === value
        return <label key={value} className={`flex min-w-0 items-start gap-2.5 rounded-xl p-3 ring-1 transition-colors has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-[var(--focus-line)] ${on ? 'bg-accent-soft ring-accent' : 'ring-line'} ${blocked ? 'cursor-not-allowed bg-surface-soft' : on ? 'cursor-pointer' : 'cursor-pointer bg-surface hover:bg-surface-hover'}`}>
          <input type="radio" name={`${id}-outcome`} className="mt-0.5 size-4 shrink-0 accent-[var(--accent)] outline-none" checked={on} disabled={!!blocked} onChange={() => onChange({ emailVendors: true, note: '', ...choice, outcome: value })} />
          <span className="min-w-0 text-[12px] leading-snug text-ink-soft"><b className={`mb-0.5 flex items-center gap-1.5 text-[13px] font-extrabold ${blocked ? 'text-muted' : 'text-ink'}`}><Icon size={14} aria-hidden="true" />{OUTCOME_LABEL[value]}</b>{blocked ?? effectOf(order, value)}</span>
        </label>
      })}
    </div>}
    {missing && <small id={`${id}-error`} className="text-[11.5px] font-semibold text-danger-ink">Choose Record only or Reorder.</small>}
    {choice?.outcome === 'record' && vendors && <label className={tw('vo-check')}>
      <input type="checkbox" checked={choice.emailVendors} onChange={(event) => onChange({ ...choice, emailVendors: event.target.checked })} />
      <span>Email the revised drawing to <b className="text-ink">{vendors}</b> in the same thread</span>
    </label>}
    {choice?.outcome === 'record' && order.cadMissing.length > 0 && <p className={`${tw('qr-warn')} flex items-start gap-2`}><CircleAlert size={15} className="mt-0.5 shrink-0" aria-hidden="true" /><span>The vendor has the old {order.cadMissing.join(' and ')} and this request has no new one.</span></p>}
  </li>
}

/** Current and revised files side by side. */
function FileCompare({ request }: { request: RevisionRequest }) {
  const cad = droppedCad(request)
  return <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-3 max-[640px]:grid-cols-1 max-[640px]:gap-2">
    <div className="grid content-start gap-1 self-stretch rounded-xl bg-surface-soft px-3.5 py-3"><b className="text-[12px] font-extrabold text-ink-soft">Current · Rev {request.rev - 1}</b><RevisionFileLinks files={request.current} /></div>
    <ArrowRight size={18} className="text-muted max-[640px]:rotate-90 max-[640px]:justify-self-center" aria-hidden="true" />
    <div className="grid content-start gap-1 self-stretch rounded-xl bg-accent-soft px-3.5 py-3"><b className="text-[12px] font-extrabold text-ink">Revised · Rev {request.rev}</b><RevisionFileLinks files={request.files} />{cad.length > 0 && <small className="text-[11.5px] font-semibold text-warning-ink">No new {cad.join(' or ')}</small>}</div>
  </div>
}

function Identity({ request }: { request: RevisionRequest }) {
  return <span className="min-w-0 flex-1 basis-48">
    <small className="block truncate text-[11px] font-bold text-muted">Model {request.modelCode}{request.modelName ? ` · ${request.modelName}` : ''}</small>
    <strong className="block text-[14px] font-extrabold break-words text-ink">{request.partNo} · {request.partName}</strong>
  </span>
}

/** One waiting request. The open one shows its files and orders; the rest fold to a line. */
function PendingCard({ request, open, onToggle, onDecided, onDialog }: { request: RevisionRequest; open: boolean; onToggle: () => void; onDecided: (result: Result) => void; onDialog: (open: boolean) => void }) {
  const [choices, setChoices] = useState<RevisionChoices>({})
  const [checked, setChecked] = useState(false)
  const [dialog, setDialogState] = useState<'approve' | 'reject' | null>(null)
  const setDialog = (value: typeof dialog) => { setDialogState(value); onDialog(!!value) }
  const orders = request.orders ?? []
  const waiting = orders.filter((order) => order.choice && !choices[choiceKey(order)])
  const name = `Rev ${request.rev} of ${request.partNo}`
  const review = () => { setChecked(true); if (!waiting.length) setDialog('approve') }
  const approved = (emails: { status: string }[]) => {
    const unsent = emails.filter((email) => email.status !== 'sent').length
    setDialog(null)
    onDecided(unsent
      ? { tone: 'error', text: `${name} approved, but ${unsent} ${unsent === 1 ? 'email' : 'emails'} did not go out. Settle ${unsent === 1 ? 'it' : 'them'} under Decided.` }
      : { tone: 'ok', text: `${name} approved${emails.length ? `. ${emails.length} ${emails.length === 1 ? 'vendor email' : 'vendor emails'} sent` : ''}.` })
  }
  return <article id={`revision-${request.id}`} className={`${tw('surface')} scroll-mt-6 overflow-clip`} aria-label={name}>
    <div className="flex items-center gap-3.5 px-5 py-4 max-[640px]:px-3.5">
      {request.preview && <PartPreview part={{ partNo: request.partNo, preview: request.preview }} downloadable={false} />}
      <button type="button" className="flex min-w-0 flex-1 cursor-pointer flex-wrap items-center gap-x-4 gap-y-2 rounded-lg border-0 bg-transparent p-0 text-left focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[var(--focus-line)]" aria-expanded={open} onClick={onToggle}>
        <Identity request={request} />
        <span className="flex shrink-0 items-center gap-3">
          <StatusBadge tone="amber">Rev {request.rev}</StatusBadge>
          {!open && <span className="text-[12px] font-semibold text-muted">{request.requestedBy} · {shortDate(request.requestedAt)}</span>}
          <ChevronDown size={18} className={`text-muted transition-transform motion-reduce:transition-none ${open ? 'rotate-180' : ''}`} aria-hidden="true" />
        </span>
      </button>
    </div>
    {open && <div className="grid grid-cols-[minmax(0,1fr)] gap-4 border-t border-line-soft p-5 max-[640px]:p-3.5">
      <p className="m-0 text-[13px] leading-relaxed break-words text-ink">{request.reason}<span className="mt-0.5 block text-[11.5px] font-semibold text-muted">{request.requestedBy} · {shortDateTime(request.requestedAt)}</span></p>
      <FileCompare request={request} />
      {request.blocked ? <p role="alert" className={tw('q-error')}>{request.blocked}</p>
        : orders.length ? <ul className="m-0 grid list-none gap-3 p-0" aria-label="Open orders">{orders.map((order) => <OrderChoice key={choiceKey(order)} order={order} choice={choices[choiceKey(order)]} missing={checked && waiting.includes(order)} onChange={(choice) => setChoices((old) => ({ ...old, [choiceKey(order)]: choice }))} />)}</ul>
        : <p className={tw('q-empty')}>No open order has this part. Only the model's drawing changes.</p>}
      <div className="flex flex-wrap justify-end gap-2.5 border-t border-line-soft pt-4">
        <button type="button" className={`${tw('button q-touch')} border border-line bg-danger-soft text-danger-ink`} onClick={() => setDialog('reject')}><Ban size={16} aria-hidden="true" />Reject…</button>
        {!request.blocked && <button type="button" className={tw('button button-primary q-touch')} onClick={review}><ClipboardCheck size={16} aria-hidden="true" />Review and approve…</button>}
      </div>
    </div>}
    {dialog === 'approve' && <ApproveDialog request={request} choices={choices} onClose={() => setDialog(null)} onDone={approved} />}
    {dialog === 'reject' && <RejectDialog request={request} onClose={() => setDialog(null)} onDone={() => { setDialog(null); onDecided({ tone: 'ok', text: `${name} rejected. The Designer has been notified.` }) }} />}
  </article>
}

function DecidedCard({ request, emails, highlight, onSettled }: { request: RevisionRequest; emails: RevisionList['emails']; highlight: boolean; onSettled: (message: string) => void }) {
  const look = STATUS_LOOK[request.status]
  const Icon = look.icon
  return <article id={`revision-${request.id}`} className={`${tw('surface')} grid scroll-mt-6 grid-cols-[minmax(0,1fr)] gap-3 px-5 py-4 max-[640px]:px-3.5 ${highlight ? 'ring-2 ring-[var(--accent)]' : ''}`} aria-label={`Rev ${request.rev} of ${request.partNo}`}>
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2"><Identity request={request} /><StatusBadge tone="neutral">Rev {request.rev}</StatusBadge><StatusBadge tone={look.tone}>{request.status}</StatusBadge></div>
    <p className="m-0 text-[12.5px] leading-relaxed break-words text-ink-soft">{request.reason} <span className="text-muted">· {request.requestedBy}, {shortDate(request.requestedAt)}</span></p>
    {request.decidedAt && <p className="m-0 flex items-start gap-1.5 text-[12.5px] text-ink-soft"><Icon size={14} className="mt-0.5 shrink-0 text-muted" aria-hidden="true" /><span className="min-w-0 break-words">{request.decisionReason && <>{request.decisionReason} </>}<span className="text-muted">{request.decisionReason && '· '}{request.decidedBy}, {shortDateTime(request.decidedAt)}</span></span></p>}
    {request.filesKept && <FileCompare request={request} />}
    {!!request.outcomes?.length && <ul className="m-0 grid list-none gap-2 p-0" aria-label="Decision per order">{request.outcomes.map((outcome) => <li key={outcome.orderCode} className="grid gap-2 rounded-xl bg-surface-soft px-3.5 py-2.5 text-[12.5px] text-ink-soft">
      <span className="flex flex-wrap items-center gap-x-2.5 gap-y-1"><b className="font-extrabold text-ink">{orderLabel(outcome.orderCode)}</b><StatusBadge tone={outcome.outcome === 'reorder' ? 'amber' : 'green'}>{outcome.outcome === 'auto' ? 'Took the new drawing' : OUTCOME_LABEL[outcome.outcome]}</StatusBadge>{outcome.stage && <span>was {outcome.stage}</span>}</span>
      {outcome.emails?.map((email) => {
        const state = emails[email.dispatchId]
        return <span key={email.dispatchId} className="flex flex-wrap items-center gap-x-2.5 gap-y-1"><span>{email.vendorName}</span><NoticeEmailStatus dispatchId={email.dispatchId} status={state?.status ?? 'sent'} vendorName={email.vendorName} sentLabel={EMAIL_SENT[email.kind]} onSettled={onSettled} />{state?.status === 'failed' && state.error && <small className="basis-full text-danger-ink">{state.error}</small>}</span>
      })}
    </li>)}</ul>}
  </article>
}

/**
 * The Director decides drawing revisions: the Designer's new files against the current ones, and per open order
 * whether only the drawing changes or the part is ordered again. `?request=<id>` (the notification) opens one.
 */
export function RevisionsPage() {
  const [params, setParams] = useSearchParams()
  const [dialogOpen, setDialogOpen] = useState(false)
  const [search, setSearch] = useState('')
  const [message, setMessage] = useState<Result | null>(null)
  const list = useLiveQuery(listRevisions, { busy: dialogOpen })
  const data = list.data
  const wanted = params.get('request')
  const tab = params.get('tab') === 'decided' || (wanted && data?.decided.some((item) => item.id === wanted)) ? 'decided' : 'pending'
  const query = search.trim().toLowerCase()
  const matches = (item: RevisionRequest) => !query || [item.partNo, item.partName, item.modelCode, item.modelName, item.requestedBy].join(' ').toLowerCase().includes(query)
  const pending = (data?.pending ?? []).filter(matches), decided = (data?.decided ?? []).filter(matches)
  // Without one in the address, the request that waits longest is open; an empty `request` folds them all.
  const openId = wanted ?? pending[0]?.id
  const loaded = !!data
  useEffect(() => {
    if (loaded && wanted) document.getElementById(`revision-${wanted}`)?.scrollIntoView?.({ block: 'start', behavior: 'smooth' })
  }, [loaded, wanted])
  const changed = () => { window.dispatchEvent(new Event(REVISIONS_CHANGED)); void list.refresh() }
  const decide = (result: Result) => { setMessage(result); setParams({}, { replace: true }); changed() }

  return <>
    <PageHeading eyebrow="DIRECTOR / REVISIONS" title="Drawing revisions" />
    <div className="mb-4 empty:hidden"><PersistentMessage scope="director-revisions-notice" text={message?.text} kind={message?.tone === 'error' ? 'error' : 'success'} onDismiss={() => setMessage(null)} /></div>
    <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
      <div className={tw('segmented')} role="tablist" aria-label="Revision requests">
        <button type="button" role="tab" aria-selected={tab === 'pending'} onClick={() => setParams({}, { replace: true })}>Pending <span>{data?.pending.length ?? 0}</span></button>
        <button type="button" role="tab" aria-selected={tab === 'decided'} onClick={() => setParams({ tab: 'decided' }, { replace: true })}>Decided <span>{data?.decided.length ?? 0}</span></button>
      </div>
      <SearchBox value={search} onChange={setSearch} placeholder="Search part, model or Designer" />
    </div>
    {!data ? list.error
      ? <div className="grid justify-items-start gap-3"><p role="alert" className={tw('q-error')}>{list.error}</p><button type="button" className={tw('button button-secondary q-touch')} onClick={() => void list.refresh()}><RefreshCw size={15} aria-hidden="true" />Try again</button></div>
      : <div className="grid gap-3" role="status" aria-label="Loading revisions">{Array.from({ length: 3 }, (_, index) => <span key={index} className="block h-20 animate-pulse rounded-2xl bg-surface motion-reduce:animate-none" />)}</div>
      : <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
        {tab === 'pending' ? pending.map((request) => <PendingCard key={request.id} request={request} open={openId === request.id} onToggle={() => setParams({ request: openId === request.id ? '' : request.id }, { replace: true })} onDecided={decide} onDialog={(open) => { setDialogOpen(open); if (!open) void list.refresh() }} />)
          : decided.map((request) => <DecidedCard key={request.id} request={request} emails={data.emails} highlight={request.id === wanted} onSettled={(text) => { setMessage({ tone: 'ok', text }); changed() }} />)}
        {!(tab === 'pending' ? pending : decided).length && <div className={tw('qr-empty')}>{tab === 'pending' ? <Check size={26} aria-hidden="true" /> : <FileStack size={26} aria-hidden="true" />}<strong>{query ? 'No matching revisions' : tab === 'pending' ? 'No revisions waiting' : 'No revisions decided yet'}</strong></div>}
      </div>}
  </>
}
