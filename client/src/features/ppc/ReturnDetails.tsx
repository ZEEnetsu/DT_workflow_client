import type { MouseEvent, ReactNode } from 'react'
import { Link } from 'react-router'
import { I, type IconType } from '../../shared/ui/icons'
import { dayLabel, daysBetween, validDay } from '../../domain/days'
import { orderQuantity, requiredPieces } from '../../domain/model'
import { orderLabel } from '../../domain/orders'
import { isBackward, pcs, pieces, REORDER_STEPS, reorderProgress, RETURN_STEPS, VERDICT_KEYS, VERDICT_LABEL, type ClosedItem, type ConfirmItem, type ReorderItem, type ReturnItem, type ReworkItem } from '../../domain/quality'
import { reworkDue, reworkStage } from '../../domain/receiving'
import type { InspectionLot, Part, ReturnStatus, ReworkBatch, Verdict } from '../../domain/types'
import { shortDate, shortDateTime } from '../../shared/components/ui'
import { tw } from '../../shared/styles/classes'
import { Button } from '../../shared/ui/Button'
import { Facts, Figures, Section } from '../../shared/ui/Details'
import { PanelHead, SidePanel } from '../../shared/ui/SidePanel'
import { Mark, Note, Status, Tag, type Signal } from '../../shared/ui/Status'
import { statusSignal } from '../../shared/ui/signals'
import { FindingView } from '../quality/InspectionDrawer'
import { DueChip } from './stage-ui'

export type Photo = { name: string; url: string }

/** What the details need from the page: names, the request in flight, the photo viewer and order-aware links. */
export interface CardContext {
  vendorName: (code?: string) => string
  machineName: (code: string) => string
  /** The return whose request is in flight. */
  busyKey: string | null
  onPhoto: (photo: Photo) => void
  /** Switches to the part's order before a PPC page opens; false when the user kept unsaved sheet edits. */
  onOpen: (machineCode: string) => boolean
  /** Today in India (YYYY-MM-DD): rework and orders past their due day are Delayed. */
  today: string
}

/** In-house batches are in machining, not at a vendor. */
export const stepLabel = (status: ReturnStatus, batch: ReworkBatch) => batch.inHouse && status === 'At vendor' ? 'In machining' : status
/** Where a rework batch stands, as the row and the details show it. */
export function reworkState(batch: ReworkBatch, today: string): { label: string; signal: Signal } {
  const stage = reworkStage(batch, today)
  if (stage === 'Delayed') return { label: 'Delayed', signal: 'problem' }
  return batch.status === 'Received' ? { label: 'Received', signal: 'done' } : { label: stepLabel(batch.status, batch), signal: 'active' }
}
/** Where a re-order stands: its order's step, or whether it can start. */
export function reorderState(item: ReorderItem, today: string): { label: string; signal: Signal } {
  if (!item.flow) return item.startable ? { label: 'Ready to start', signal: 'todo' } : { label: 'Waiting', signal: 'idle' }
  const progress = reorderProgress(item.flow, today)
  return { label: progress.label, signal: statusSignal(progress.label, progress.tone) }
}

/** The name the details carry, so a reader knows which return they are about. */
export function returnLabel(item: ReturnItem, today: string) {
  const { partNo } = item.part
  if (item.kind === 'confirm') return `${partNo} round ${item.lot.round}`
  if (item.kind === 'rework') return `${partNo} rework ${reworkStage(item.batch, today)}`
  if (item.kind === 'reorder') return `${partNo} re-order`
  return `${partNo} round ${item.lot.round} closed`
}

/** Quality's verdict: the three counts, who inspected and when. */
export function InspectorStamp({ verdict }: { verdict: Pick<Verdict, 'counts' | 'at' | 'by'> }) {
  return <div className="grid gap-2">
    <Figures label="Pieces by verdict" items={VERDICT_KEYS.map((key) => [VERDICT_LABEL[key], verdict.counts[key]] as const)} />
    <p className="m-0 text-small text-muted">Inspected by <b className="font-semibold text-ink">{verdict.by}</b> · <time dateTime={verdict.at}>{shortDateTime(verdict.at)}</time></p>
  </div>
}

/** The lot's findings: defects, remark and photos for each returned outcome. */
function Findings({ lot, ctx, only }: { lot: InspectionLot; ctx: CardContext; only?: 'rework' | 'reject' }) {
  const findings = lot.verdict?.findings
  return <>{(['rework', 'reject'] as const).filter((key) => (!only || key === only) && findings?.[key]).map((key) => <FindingView key={key} kind={key} finding={findings![key]!} onPhoto={ctx.onPhoto} />)}</>
}

/** A link to another PPC page that first switches to the part's order; `next` marks the page that moves the part on. */
function PageLink({ to, part, ctx, icon: Icon, next = false, main = false, children }: { to: string; part: Part; ctx: CardContext; icon: IconType; next?: boolean; main?: boolean; children: ReactNode }) {
  const open = (event: MouseEvent) => { if (!ctx.onOpen(part.machineCode)) event.preventDefault() }
  return <Link className={`${tw(main ? 'button button-primary' : 'button button-secondary')} ui-btn`} data-next={next} to={to} onClick={open}><Icon size={16} aria-hidden="true" /><span>{children}</span></Link>
}

/** The day the pieces are expected back (struck once revised), the revised day, how it stands today, and the day they came. */
function ReturnDates({ batch, today }: { batch: ReworkBatch; today: string }) {
  const expected = validDay(batch.expectedDate), revised = validDay(batch.revisedDate), due = reworkDue(batch), received = validDay(batch.receivedDate)
  const chip = due && batch.status !== 'Received' ? <DueChip days={daysBetween(today, due)} /> : null
  return <dl className="pn-dl" aria-label="Return dates">
    <div>
      <dt>Expected back</dt>
      <dd className="flex flex-wrap items-center gap-x-2">{expected
        ? revised ? <s className="text-muted" title="Agreed with the vendor">{dayLabel(expected)}</s> : <><span className="tabular-nums">{dayLabel(expected)}</span>{chip}</>
        : <span className="text-muted">Not set</span>}</dd>
    </div>
    {revised && <div><dt>Revised</dt><dd className="flex flex-wrap items-center gap-x-2"><span className="tabular-nums">{dayLabel(revised)}</span>{chip}</dd></div>}
    {batch.status === 'Received' && <div><dt>Received</dt><dd><span className="tabular-nums">{received ? dayLabel(received) : shortDate(batch.statusAt)}</span></dd></div>}
  </dl>
}

/** The head of every return: the part, its order and assembly. */
function Shell({ item, ctx, onClose, facts, foot, children }: { item: ReturnItem; ctx: CardContext; onClose: () => void; facts: ReactNode; foot?: ReactNode; children: ReactNode }) {
  const { part } = item
  return <SidePanel label={`Return ${part.partNo}`} onClose={onClose}>
    <article className="pn" aria-label={returnLabel(item, ctx.today)}>
      <PanelHead title={part.partName} line={`${part.partNo} · ${orderLabel(part.machineCode)} · ${part.assemblyName}`} closeLabel="Close return details" onClose={onClose} />
      <div className="pn-body">
        <section className="pn-sec" aria-label="Return">{facts}</section>
        {children}
      </div>
      {foot && <footer className="pn-foot">{foot}</footer>}
    </article>
  </SidePanel>
}

const vendorFacts = (ctx: CardContext, code: string | undefined, poNumber: string | undefined, count: number) => <Facts items={[
  ['Vendor', code ? ctx.vendorName(code) : 'Not chosen yet'],
  ['PO', poNumber],
  ['Pieces', pieces(count)],
]} />

/** A verdict that sent pieces back: PPC reads it and confirms; the verdict itself is Quality's. */
function ConfirmDetails({ item, ctx, onClose, onConfirm }: { item: ConfirmItem; ctx: CardContext; onClose: () => void; onConfirm: () => void }) {
  const { lot } = item
  return <Shell item={item} ctx={ctx} onClose={onClose}
    facts={<>
      <div className="pn-facts"><Status signal="todo">To confirm</Status><Tag>Round {lot.round} · {lot.source}</Tag></div>
      {vendorFacts(ctx, lot.vendorCode, lot.poNumber, lot.qty)}
      <Facts items={[['Received', shortDate(lot.deliveredAt)]]} />
    </>}
    foot={<Button kind="main" icon={I.check} disabled={!!ctx.busyKey} onClick={onConfirm}>Confirm verdict</Button>}>
    <Section title="Quality's verdict"><InspectorStamp verdict={lot.verdict!} /></Section>
    <Section title="Findings"><Findings lot={lot} ctx={ctx} /></Section>
  </Shell>
}

/**
 * Reworked pieces at their vendor: two steps (At vendor, Received) PPC moves along, Delayed once past the day they are
 * due back; moving back asks for a reason. PPC sets or revises the return day here.
 */
function ReworkDetails({ item, ctx, onClose, onMove, onDates }: { item: ReworkItem; ctx: CardContext; onClose: () => void; onMove: (status: ReturnStatus) => void; onDates: () => void }) {
  const { batch, lot, returnLot } = item
  const state = reworkState(batch, ctx.today)
  const step = RETURN_STEPS.indexOf(batch.status)
  const busy = ctx.busyKey === item.key
  const dated = !!validDay(batch.expectedDate)
  return <Shell item={item} ctx={ctx} onClose={onClose}
    facts={<>
      <div className="pn-facts"><Status signal={state.signal}>{state.label}</Status><Tag>{batch.remake ? 'Remake' : 'Rework'}{lot ? ` · from round ${lot.round}` : ''}</Tag></div>
      {batch.inHouse
        ? <Facts items={[['Where', batch.remake ? 'In-house · machine again from new material' : 'In-house · rework on the shop floor'], ['Pieces', pieces(batch.qty)]]} />
        : vendorFacts(ctx, batch.vendorCode, batch.poNumber, batch.qty)}
      <Facts items={[['Since', shortDate(batch.statusAt)], ['Confirmed by', batch.confirmedBy]]} />
    </>}
    foot={batch.status !== 'Received' && (dated
      ? <Button icon={I.cal} disabled={!!ctx.busyKey} onClick={onDates}>Revise date</Button>
      : <Button kind="main" icon={I.cal} disabled={!!ctx.busyKey} onClick={onDates}>Set expected return date</Button>)}>
    <Section title="Status">
      <ol className="pn-way" aria-label="Rework status">{RETURN_STEPS.map((status, index) => {
        const current = status === batch.status
        const back = isBackward(batch.status, status)
        const signal: Signal = current ? state.signal : index < step ? 'done' : 'idle'
        return <li key={status} data-s={signal}>
          <Mark signal={signal} />
          <span>{current ? <b aria-current="step">{state.label}</b> : <b>{stepLabel(status, batch)}</b>}</span>
          {!current && <Button kind="quiet" icon={back ? I.back : undefined} disabled={!!ctx.busyKey} busy={busy} busyLabel="Saving…" aria-label={`${back ? 'Move back to' : 'Mark'} ${status}`}
            title={back ? `Move back to ${status} · needs a reason` : `Mark ${pcs(batch.qty)} ${status}`} onClick={() => onMove(status)}>{back ? 'Move back' : `Mark ${status}`}</Button>}
        </li>
      })}</ol>
      {batch.status === 'Received' && returnLot && <Note signal="active">Back with Quality as <b>round {returnLot.round}</b> · awaiting inspection</Note>}
    </Section>
    <Section title="Return dates"><ReturnDates batch={batch} today={ctx.today} /></Section>
    {lot?.verdict?.findings.rework && <Section title="Findings"><Findings lot={lot} ctx={ctx} only="rework" /></Section>}
  </Shell>
}

/** A replacement order for rejected pieces (or pieces short of the quantity), and the backlog waiting for one. */
function ReorderDetails({ item, ctx, onClose, onStart }: { item: ReorderItem; ctx: CardContext; onClose: () => void; onStart: () => void }) {
  const { part, flow, backlog, startable, qty, lots } = item
  const progress = flow && reorderProgress(flow, ctx.today)
  const state = reorderState(item, ctx.today)
  const short = startable - backlog
  const showsMore = !!progress && progress.label !== REORDER_STEPS[progress.step]
  return <Shell item={item} ctx={ctx} onClose={onClose}
    facts={<>
      <div className="pn-facts"><Status signal={state.signal}>{showsMore ? `${progress!.label} · ${pcs(orderQuantity(part))}` : state.label}</Status><Tag>Re-order</Tag></div>
      {vendorFacts(ctx, flow?.winningVendorCode, flow?.poNumber, qty)}
    </>}
    foot={<>
      <PageLink to="/ppc/quotations" part={part} ctx={ctx} icon={I.quote} next={progress?.next === 'quotation'} main={!startable && progress?.next === 'quotation'}>Get quotation</PageLink>
      <PageLink to="/ppc/orders" part={part} ctx={ctx} icon={I.cart} next={progress?.next === 'order'} main={!startable && progress?.next === 'order'}>Purchase orders</PageLink>
      {progress?.next === 'receiving' && <PageLink to={`/ppc/receiving?part=${encodeURIComponent(part.id)}`} part={part} ctx={ctx} icon={I.truck} next main={!startable}>Vendor - Receiving</PageLink>}
      {startable > 0 && <Button kind="main" icon={I.back} disabled={!!ctx.busyKey} busy={ctx.busyKey === item.key} busyLabel="Starting…" onClick={onStart}>Start re-order ({startable})</Button>}
    </>}>
    {flow && progress && <Section title="Progress">
      <ol className="pn-way" aria-label="Re-order progress">{REORDER_STEPS.map((label, index) => {
        const signal: Signal = index < progress.step ? 'done' : index === progress.step ? (progress.tone === 'red' ? 'problem' : index === REORDER_STEPS.length - 1 ? 'done' : 'active') : 'idle'
        return <li key={label} data-s={signal} aria-current={index === progress.step ? 'step' : undefined}><Mark signal={signal} /><span><b>{label}</b></span></li>
      })}</ol>
    </Section>}
    {(backlog > 0 || short > 0) && <section className="pn-sec" aria-label="Waiting">
      {backlog > 0 && <Note signal="todo"><b>{pieces(backlog)}</b> {startable ? 'waiting to be re-ordered' : `waiting until ${flow?.poNumber ?? 'the current order'} is received`}</Note>}
      {short > 0 && <Note signal="todo"><b>{pieces(short)}</b> short of the {requiredPieces(part)} required</Note>}
    </section>}
    {lots.map((lot) => lot.verdict?.findings.reject && <Section key={lot.id} title={`Round ${lot.round} · ${pieces(lot.verdict.counts.reject)} rejected${lot.poNumber ? ` on ${lot.poNumber}` : ''}`}>
      <Findings lot={lot} ctx={ctx} only="reject" />
    </Section>)}
  </Shell>
}

/** PO of the order that replaced this lot's rejected pieces, current or archived. */
export const replacedOn = (part: Part, lotId: string) =>
  [part.ppc.vendor, ...(part.ppc.vendorHistory ?? []).map((order) => order.flow)].find((flow) => flow?.reorder?.lotIds.includes(lotId))?.poNumber

/** What happened to each returned piece of a closed return, one line each. */
export function followUp(item: ClosedItem, vendorName: (code?: string) => string) {
  const { part, lot, reworks } = item
  const lots = part.quality?.lots ?? []
  const po = replacedOn(part, lot.id)
  const lines = reworks.map((batch) => {
    const back = lots.find((entry) => entry.id === batch.returnLotId)
    return { key: batch.id, signal: 'rework' as const, text: `${pcs(batch.qty)} ${batch.inHouse ? (batch.remake ? 'machined again in-house' : 'reworked in-house') : `reworked by ${vendorName(batch.vendorCode)}`} · back ${shortDate(batch.statusAt)}${back ? ` as round ${back.round}` : ''}${back?.verdict ? ` · ${back.verdict.counts.ok} OK` : ''}` }
  })
  const rejected = lot.verdict?.counts.reject ?? 0
  return rejected > 0 ? [...lines, { key: 'reorder', signal: 'problem' as const, text: `${pcs(rejected)} re-ordered${po ? ` on ${po}` : ''}` }] : lines
}

/** A confirmed return whose rework and re-order are both done. */
function ClosedDetails({ item, ctx, onClose }: { item: ClosedItem; ctx: CardContext; onClose: () => void }) {
  const { lot } = item
  return <Shell item={item} ctx={ctx} onClose={onClose}
    facts={<>
      <div className="pn-facts"><Status signal="done">Closed</Status><Tag>Round {lot.round} · {lot.source}</Tag></div>
      {vendorFacts(ctx, lot.vendorCode, lot.poNumber, lot.qty)}
      <p className="m-0 text-body text-soft">Confirmed by <b className="font-semibold text-ink">{lot.finalizedBy ?? 'PPC'}</b> · {shortDate(lot.finalizedAt)}</p>
    </>}>
    <Section title="Quality's verdict"><InspectorStamp verdict={lot.verdict!} /></Section>
    <Section title="Follow-up">
      <ul className="pn-rows" aria-label="Follow-up">{followUp(item, ctx.vendorName).map((line) => <li key={line.key}><Mark signal={line.signal} /><div>{line.text}</div></li>)}</ul>
    </Section>
    <Section title="Findings"><Findings lot={lot} ctx={ctx} /></Section>
  </Shell>
}

/** Everything about one return, beside the list or over it. */
export function ReturnDetails({ item, ctx, onClose, onConfirm, onMove, onDates, onStart }: {
  item: ReturnItem; ctx: CardContext; onClose: () => void
  onConfirm: () => void; onMove: (status: ReturnStatus) => void; onDates: () => void; onStart: () => void
}) {
  if (item.kind === 'confirm') return <ConfirmDetails item={item} ctx={ctx} onClose={onClose} onConfirm={onConfirm} />
  if (item.kind === 'rework') return <ReworkDetails item={item} ctx={ctx} onClose={onClose} onMove={onMove} onDates={onDates} />
  if (item.kind === 'reorder') return <ReorderDetails item={item} ctx={ctx} onClose={onClose} onStart={onStart} />
  return <ClosedDetails item={item} ctx={ctx} onClose={onClose} />
}
