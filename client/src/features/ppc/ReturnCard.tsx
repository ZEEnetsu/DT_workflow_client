import type { MouseEvent, ReactNode } from 'react'
import { Link } from 'react-router'
import { ArrowUpRight, CalendarClock, CalendarPlus, CheckCheck, ChevronRight, Factory, Hourglass, PackageCheck, ReceiptText, RotateCcw, ScanSearch, Send, Stamp, Truck, Undo2, Wrench, type LucideIcon } from 'lucide-react'
import { dayLabel, daysBetween, validDay } from '../../domain/days'
import { orderQuantity, partPriority, requiredPieces } from '../../domain/model'
import { isBackward, pcs, pieces, REORDER_STEPS, reorderProgress, RETURN_STEPS, VERDICT_KEYS, VERDICT_LABEL, type ClosedItem, type ConfirmItem, type ReorderItem, type ReworkItem } from '../../domain/quality'
import { reworkDue, reworkStage } from '../../domain/receiving'
import type { InspectionLot, LotSource, Part, ReturnStatus, ReworkBatch, Verdict } from '../../domain/types'
import { BusyIcon, PartPreview, PriorityBadge, shortDate, shortDateTime, StatusBadge } from '../../shared/components/ui'
import { tw } from '../../shared/styles/classes'
import { FindingView } from '../quality/InspectionDrawer'
import { DueChip } from './stage-ui'

export type Photo = { name: string; url: string }
const SOURCE_TONE: Record<LotSource, 'blue' | 'purple' | 'amber' | 'red'> = { Delivery: 'blue', Replacement: 'purple', 'In-house machining': 'blue', 'Rework return': 'amber', 'Assembly issue': 'red' }

/** What every card needs from the page: names, the request in flight, the photo viewer and machine-aware links. */
export interface CardContext {
  vendorName: (code?: string) => string
  machineName: (code: string) => string
  /** The card whose request is in flight. */
  busyKey: string | null
  onPhoto: (photo: Photo) => void
  /** Switches to the part's machine before a PPC page opens; false when the user kept unsaved sheet edits. */
  onOpen: (machineCode: string) => boolean
  /** Today in India (YYYY-MM-DD): rework and orders past their due day are Delayed. */
  today: string
}

/** Picture, part number and name, machine and assembly; `aside` holds the card's piece count. */
function PartHead({ part, ctx, tag, aside }: { part: Part; ctx: CardContext; tag?: ReactNode; aside?: ReactNode }) {
  return <header className={tw('qr-card-head')}>
    <span className={tw('qr-media')}><PartPreview part={part} /></span>
    <div className={tw('qr-title')}>
      <span className={tw('qr-title-top')}><span className={tw('part-code')}>{part.partNo}</span><PriorityBadge priority={partPriority(part)} />{tag}</span>
      <strong>{part.partName}</strong>
      <small>{part.machineCode} · {ctx.machineName(part.machineCode)} · {part.assemblyName}</small>
    </div>
    {aside}
  </header>
}

const Pieces = ({ count }: { count: number }) => <span className={tw('qr-qty')}><b>{count}</b><small>{count === 1 ? 'piece' : 'pieces'}</small></span>

function VendorLine({ code, poNumber, ctx }: { code?: string; poNumber?: string; ctx: CardContext }) {
  return <p className={tw('qr-vendor')}><Truck size={15} aria-hidden="true" /><span>{code ? ctx.vendorName(code) : 'Vendor not chosen yet'}</span>{poNumber && <span className={tw('qr-po')}>{poNumber}</span>}</p>
}

/** Quality's verdict as a stamp: the three counts, who inspected and when. */
export function InspectorStamp({ verdict }: { verdict: Pick<Verdict, 'counts' | 'at' | 'by'> }) {
  return <div className={tw('qr-stamp')}>
    <span className={tw('qr-stamp-seal')} aria-hidden="true"><Stamp size={20} /></span>
    <span className={tw('qr-stamp-counts')}>{VERDICT_KEYS.map((key) => <span key={key} className={tw(`qr-stamp-count q-count-${key}`)} data-zero={verdict.counts[key] === 0}><b>{verdict.counts[key]}</b>{VERDICT_LABEL[key]}</span>)}</span>
    <p className={tw('qr-stamp-by')}>Inspected by <b>{verdict.by}</b> · <time dateTime={verdict.at}>{shortDateTime(verdict.at)}</time></p>
  </div>
}

/** The lot's findings: defects, remark and photos for each returned outcome. */
function Findings({ lot, ctx, only }: { lot: InspectionLot; ctx: CardContext; only?: 'rework' | 'reject' }) {
  const findings = lot.verdict?.findings
  return <>{(['rework', 'reject'] as const).filter((key) => (!only || key === only) && findings?.[key]).map((key) => <FindingView key={key} kind={key} finding={findings![key]!} onPhoto={ctx.onPhoto} />)}</>
}

/** A link to another PPC page that first switches to the part's machine; `next` marks the page that moves the part on. */
function PageLink({ to, part, ctx, icon: Icon, next = false, children }: { to: string; part: Part; ctx: CardContext; icon: LucideIcon; next?: boolean; children: ReactNode }) {
  const open = (event: MouseEvent) => { if (!ctx.onOpen(part.machineCode)) event.preventDefault() }
  return <Link className={tw('qr-link')} data-next={next} to={to} onClick={open}><Icon size={15} aria-hidden="true" />{children}<ArrowUpRight size={14} aria-hidden="true" /></Link>
}

/** A verdict that sent pieces back: PPC reads it and confirms; the verdict itself is Quality's. */
export function ConfirmCard({ item, ctx, onConfirm }: { item: ConfirmItem; ctx: CardContext; onConfirm: () => void }) {
  const { part, lot } = item
  return <article className={tw('qr-card')} data-kind="confirm" aria-label={`${part.partNo} round ${lot.round}`}>
    <PartHead part={part} ctx={ctx} tag={<StatusBadge tone={SOURCE_TONE[lot.source]}>Round {lot.round} · {lot.source}</StatusBadge>} aside={<Pieces count={lot.qty} />} />
    <div className={tw('qr-body')}>
      <VendorLine code={lot.vendorCode} poNumber={lot.poNumber} ctx={ctx} />
      <InspectorStamp verdict={lot.verdict!} />
      <Findings lot={lot} ctx={ctx} />
    </div>
    <footer className={tw('qr-foot')}>
      <span className={tw('qr-foot-note')}>Received <b>{shortDate(lot.deliveredAt)}</b></span>
      <button type="button" className={tw('qr-action')} disabled={!!ctx.busyKey} onClick={onConfirm}><CheckCheck size={16} aria-hidden="true" />Confirm verdict</button>
    </footer>
  </article>
}

const REWORK_ICONS: Record<ReturnStatus, LucideIcon> = { 'At vendor': Factory, Received: PackageCheck }
/** In-house batches are in machining, not at a vendor. */
const stepLabel = (status: ReturnStatus, batch: ReworkBatch) => batch.inHouse && status === 'At vendor' ? 'In machining' : status

/** The day the pieces are expected back (struck once revised), the revised day, how it stands today, and the day they came. */
function ReturnDates({ batch, today }: { batch: ReworkBatch; today: string }) {
  const expected = validDay(batch.expectedDate), revised = validDay(batch.revisedDate), due = reworkDue(batch), received = validDay(batch.receivedDate)
  const late = reworkStage(batch, today) === 'Delayed'
  const chip = due && batch.status !== 'Received' ? <DueChip days={daysBetween(today, due)} /> : null
  return <dl className={tw('qr-dates')} aria-label="Return dates">
    <div data-late={late && !revised}>
      <dt>Expected back</dt>
      <dd>{expected
        ? revised ? <s className={tw('due-struck')} title="Agreed with the vendor">{dayLabel(expected)}</s> : <><span className="tabular-nums">{dayLabel(expected)}</span>{chip}</>
        : <span className={tw('muted-cell')}>Not set</span>}</dd>
    </div>
    {revised && <div data-late={late}><dt>Revised</dt><dd><span className="tabular-nums">{dayLabel(revised)}</span>{chip}</dd></div>}
    {batch.status === 'Received' && <div><dt>Received</dt><dd><span className="tabular-nums">{received ? dayLabel(received) : shortDate(batch.statusAt)}</span></dd></div>}
  </dl>
}

/**
 * Reworked pieces at their vendor: a two-step stepper (At vendor, Received) PPC moves along, Delayed once
 * past the day they are due back; moving back asks for a reason. PPC sets or revises the return day here.
 */
export function ReworkCard({ item, ctx, onMove, onDates }: { item: ReworkItem; ctx: CardContext; onMove: (status: ReturnStatus) => void; onDates: () => void }) {
  const { part, batch, lot, returnLot } = item
  const stage = reworkStage(batch, ctx.today)
  const step = RETURN_STEPS.indexOf(batch.status)
  const late = stage === 'Delayed'
  const busy = ctx.busyKey === item.key
  return <article className={tw('qr-card')} data-kind="rework" aria-label={`${part.partNo} rework ${stage}`}>
    <PartHead part={part} ctx={ctx} tag={<StatusBadge tone="amber">{batch.remake ? 'Remake' : 'Rework'}{lot ? ` · from round ${lot.round}` : ''}</StatusBadge>} aside={<Pieces count={batch.qty} />} />
    <div className={tw('qr-body')}>
      {batch.inHouse ? <p className={tw('qr-vendor')}><Factory size={15} aria-hidden="true" /><span>{batch.remake ? 'In-house · machine again from new material' : 'In-house · rework on the shop floor'}</span></p> : <VendorLine code={batch.vendorCode} poNumber={batch.poNumber} ctx={ctx} />}
      <ol className={tw('qr-steps')} aria-label="Rework status">{RETURN_STEPS.map((status, index) => {
        const Icon = REWORK_ICONS[status]
        const current = status === batch.status
        const back = isBackward(batch.status, status)
        return <li key={status} data-state={index < step ? 'done' : current ? 'current' : 'todo'} data-late={current && late}>
          <span className={tw('qr-step-node')} aria-hidden="true">{busy && current ? <BusyIcon busy icon={Icon} /> : <Icon size={16} />}</span>
          <span className={tw('qr-step-btns')}>{current
            ? <span className={tw('qr-step-now')} aria-current="step" data-late={late}>{late ? 'Delayed' : stepLabel(status, batch)}</span>
            : <button type="button" className={tw('qr-step-btn')} data-back={back} disabled={!!ctx.busyKey} aria-label={`${back ? 'Move back to' : 'Mark'} ${status}`} title={back ? `Move back to ${status} · needs a reason` : `Mark ${pcs(batch.qty)} ${status}`} onClick={() => onMove(status)}>
              {back && <Undo2 size={13} aria-hidden="true" />}{stepLabel(status, batch)}
            </button>}</span>
        </li>
      })}</ol>
      <ReturnDates batch={batch} today={ctx.today} />
      {batch.status === 'Received' && returnLot && <p className={tw('qr-note')}><ScanSearch size={15} aria-hidden="true" /><span>Back with Quality as <b>round {returnLot.round}</b> · awaiting inspection</span></p>}
      {lot && <Findings lot={lot} ctx={ctx} only="rework" />}
    </div>
    <footer className={tw('qr-foot')}>
      <span className={tw('qr-foot-note')}>{batch.status} since <b>{shortDate(batch.statusAt)}</b> · confirmed by <b>{batch.confirmedBy}</b></span>
      {batch.status !== 'Received' && (validDay(batch.expectedDate)
        ? <button type="button" className={tw('qr-soft-action')} disabled={!!ctx.busyKey} onClick={onDates}><CalendarClock size={15} aria-hidden="true" />Revise date</button>
        : <button type="button" className={tw('qr-action')} disabled={!!ctx.busyKey} onClick={onDates}><CalendarPlus size={16} aria-hidden="true" />Set expected return date</button>)}
    </footer>
  </article>
}

const REORDER_ICONS: LucideIcon[] = [Truck, ReceiptText, Send, PackageCheck]

/** A replacement order for rejected pieces (or pieces short of the quantity), and the backlog waiting for one. */
export function ReorderCard({ item, ctx, onStart }: { item: ReorderItem; ctx: CardContext; onStart: () => void }) {
  const { part, flow, backlog, startable, qty, lots } = item
  const progress = flow && reorderProgress(flow, ctx.today)
  const short = startable - backlog
  return <article className={tw('qr-card')} data-kind="reorder" aria-label={`${part.partNo} re-order`}>
    <PartHead part={part} ctx={ctx} tag={<StatusBadge tone="red">Re-order</StatusBadge>} aside={<Pieces count={qty} />} />
    <div className={tw('qr-body')}>
      {flow && progress && <>
        <VendorLine code={flow.winningVendorCode} poNumber={flow.poNumber} ctx={ctx} />
        <ol className={tw('qr-steps')} aria-label="Re-order progress">{REORDER_STEPS.map((label, index) => {
          const Icon = REORDER_ICONS[index]
          return <li key={label} data-state={index < progress.step ? 'done' : index === progress.step ? 'current' : 'todo'} data-late={index === progress.step && progress.tone === 'red'} aria-current={index === progress.step ? 'step' : undefined}>
            <span className={tw('qr-step-node')} aria-hidden="true"><Icon size={16} /></span>
            <span className={tw('qr-step-label')}>{label}</span>
          </li>
        })}</ol>
        {progress.label !== REORDER_STEPS[progress.step] && <span className={tw('qr-badge-row')}><StatusBadge tone={progress.tone}>{progress.label} · {pcs(orderQuantity(part))}</StatusBadge></span>}
      </>}
      {backlog > 0 && <p className={tw('qr-note')}><Hourglass size={15} aria-hidden="true" /><span><b>{pieces(backlog)}</b> {startable ? 'waiting to be re-ordered' : `waiting until ${flow?.poNumber ?? 'the current order'} is received`}</span></p>}
      {short > 0 && <p className={tw('qr-note')}><Hourglass size={15} aria-hidden="true" /><span><b>{pieces(short)}</b> short of the {requiredPieces(part)} required</span></p>}
      {lots.map((lot) => lot.verdict?.findings.reject && <div key={lot.id} className={tw('qr-finding-group')}>
        <p className={tw('qr-round')}>Round {lot.round} · {pieces(lot.verdict.counts.reject)} rejected{lot.poNumber ? ` on ${lot.poNumber}` : ''}</p>
        <Findings lot={lot} ctx={ctx} only="reject" />
      </div>)}
    </div>
    <footer className={tw('qr-foot')}>
      <PageLink to="/ppc/quotations" part={part} ctx={ctx} icon={ReceiptText} next={progress?.next === 'quotation'}>Get quotation</PageLink>
      <PageLink to="/ppc/orders" part={part} ctx={ctx} icon={PackageCheck} next={progress?.next === 'order'}>Purchase orders</PageLink>
      {progress?.next === 'receiving' && <PageLink to={`/ppc/receiving?part=${encodeURIComponent(part.id)}`} part={part} ctx={ctx} icon={Truck} next>Vendor - Receiving</PageLink>}
      {startable > 0 && <button type="button" className={`${tw('qr-action')} ml-auto`} disabled={!!ctx.busyKey} onClick={onStart}><BusyIcon busy={ctx.busyKey === item.key} icon={RotateCcw} />Start re-order ({startable})</button>}
    </footer>
  </article>
}

/** PO of the order that replaced this lot's rejected pieces, current or archived. */
const replacedOn = (part: Part, lotId: string) =>
  [part.ppc.vendor, ...(part.ppc.vendorHistory ?? []).map((order) => order.flow)].find((flow) => flow?.reorder?.lotIds.includes(lotId))?.poNumber

/** A confirmed return whose rework and re-order are both done. */
export function ClosedCard({ item, ctx }: { item: ClosedItem; ctx: CardContext }) {
  const { part, lot, reworks } = item
  const verdict = lot.verdict!
  const lots = part.quality?.lots ?? []
  const po = replacedOn(part, lot.id)
  return <article className={tw('qr-card')} data-kind="closed" aria-label={`${part.partNo} round ${lot.round} closed`}>
    <PartHead part={part} ctx={ctx} tag={<StatusBadge tone="green">Round {lot.round} · closed</StatusBadge>} aside={<Pieces count={lot.qty} />} />
    <div className={tw('qr-body')}>
      <VendorLine code={lot.vendorCode} poNumber={lot.poNumber} ctx={ctx} />
      <InspectorStamp verdict={verdict} />
      <ul className={tw('qr-outcome-list')} aria-label="Follow-up">
        {reworks.map((batch) => {
          const back = lots.find((item) => item.id === batch.returnLotId)
          return <li key={batch.id}><Wrench size={15} aria-hidden="true" className={tw('q-count-rework')} /><span><b>{pcs(batch.qty)}</b> {batch.inHouse ? (batch.remake ? 'machined again in-house' : 'reworked in-house') : `reworked by ${ctx.vendorName(batch.vendorCode)}`} · back {shortDate(batch.statusAt)}{back ? ` as round ${back.round}` : ''}{back?.verdict ? ` · ${back.verdict.counts.ok} OK` : ''}</span></li>
        })}
        {verdict.counts.reject > 0 && <li><RotateCcw size={15} aria-hidden="true" className={tw('q-count-reject')} /><span><b>{pcs(verdict.counts.reject)}</b> re-ordered{po ? ` on ${po}` : ''}</span></li>}
      </ul>
      <details className={tw('qr-details')}>
        <summary><ChevronRight size={15} aria-hidden="true" />Findings</summary>
        <div><Findings lot={lot} ctx={ctx} /></div>
      </details>
    </div>
    <footer className={tw('qr-foot')}>
      <span className={tw('qr-foot-note')}>Confirmed by <b>{lot.finalizedBy ?? 'PPC'}</b> · {shortDate(lot.finalizedAt)}</span>
    </footer>
  </article>
}
