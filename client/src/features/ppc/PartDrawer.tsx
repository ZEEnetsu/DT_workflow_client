import { useEffect, useState, type ReactNode } from "react";
import { Link } from "react-router";
import { ArrowUpRight, BadgeCheck, Check, Factory, Route as RouteIcon, Stamp, TriangleAlert, Truck, X, Zap } from "lucide-react";
import { dayLabel, istToday, validDay } from "../../domain/days";
import { emailPartIds } from "../../domain/mail";
import { isDirect, partPriority, requiredPieces, winningQuote } from "../../domain/model";
import { orderLabel } from "../../domain/orders";
import { partTimeline, type TimelineStep } from "../../domain/part-timeline";
import { ppcStatus } from "../../domain/ppc-stages";
import { isQuickType, operationTotals } from "../../domain/operations";
import { pcs, RETURN_TABS, returnBoard, sumSegments } from "../../domain/quality";
import { deliveryDelay, effectiveDue } from "../../domain/receiving";
import type { ArchivedOrder, Part, PieceLedger, VendorFlow } from "../../domain/types";
import { Drawer } from "../../shared/components/Drawer";
import { EmailHistory } from "../../shared/components/EmailRecordCard";
import { DrawingVersions, RevBadge, RevisionPendingTag } from "../../shared/components/Revision";
import { PartHistory, partHistoryEntries } from "../../shared/components/HistoryChange";
import { AttachmentButton, DirectOrderBadge, money, PriorityBadge, shortDate, shortDateTime, StatusBadge } from "../../shared/components/ui";
import { tw } from "../../shared/styles/classes";
import { useDemo } from "../../state/store";
import { OkRing, PieceStack } from "../quality/PieceBar";
import { useCancelRequest } from "./CancelRequest";
import { dueDisplay } from "./columns";
import { ReorderBadge } from "./ReorderBadge";
import { DelayBadge } from "./stage-ui";
import { getMachinePlan, type MachinePlanView } from "./machine-plan-api";
import { WorkCountdown } from "./WorkCountdown";
import { formatWorkMinutes } from "./work-time";

type RecordTab = "earlier" | "drawings" | "emails" | "history";
const TAB_LABEL: Record<RecordTab, string> = { earlier: "Earlier orders", drawings: "Earlier drawings", emails: "Emails", history: "History" };

/**
 * A part's PPC details in a side drawer: where it is on its route as a timeline, its vendor order (or in-house
 * material) and Quality side by side, then earlier orders and drawings, emails and change history.
 */
export function PartDrawer({ part, onClose }: { part: Part; onClose: () => void }) {
  const { state } = useDemo();
  const vendorName = (code: string) => state.vendors.find((vendor) => vendor.code === code)?.name ?? code;
  const status = ppcStatus(part);
  const steps = partTimeline(part, vendorName);
  const earlier = part.ppc.vendorHistory ?? [];
  const revisions = state.revisions?.[part.id];
  const drawings = revisions?.past ?? [];
  const emails = state.emails.filter((email) => emailPartIds(email).includes(part.id));
  const tabs: RecordTab[] = [...(earlier.length ? ["earlier" as const] : []), ...(drawings.length ? ["drawings" as const] : []), ...(emails.length ? ["emails" as const] : []), "history"];
  const counts: Record<RecordTab, number> = { earlier: earlier.length, drawings: drawings.length, emails: emails.length, history: partHistoryEntries(state, part).length };
  const [tab, setTab] = useState<RecordTab>(earlier.length ? "earlier" : "history");
  const flow = part.ppc.route === "Vendor" ? part.ppc.vendor : undefined;

  return <Drawer label={`PPC row ${part.partNo}`} onClose={onClose}>
    <div data-row-editor className="flex min-h-0 flex-1 flex-col">
      <header className={tw("q-dhead")}>
        <div className={tw("q-dhead-title")}>
          <small>{orderLabel(part.machineCode)} · {part.assemblyName}</small>
          <h2 title={part.partNo}>{part.partNo}</h2>
          <p>{part.partName}</p>
        </div>
        <StatusBadge tone={status.tone}>{status.label}</StatusBadge>
        <button type="button" className={tw("close-danger")} aria-label="Close part details" title="Close (Esc)" onClick={onClose}><X size={20} /></button>
      </header>

      <div className={tw("q-dbody")}>
        <div className={tw("pd-facts")}>
          <span>Batch qty <b>{requiredPieces(part)}</b>{(part.units ?? 1) > 1 && <> · {part.quantity} × {part.units} machines</>}</span>
          {part.material && <span>{part.material}</span>}
          <PriorityBadge priority={partPriority(part)} />
          <AttachmentButton attachment={part.drawing} label="View PDF" />
          {part.rerouteRev && part.ppc.route === "Unassigned" ? <StatusBadge tone="amber">Rev {part.rerouteRev} · route again</StatusBadge> : <RevBadge rev={part.drawing?.rev} />}
          <RevisionPendingTag pending={revisions?.pending} />
        </div>

        {steps.length > 0 && <Timeline steps={steps} />}

        <div className={tw("pd-cards")}>
          {flow ? <OrderCard part={part} flow={flow} vendorName={vendorName} />
            : part.ppc.route === "In-house" ? <InHouseCard part={part} />
            : <section className={tw("pd-card")} aria-label="Route">
              <div className={tw("pd-card-head")}><span className={tw("flow-icon purple")}><RouteIcon size={18} /></span><h3>No route yet</h3></div>
              <p className={tw("pd-empty")}><strong>Choose Vendor or In-house in the Route column, then save.</strong></p>
            </section>}
          <QualityCard part={part} ledger={part.quality?.ledger} />
        </div>

        <section className={tw("pd-records")} aria-label="Part records">
          {/* With history alone there is nothing to switch between: a heading names it. */}
          {tabs.length > 1
            ? <div className={tw("q-tabs")} role="tablist" aria-label="Part records">
              {tabs.map((key) => <button key={key} type="button" role="tab" aria-selected={tab === key} className={tw("qr-tab")} onClick={() => setTab(key)}>
                {TAB_LABEL[key]}<span className={tw("qr-tab-count qr-tone-none")}>{counts[key]}</span>
              </button>)}
            </div>
            : <h3 className={tw("q-dsection-title")}>Change history <span className={tw("count-chip")}>{counts.history}</span></h3>}
          <div role={tabs.length > 1 ? "tabpanel" : undefined} aria-label={TAB_LABEL[tab]}>
            {tab === "earlier" && <EarlierOrders part={part} vendorName={vendorName} />}
            {tab === "drawings" && <DrawingVersions versions={drawings} bare />}
            {tab === "emails" && <EmailHistory emails={emails} vendorName={vendorName} />}
            {tab === "history" && <PartHistory state={state} part={part} bare />}
          </div>
        </section>
      </div>
    </div>
  </Drawer>;
}

/** The route's steps in a row: done ones with their day, the current one in accent, a passed due day in red. */
function Timeline({ steps }: { steps: TimelineStep[] }) {
  return <ol className={tw("pd-timeline")} aria-label="Progress">
    {steps.map((step, index) => <li key={step.key} data-state={step.state} title={[step.label, step.day && dayLabel(step.day), step.note].filter(Boolean).join(" · ")}>
      <span className={tw("pd-step-dot")}>{step.direct ? <Zap size={13} aria-hidden="true" /> : step.state === "done" ? <Check size={13} strokeWidth={3} aria-hidden="true" /> : step.state === "late" ? <TriangleAlert size={13} aria-hidden="true" /> : index + 1}</span>
      <span className={tw("pd-step-label")}>{step.label}</span>
      {step.day && <span className={tw("pd-step-day")}>{dayLabel(step.day)}</span>}
      {step.note && <small className={tw("pd-step-note")}>{step.note}</small>}
    </li>)}
  </ol>;
}

/** The vendor order: how it is sourced, who, PO, price and dates, and the one page that takes it further. */
function OrderCard({ part, flow, vendorName }: { part: Part; flow: VendorFlow; vendorName: (code: string) => string }) {
  const direct = isDirect(flow);
  const winner = flow.winningVendorCode;
  const quote = winningQuote(flow);
  const cancelRequest = useCancelRequest(part, vendorName(winner ?? ""));
  const received = flow.deliveryStatus === "Received";
  const next = flow.orderSentAt ? { to: `/ppc/receiving?part=${encodeURIComponent(part.id)}`, label: "Vendor - Receiving" }
    : winner || direct ? { to: "/ppc/orders", label: "Purchase orders" }
    : { to: "/ppc/quotations", label: "Get quotation" };
  const sentOn = flow.orderSentAt ? dayLabel(validDay(flow.orderDate) ?? istToday(new Date(flow.orderSentAt))) : undefined;

  return <section className={tw("pd-card")} aria-label="Vendor order">
    <div className={tw("pd-card-head")}>
      <span className={tw("flow-icon purple")}><Truck size={18} /></span>
      <h3>Vendor order</h3>
      <ReorderBadge part={part} />
      {direct ? <DirectOrderBadge /> : <StatusBadge tone="blue">RFQ · {flow.selectedVendorCodes.length} {flow.selectedVendorCodes.length === 1 ? "vendor" : "vendors"}</StatusBadge>}
    </div>
    <dl className={tw("pd-dl")}>
      <div className="col-span-full"><dt>Vendor</dt><dd>{winner ? <>{vendorName(winner)}<small>{winner}</small></> : <span className={tw("muted-cell")}>{direct ? "Choose on Purchase orders" : "Not chosen yet"}</span>}</dd></div>
      <div><dt>Purchase order</dt><dd>{flow.orderSentAt ? <>{flow.poNumber ?? "Sent"}<small>{sentOn}</small></> : <span className={tw("muted-cell")}>Not sent</span>}</dd></div>
      <div><dt>Unit price</dt><dd>{quote?.price ? money(quote.price) : <span className={tw("muted-cell")}>No price yet</span>}</dd></div>
      <div><dt>Delivery due</dt><dd>{effectiveDue(flow) ? dueDisplay(flow, { chip: false }) : <span className={tw("muted-cell")}>—</span>}</dd></div>
      <div><dt>Received on</dt><dd>{received && flow.receivedDate ? dayLabel(flow.receivedDate) : <span className={tw("muted-cell")}>—</span>}</dd></div>
      <div className="col-span-full"><dt>Delay</dt><dd><DelayBadge days={deliveryDelay(flow)} /></dd></div>
    </dl>
    {!direct && !winner && flow.selectedVendorCodes.length > 0 && <ul className={tw("pd-quotes")} aria-label="Quotations">
      {flow.selectedVendorCodes.map((code) => {
        const price = flow.quotes.find((item) => item.vendorCode === code)?.price;
        const sentAt = flow.rfqSentTo?.[code];
        return <li key={code}>
          <strong>{vendorName(code)}</strong>
          <span className="tabular-nums">{price ? money(price) : "No quote"}</span>
          <StatusBadge tone={sentAt ? "blue" : "amber"}>{sentAt ? `RFQ ${dayLabel(istToday(new Date(sentAt)))}` : "RFQ not sent"}</StatusBadge>
        </li>;
      })}
    </ul>}
    {cancelRequest.note}
    <div className={tw("pd-actions")}>
      <Link className={tw(`button ${received ? "button-secondary" : "button-primary"}`)} to={next.to}>{next.label} <ArrowUpRight size={15} /></Link>
      {cancelRequest.button}
    </div>
    {cancelRequest.dialog}
  </section>;
}

/** An in-house part: its raw material receipt and any historical machinist assignment. */
function InHouseCard({ part }: { part: Part }) {
  const { state } = useDemo();
  const [livePlan, setLivePlan] = useState<MachinePlanView | null>(null);
  useEffect(() => {
    let mounted = true;
    const load = () => { void getMachinePlan().then((view) => { if (mounted) setLivePlan(view); }).catch(() => {}); };
    load();
    const interval = window.setInterval(load, 20000);
    return () => { mounted = false; window.clearInterval(interval); };
  }, [part.id]);
  const material = part.ppc.material;
  const assigned = material?.assignedMachinist;
  const removed = assigned && state.machinists && !state.machinists.some((person) => person.name === assigned && !person.removedAt);
  const status = material?.status ?? "Needed";
  const plan = operationTotals(part);
  // Who does each operation, from the batch's machinist plan.
  const work = (stepId?: string) => stepId ? state.machineJobs?.[`${part.id}/${stepId}`] : undefined;
  const firstMachineId = part.ppc.operations?.map((step) => work(step.id)?.machineId).find(Boolean);
  return <section className={tw("pd-card")} aria-label="In-house">
    <div className={tw("pd-card-head")}>
      <span className={tw("flow-icon green")}><Factory size={18} /></span>
      <h3>In-house</h3>
      <StatusBadge tone={status === "Received" ? "green" : "amber"}>Material {status.toLowerCase()}</StatusBadge>
    </div>
    <dl className={tw("pd-dl")}>
      <div className="col-span-full"><dt>Operation plan</dt><dd>{plan.status === 'Unplanned' ? 'Not planned' : <><ol className="grid gap-1">{part.ppc.operations?.map((step, index) => { const job = work(step.id); const current = livePlan?.jobs.find((item) => item.partId === part.id && item.stepId === step.id); const machine = state.shopMachines?.find((item) => item.id === (current?.machineId ?? job?.machineId)); const person = state.machinists?.find((item) => item.id === (current ? current.machinistId : machine?.machinistId)); return <li key={step.id ?? index} className="flex flex-wrap items-baseline gap-x-1.5"><b className="tabular-nums text-ink">Op {index + 1}</b><span>{step.type}</span><span className={tw("muted-cell")}>· {machine?.code ?? 'Machine unassigned'} · {step.type && isQuickType(step.type) ? 'shared' : person?.name ?? 'no machinist on the machine'}{current || job ? ` · ${current?.status ?? job?.status}` : ''}</span>{current && <WorkCountdown job={current} asOf={livePlan?.asOf} className="font-semibold text-positive-ink" />}</li> })}</ol><small>{formatWorkMinutes(plan.knownHours * 60)} known batch time{plan.missing ? ` · ${plan.missing} estimate${plan.missing === 1 ? '' : 's'} pending` : ''}</small></>}</dd></div>
      <div className="col-span-full"><dt>Supplier</dt><dd>{material?.supplier || <span className={tw("muted-cell")}>—</span>}</dd></div>
      <div><dt>Ordered</dt><dd>{material?.orderDate ? dayLabel(material.orderDate) : <span className={tw("muted-cell")}>—</span>}</dd></div>
      <div><dt>Material due</dt><dd>{material?.expectedDate ? dayLabel(material.expectedDate) : <span className={tw("muted-cell")}>—</span>}</dd></div>
      {assigned && <div className="col-span-full"><dt>Machinist</dt><dd>{assigned}{removed && <span className={tw("muted-cell")}> · removed</span>}</dd></div>}
    </dl>
    <div className={tw("pd-actions")}>
      <Link className={tw("button button-secondary")} to={`/ppc/operations?part=${encodeURIComponent(part.id)}`}>Plan operations <ArrowUpRight size={15} /></Link>
      {plan.status !== 'Unplanned' && <Link className={tw("button button-secondary")} to={firstMachineId ? `/ppc/machines/${firstMachineId}` : '/ppc/machines'}>Machine planning <ArrowUpRight size={15} /></Link>}
      <Link className={tw("button button-primary")} to={`/ppc/machining?part=${encodeURIComponent(part.id)}`}>inhouse - receiving <ArrowUpRight size={15} /></Link>
    </div>
  </section>;
}

/** Where the part's pieces stand with Quality, who inspected last, and the way to Quality returns. */
function QualityCard({ part, ledger }: { part: Part; ledger?: PieceLedger }) {
  const { state } = useDemo();
  const head = (badge?: ReactNode) => <div className={tw("pd-card-head")}>
    <span className={tw("flow-icon green")}><BadgeCheck size={18} /></span>
    <h3>Quality</h3>
    {badge}
  </div>;
  // The server sends a ledger only once pieces reached Quality: a withdrawn delivery is no inspection.
  if (!ledger) return <section className={tw("pd-card")} aria-label="Quality">
    {head()}
    <p className={tw("pd-empty")}><strong>Not with Quality yet</strong>{part.ppc.route === "Vendor" && <span>Pieces reach Quality once they are received.</span>}</p>
  </section>;

  const latest = (part.quality?.lots ?? []).filter((lot) => !lot.voidedAt && !lot.supersededAt && lot.verdict).sort((a, b) => b.round - a.round)[0];
  const ok = Math.max(0, Math.min(ledger.ok, ledger.required));
  // Every open item, PPC's own step first.
  const open = [
    { count: ledger.reworkToConfirm + ledger.rejectToConfirm, text: "returned by Quality to confirm" },
    { count: ledger.atVendor, text: "at the vendor for rework" },
    { count: ledger.reordered + Math.max(0, ledger.shortfall), text: "to re-order" },
    { count: ledger.awaiting, text: "waiting for inspection" },
  ].filter((item) => item.count > 0);
  // The link opens the first Quality returns tab that lists the part; pieces awaiting a first inspection are on none.
  const active = state.machines.some((machine) => machine.code === part.machineCode && machine.status === "Active");
  const board = returnBoard([part]);
  const tab = active ? RETURN_TABS.find((key) => board[key].length > 0) : undefined;

  return <section className={tw("pd-card")} aria-label="Quality">
    {head(<StatusBadge tone={ledger.ok >= ledger.required ? "green" : "neutral"}>OK {ok}/{ledger.required}</StatusBadge>)}
    <div className={tw("pd-quality-top")}>
      <OkRing ok={ledger.ok} total={ledger.required} />
      <div className="min-w-0 flex-1"><PieceStack totals={sumSegments([{ ledger }])} size="lg" /></div>
    </div>
    {latest?.verdict && <p className={tw("pd-verdict")}><Stamp size={15} aria-hidden="true" /><span>Inspected by <b>{latest.verdict.by}</b> · <time dateTime={latest.verdict.at}>{shortDateTime(latest.verdict.at)}</time></span></p>}
    <p className={tw("pd-open")}>{open.length ? open.map((item) => `${pcs(item.count)} ${item.text}`).join(" · ") : "No returns open"}</p>
    {tab && <div className={tw("pd-actions")}>
      <Link className={tw("button button-secondary")} to={`/ppc/quality-returns?tab=${tab}&q=${encodeURIComponent(part.partNo)}`}>Quality returns <ArrowUpRight size={15} /></Link>
    </div>}
  </section>;
}

/** What the Director cancelled, as one line under the vendor: the PO, the chosen vendor before its PO, or one RFQ. */
const cancelledWhat = (order: ArchivedOrder) =>
  order.cancellation?.kind === "PO" ? `${order.flow.poNumber ?? "Purchase order"} cancelled`
    : order.cancellation?.kind === "Winner" ? "Choice cancelled before the PO"
    : "RFQ withdrawn";

/** Orders a re-order replaced or the Director cancelled, kept for history: vendor and PO, pieces, when and why. */
function EarlierOrders({ part, vendorName }: { part: Part; vendorName: (code: string) => string }) {
  const history = [...(part.ppc.vendorHistory ?? [])].reverse();
  return <ol className={tw("qr-history")}>
    {history.map((order, index) => <li key={`${order.flow.poNumber ?? order.archivedAt}-${index}`} className={tw("qr-history-row")}>
      <div>
        <strong>{order.cancellation ? vendorName(order.cancellation.vendorCode) : order.flow.winningVendorCode ? vendorName(order.flow.winningVendorCode) : "No vendor"}</strong>
        <small>{order.cancellation ? cancelledWhat(order) : order.flow.poNumber ?? "No PO number"}</small>
      </div>
      <div>
        <strong>{pcs(order.flow.orderQty ?? requiredPieces(part))}</strong>
        <small>{order.flow.reorder ? "Re-order" : "First order"}</small>
      </div>
      <div>
        <strong>{shortDate(order.archivedAt)}</strong>
        <small>by {order.archivedBy}</small>
      </div>
      <StatusBadge tone={order.closedByRev !== undefined ? "blue" : order.reason === "Shortfall" ? "amber" : "red"}>{order.closedByRev !== undefined ? `Drawing Rev ${order.closedByRev}` : order.reason}</StatusBadge>
      {order.cancellation && <p className="col-span-full m-0 text-[11.5px] text-muted">Reason: <span className="text-ink-soft">{order.cancellation.reason || "No reason given"}</span></p>}
    </li>)}
  </ol>;
}
