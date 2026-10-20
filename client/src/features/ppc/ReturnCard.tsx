import type { MouseEvent, ReactNode } from 'react'
import { Link } from 'react-router'
import { ArrowUpRight, CheckCheck, ChevronRight, Factory, Hourglass, PackageCheck, ReceiptText, RotateCcw, ScanSearch, Send, Stamp, Truck, Undo2, Wrench, type LucideIcon } from 'lucide-react'
import { orderQuantity, requiredPieces } from '../../domain/model'
import { isBackward, pcs, pieces, REORDER_STEPS, reorderProgress, returnStage, VERDICT_KEYS, VERDICT_LABEL, type ClosedItem, type ConfirmItem, type ReorderItem, type ReworkItem } from '../../domain/quality'
import type { InspectionLot, LotSource, Part, ReturnStatus, Verdict } from '../../domain/types'
import { BusyIcon, PartPreview, shortDate, shortDateTime, StatusBadge } from '../../shared/components/ui'
import { tw } from '../../shared/styles/classes'
import { FindingView } from '../quality/InspectionDrawer'

export type Photo = { name: string; url: string }
const SOURCE_TONE: Record<LotSource, 'blue' | 'purple' | 'amber' | 'red'> = { Delivery: 'blue', Replacement: 'purple', 'Rework return': 'amber', 'Assembly issue': 'red' }

/** What every card needs from the page: names, the request in flight, the photo viewer and machine-aware links. */
export interface CardContext {
  vendorName: (code?: string) => string
  machineName: (code: string) => string
  /** The card whose request is in flight. */
  busyKey: string | null
  onPhoto: (photo: Photo) => void
  /** Switches to the part's machine before a PPC page opens; false when the user kept unsaved sheet edits. */
  onOpen: (machineCode: string) => boolean
}

/** Picture, part number and name, machine and assembly; `aside` holds the card's piece count. */
function PartHead({ part, ctx, tag, aside }: { part: Part; ctx: CardContext; tag?: ReactNode; aside?: ReactNode }) {
  return <header className={tw('qr-card-head')}>
    <span className={tw('qr-media')}><PartPreview part={part} /></span>
    <div className={tw('qr-title')}>
      <span className={tw('qr-title-top')}><span className={tw('part-code')}>{part.partNo}</span>{tag}</span>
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
      <span className={tw('qr-foot-note')}>Delivered <b>{shortDate(lot.deliveredAt)}</b></span>
      <button type="button" className={tw('qr-action')} disabled={!!ctx.busyKey} onClick={onConfirm}><CheckCheck size={16} aria-hidden="true" />Confirm verdict</button>
    </footer>
  </article>
}

const REWORK_STAGES: { statuses: ReturnStatus[]; icon: LucideIcon }[] = [
  { statuses: ['At vendor'], icon: Factory },
  { statuses: ['In transit', 'Delayed'], icon: Truck },
  { statuses: ['Delivered'], icon: PackageCheck },
]

/** Reworked pieces at their vendor: a stepper PPC moves along; moving back asks for a reason. */
export function ReworkCard({ item, ctx, onMove }: { item: ReworkItem; ctx: CardContext; onMove: (status: ReturnStatus) => void }) {
  const { part, batch, lot, returnLot } = item
  const stage = returnStage(batch.status)
  const busy = ctx.busyKey === item.key
  return <article className={tw('qr-card')} data-kind="rework" aria-label={`${part.partNo} rework ${batch.status}`}>
    <PartHead part={part} ctx={ctx} tag={<StatusBadge tone="amber">Rework{lot ? ` · from round ${lot.round}` : ''}</StatusBadge>} aside={<Pieces count={batch.qty} />} />
    <div className={tw('qr-body')}>
      <VendorLine code={batch.vendorCode} poNumber={batch.poNumber} ctx={ctx} />
      <ol className={tw('qr-steps')} aria-label="Rework status">{REWORK_STAGES.map(({ statuses, icon: Icon }, index) =>
        <li key={statuses[0]} data-state={index < stage ? 'done' : index === stage ? 'current' : 'todo'} data-late={index === stage && batch.status === 'Delayed'}>
          <span className={tw('qr-step-node')} aria-hidden="true">{busy && index === stage ? <BusyIcon busy icon={Icon} /> : <Icon size={16} />}</span>
          <span className={tw('qr-step-btns')}>{statuses.map((status) => {
            if (status === batch.status) return <span key={status} className={tw('qr-step-now')} aria-current="step" data-late={status === 'Delayed'}>{status}</span>
            const back = isBackward(batch.status, status)
            return <button key={status} type="button" className={tw('qr-step-btn')} data-back={back} disabled={!!ctx.busyKey} aria-label={`${back ? 'Move back to' : 'Mark'} ${status}`} title={back ? `Move back to ${status} · needs a reason` : `Mark ${pcs(batch.qty)} ${status}`} onClick={() => onMove(status)}>
              {back && <Undo2 size={13} aria-hidden="true" />}{status}
            </button>
          })}</span>
        </li>)}
      </ol>
      {batch.status === 'Delivered' && returnLot && <p className={tw('qr-note')}><ScanSearch size={15} aria-hidden="true" /><span>Back with Quality as <b>round {returnLot.round}</b> · awaiting inspection</span></p>}
      {lot && <Findings lot={lot} ctx={ctx} only="rework" />}
    </div>
    <footer className={tw('qr-foot')}>
      <span className={tw('qr-foot-note')}>{batch.status} since <b>{shortDate(batch.statusAt)}</b> · confirmed by <b>{batch.confirmedBy}</b></span>
    </footer>
  </article>
}

const REORDER_ICONS: LucideIcon[] = [Truck, ReceiptText, Send, PackageCheck]

/** A replacement order for rejected pieces (or pieces short of the quantity), and the backlog waiting for one. */
export function ReorderCard({ item, ctx, onStart }: { item: ReorderItem; ctx: CardContext; onStart: () => void }) {
  const { part, flow, backlog, startable, qty, lots } = item
  const progress = flow && reorderProgress(flow)
  const short = startable - backlog
  return <article className={tw('qr-card')} data-kind="reorder" aria-label={`${part.partNo} re-order`}>
    <PartHead part={part} ctx={ctx} tag={<StatusBadge tone="red">Re-order</StatusBadge>} aside={<Pieces count={qty} />} />
    <div className={tw('qr-body')}>
      {flow && progress && <>
        <VendorLine code={flow.winningVendorCode} poNumber={flow.poNumber} ctx={ctx} />
        <ol className={tw('qr-steps')} aria-label="Re-order progress">{REORDER_STEPS.map((label, index) => {
          const Icon = REORDER_ICONS[index]
          return <li key={label} data-state={index < progress.step ? 'done' : index === progress.step ? 'current' : 'todo'} data-late={index === progress.step && flow.deliveryStatus === 'Delayed'} aria-current={index === progress.step ? 'step' : undefined}>
            <span className={tw('qr-step-node')} aria-hidden="true"><Icon size={16} /></span>
            <span className={tw('qr-step-label')}>{label}</span>
          </li>
        })}</ol>
        {progress.label !== REORDER_STEPS[progress.step] && <span className={tw('qr-badge-row')}><StatusBadge tone={progress.tone}>{progress.label} · {pcs(orderQuantity(part))}</StatusBadge></span>}
      </>}
      {backlog > 0 && <p className={tw('qr-note')}><Hourglass size={15} aria-hidden="true" /><span><b>{pieces(backlog)}</b> {startable ? 'waiting to be re-ordered' : `waiting until ${flow?.poNumber ?? 'the current order'} is delivered`}</span></p>}
      {short > 0 && <p className={tw('qr-note')}><Hourglass size={15} aria-hidden="true" /><span><b>{pieces(short)}</b> short of the {requiredPieces(part)} required</span></p>}
      {lots.map((lot) => lot.verdict?.findings.reject && <div key={lot.id} className={tw('qr-finding-group')}>
        <p className={tw('qr-round')}>Round {lot.round} · {pieces(lot.verdict.counts.reject)} rejected{lot.poNumber ? ` on ${lot.poNumber}` : ''}</p>
        <Findings lot={lot} ctx={ctx} only="reject" />
      </div>)}
    </div>
    <footer className={tw('qr-foot')}>
      <PageLink to="/ppc/quotations" part={part} ctx={ctx} icon={ReceiptText} next={progress?.next === 'quotation'}>Get quotation</PageLink>
      <PageLink to="/ppc/orders" part={part} ctx={ctx} icon={PackageCheck} next={progress?.next === 'order'}>Purchase orders</PageLink>
      {progress?.next === 'deliveries' && <PageLink to={`/ppc/deliveries?part=${encodeURIComponent(part.id)}`} part={part} ctx={ctx} icon={Truck} next>Deliveries</PageLink>}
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
          return <li key={batch.id}><Wrench size={15} aria-hidden="true" className={tw('q-count-rework')} /><span><b>{pcs(batch.qty)}</b> reworked by {ctx.vendorName(batch.vendorCode)} · back {shortDate(batch.statusAt)}{back ? ` as round ${back.round}` : ''}{back?.verdict ? ` · ${back.verdict.counts.ok} OK` : ''}</span></li>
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
