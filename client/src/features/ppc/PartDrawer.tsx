import { useEffect, useRef, useState, type ReactNode } from "react";
import { Link, useNavigate } from "react-router";
import { I, type IconType } from '../../shared/ui/icons'
import { dayLabel, istToday } from "../../domain/days";
import { emailPartIds } from "../../domain/mail";
import { flowQty, isDirect, nextPoQty, orderProgress, orderQuantity, partPriority, portionsOf, requiredPieces, sentFlowsOf, winningQuote } from "../../domain/model";
import { isQuickType, operationTotals } from "../../domain/operations";
import { orderLabel } from "../../domain/orders";
import { partTimeline, type TimelineState } from "../../domain/part-timeline";
import { ppcStatus } from "../../domain/ppc-stages";
import { pcs, RETURN_TABS, returnBoard, sumSegments } from "../../domain/quality";
import { agreedDue, deliveryStage, effectiveDue, pendingPieces } from "../../domain/receiving";
import type { ArchivedOrder, Part, PieceLedger, VendorFlow } from "../../domain/types";
import { ActionMenu } from "../../shared/components/ActionMenu";
import { EmailHistory } from "../../shared/components/EmailRecordCard";
import { PartHistory, partHistoryEntries } from "../../shared/components/HistoryChange";
import { DrawingVersions, RevisionPendingTag } from "../../shared/components/Revision";
import { AttachmentButton, money, PriorityBadge, shortDate, shortDateTime } from "../../shared/components/ui";
import { tw } from "../../shared/styles/classes";
import { CountTabs } from "../../shared/ui/CountTabs";
import { Facts } from "../../shared/ui/Details";
import { PanelHead, SidePanel } from "../../shared/ui/SidePanel";
import { Mark, Note, Status, type Signal } from "../../shared/ui/Status";
import { statusSignal } from "../../shared/ui/signals";
import { useAuth } from "../../state/auth";
import { useDemo } from "../../state/store";
import { PieceStack } from "../quality/PieceBar";
import { useCancelRequest } from "./CancelRequest";
import { getMachinePlan, type MachinePlanView } from "./machine-plan-api";
import { nextStep, partPage } from "./next-step";
import { ReorderBadge } from "./ReorderBadge";
import { QuoteEditor } from "./QuoteEditor";
import { WorkCountdown } from "./WorkCountdown";
import { formatWorkMinutes } from "./work-time";

type PartTab = "now" | "orders" | "drawings" | "emails" | "history";
interface PartPage { label: string; to: string; icon: IconType }
const quiet = (text: string) => <span className="text-muted">{text}</span>;

/** The first Quality returns tab that lists the part; pieces awaiting a first inspection are on none. */
function useReturnTab(part: Part) {
  const { state } = useDemo();
  const { has } = useAuth();
  if (!has("quality.returns:write") || !state.machines.some((machine) => machine.code === part.machineCode && machine.status === "Active")) return undefined;
  const board = returnBoard([part]);
  return RETURN_TABS.find((key) => board[key].length > 0);
}

/** The pages where this part's work goes on, the one for its next step first. */
function usePartPages(part: Part): PartPage[] {
  const { state } = useDemo();
  const tab = useReturnTab(part);
  const returns = tab ? [{ label: "Quality returns", to: partPage.returns(part, tab), icon: I.back }] : [];
  if (part.ppc.route === "In-house") {
    // Machine planning opens on the machine that has the part's first planned operation.
    const machine = part.ppc.operations?.map((step) => step.id && state.machineJobs?.[`${part.id}/${step.id}`]?.machineId).find(Boolean);
    const pages = [
      { label: "In-house receiving", to: partPage.machining(part), icon: I.truck },
      { label: "Plan operations", to: partPage.operations(part), icon: I.flow },
      ...(operationTotals(part).status === "Unplanned" ? [] : [{ label: "Machine planning", to: machine ? `/ppc/machines/${machine}` : "/ppc/machines", icon: I.cog }]),
    ];
    const first = nextStep(part)?.to;
    return [...returns, ...pages.filter((page) => page.to === first), ...pages.filter((page) => page.to !== first)];
  }
  const flow = part.ppc.route === "Vendor" ? part.ppc.vendor : undefined;
  if (!flow) return returns;
  return [...returns, flow.orderSentAt ? { label: "Vendor - Receiving", to: partPage.receiving(part), icon: I.truck }
    : flow.winningVendorCode || isDirect(flow) ? { label: "Purchase orders", to: "/ppc/orders", icon: I.truck }
    : { label: "Get quotation", to: "/ppc/quotations", icon: I.truck }];
}

/**
 * A part's PPC details: where it stands and what it needs, its steps, then its vendor order or its operations, and
 * Quality. Every order, drawing, email and change of the part has its own tab.
 */
export function PartDrawer({ part, onClose, quotes, start }: {
  part: Part;
  onClose: () => void;
  /** On Get quotation: each vendor's price and date are recorded here. */
  quotes?: "edit";
  /** Opens scrolled to this section. */
  start?: "quotes";
}) {
  const { state } = useDemo();
  const navigate = useNavigate();
  const vendorName = (code: string) => state.vendors.find((vendor) => vendor.code === code)?.name ?? code;
  const status = ppcStatus(part);
  const earlier = part.ppc.vendorHistory ?? [];
  const revisions = state.revisions?.[part.id];
  const drawings = revisions?.past ?? [];
  const emails = state.emails.filter((email) => emailPartIds(email).includes(part.id));
  const [picked, setTab] = useState<PartTab>("now");
  const tabs = [
    { key: "now" as const, label: "Overview" },
    ...(earlier.length ? [{ key: "orders" as const, label: "Earlier orders", count: earlier.length }] : []),
    ...(drawings.length ? [{ key: "drawings" as const, label: "Earlier drawings", count: drawings.length }] : []),
    ...(emails.length ? [{ key: "emails" as const, label: "Emails", count: emails.length }] : []),
    { key: "history" as const, label: "History", count: partHistoryEntries(state, part).length },
  ];
  const tab = tabs.some((item) => item.key === picked) ? picked : "now";
  const flow = part.ppc.route === "Vendor" ? part.ppc.vendor : undefined;
  const steps = partTimeline(part, vendorName);
  const [first, ...more] = usePartPages(part);
  const units = part.units ?? 1;

  return <SidePanel label={`PPC row ${part.partNo}`} onClose={onClose}>
    <div className="pn" data-row-editor>
      <PanelHead title={part.partName} line={`${part.partNo}, ${part.assemblyName}`} closeLabel="Close part details" onClose={onClose} />
      <CountTabs<PartTab> label="Part details" tabs={tabs} value={tab} onChange={setTab} />
      <div className="pn-body" role="tabpanel" aria-label={tabs.find((item) => item.key === tab)!.label}>
        {tab === "orders" && <EarlierOrders part={part} vendorName={vendorName} />}
        {tab === "drawings" && <DrawingVersions versions={drawings} bare />}
        {tab === "emails" && <EmailHistory emails={emails} vendorName={vendorName} />}
        {tab === "history" && <PartHistory state={state} part={part} bare />}
        {tab === "now" && <>
          <section className="pn-sec" aria-label="Part">
            <div className="pn-facts">
              <Status signal={statusSignal(status.label, status.tone)}>{status.label}</Status>
              <RevisionPendingTag pending={revisions?.pending} />
            </div>
            <Facts items={[
              ["Order", orderLabel(part.machineCode)],
              ["Batch qty", <>{requiredPieces(part)} {requiredPieces(part) === 1 ? "piece" : "pieces"}{units > 1 && `, ${part.quantity} for each of ${units} machines`}</>],
              ["Priority", <><PriorityBadge priority={partPriority(part)} />{part.batchPriority && <small> The Designer set {part.priority}</small>}</>],
              part.material && ["Material", part.material],
              part.drawing ? !!part.drawing.rev && ["Drawing", `Rev ${part.drawing.rev}`] : ["Drawing", "Not attached"],
            ]} />
          </section>
          {part.ppc.route === "Unassigned" && <Note signal="todo">{part.rerouteRev ? `The drawing changed to Rev ${part.rerouteRev}. ` : "No route yet. "}Choose Vendor or In-house in the Route column, then save.</Note>}
          {steps.length > 0 && <section className="pn-sec" aria-label="Progress">
            <h3>Progress</h3>
            <ol className="pn-way">{steps.map((step) => <li key={step.key} data-s={STEP[step.state]} aria-current={step.state === "current" || step.state === "late" ? "step" : undefined}>
              <Mark signal={STEP[step.state]} />
              <span><b>{step.label}</b>{step.note && <small>{step.note}</small>}</span>
              {step.day && <time dateTime={step.day}>{dayLabel(step.day)}</time>}
            </li>)}</ol>
          </section>}
          {flow && portionsOf(part).length > 0 && <OrderPortions part={part} vendorName={vendorName} />}
          {flow && <VendorOrder part={part} flow={flow} vendorName={vendorName} edit={quotes === "edit"} start={start === "quotes"} />}
          {part.ppc.route === "In-house" && <InHouse part={part} />}
          {part.quality?.ledger ? <Quality part={part} ledger={part.quality.ledger} />
            // The server sends a ledger only once pieces reached Quality: a withdrawn delivery is no inspection.
            : part.quality && <section className="pn-sec" aria-label="Quality"><h3>Quality</h3><p>Not with Quality yet</p></section>}
        </>}
      </div>
      {(first || part.drawing) && <footer className="pn-foot">
        {more.length > 0 && <ActionMenu label={`More pages for ${part.partNo}`} text="More" items={more.map((page) => ({ label: page.label, icon: page.icon, onSelect: () => navigate(page.to) }))} />}
        {part.drawing && <AttachmentButton attachment={part.drawing} label="Drawing" look="button" />}
        {first && <Link className={`${tw("button button-primary")} ui-btn`} to={first.to}>{first.label}</Link>}
      </footer>}
    </div>
  </SidePanel>;
}

const STEP: Record<TimelineState, Signal> = { done: "done", current: "active", late: "problem", todo: "idle" };

/** What the steps above don't say about the vendor order: its price, the quotations and PPC's cancel request. */
function VendorOrder({ part, flow, vendorName, edit, start }: { part: Part; flow: VendorFlow; vendorName: (code: string) => string; edit: boolean; start: boolean }) {
  const { state } = useDemo();
  const { has } = useAuth();
  const section = useRef<HTMLElement>(null);
  useEffect(() => { if (start) section.current?.scrollIntoView?.({ block: "start" }); }, [start, part.id]);
  const direct = isDirect(flow);
  const editing = edit && has("quotations:write") && flow.selectedVendorCodes.some(Boolean);
  const winner = flow.winningVendorCode;
  const price = winningQuote(flow)?.price;
  const agreed = agreedDue(flow);
  const cancelRequest = useCancelRequest(part, vendorName(winner ?? ""));
  return <section ref={section} className="pn-sec" aria-label="Vendor order">
    <h3>Vendor order <ReorderBadge part={part} /></h3>
    {cancelRequest.note}
    <Facts items={[
      ["Vendor code", winner ?? quiet(direct ? "Choose on Purchase orders" : "Not chosen yet")],
      ["Price per piece", price ? money(price) : quiet("No price yet")],
      agreed && agreed !== effectiveDue(flow) && ["First agreed for", dayLabel(agreed)],
    ]} />
    {editing && <QuoteEditor part={part} flow={flow} vendors={state.vendors} />}
    {!editing && !direct && !winner && flow.selectedVendorCodes.length > 0 && <ul className="pn-rows" aria-label="Quotations">
      {flow.selectedVendorCodes.map((code) => {
        const quoted = flow.quotes.find((item) => item.vendorCode === code)?.price;
        const sentAt = flow.rfqSentTo?.[code];
        return <li key={code}>
          <div><b>{vendorName(code)}</b><small>{sentAt ? `RFQ sent ${dayLabel(istToday(new Date(sentAt)))}` : "RFQ not sent"}</small></div>
          <span>{quoted ? money(quoted) : "No price yet"}</span>
        </li>;
      })}
    </ul>}
    {cancelRequest.button && <div>{cancelRequest.button}</div>}
    {cancelRequest.dialog}
  </section>;
}

const STAGE_SIGNAL: Record<string, Signal> = { Ordered: "active", "Partially received": "active", Delayed: "problem", Received: "done" };

/**
 * A part ordered in portions (partial ordering): each purchase order that went out, with its vendor, pieces and where it
 * stands, then what is still to order. The vendor order below is the live one: the next PO, or the latest.
 */
function OrderPortions({ part, vendorName }: { part: Part; vendorName: (code: string) => string }) {
  const live = part.ppc.vendor!;
  const progress = orderProgress(part);
  const sent = sentFlowsOf(part);
  const toOrder = live.orderSentAt ? 0 : orderQuantity(part);
  return <section className="pn-sec" aria-label="Purchase orders of this part">
    <h3>Purchase orders</h3>
    <p className="text-muted">{progress.ordered} of {progress.required} pieces on {sent.length} {sent.length === 1 ? "order" : "orders"}{progress.spare ? `, ${progress.spare} spare` : ""}{toOrder ? `; ${toOrder} still to order` : ""}.</p>
    <ul className="pn-rows">
      {sent.map((item) => {
        const stage = deliveryStage(item);
        const due = effectiveDue(item);
        const pending = pendingPieces(part, item);
        return <li key={item.poNumber ?? item.orderSentAt}>
          <div>
            <b>{item.winningVendorCode ? vendorName(item.winningVendorCode) : "No vendor"}</b>
            <small>{item.poNumber ?? "No PO number"} · sent {shortDate(item.orderSentAt!)}</small>
            <small>{stage === "Received" ? "All received" : `${pending} pending${due ? ` · due ${dayLabel(due)}` : ""}`}</small>
          </div>
          <span>{pcs(flowQty(part, item))}<small><Status signal={STAGE_SIGNAL[stage] ?? "idle"}>{stage}</Status></small></span>
        </li>;
      })}
      {toOrder > 0 && <li>
        <div><b>Still to order</b><small>{live.winningVendorCode ? `${vendorName(live.winningVendorCode)} chosen · next PO ${pcs(nextPoQty(part))}` : "Choose a vendor on Get quotation"}</small></div>
        <span>{pcs(toOrder)}</span>
      </li>}
    </ul>
  </section>;
}

const JOB: Record<string, Signal> = { Running: "active", Paused: "hold", Stopped: "problem", Finished: "done" };

/** An in-house part: its raw material supplier and its operations with machine, machinist and the time left. */
function InHouse({ part }: { part: Part }) {
  const { state } = useDemo();
  const [livePlan, setLivePlan] = useState<MachinePlanView | null>(null);
  useEffect(() => {
    let mounted = true;
    const load = () => { void getMachinePlan().then((view) => { if (mounted) setLivePlan(view); }).catch(() => {}); };
    load();
    const interval = window.setInterval(load, 20000);
    return () => { mounted = false; window.clearInterval(interval); };
  }, [part.id]);
  const plan = operationTotals(part);
  const assigned = part.ppc.material?.assignedMachinist;
  const removed = assigned && state.machinists && !state.machinists.some((person) => person.name === assigned && !person.removedAt);
  return <section className="pn-sec" aria-label="In-house">
    <h3>Operations</h3>
    {plan.status === "Unplanned" ? <p>Not planned yet</p> : <>
      <ol className="pn-rows">{part.ppc.operations?.map((step, index) => {
        // Who does each operation, from the batch's machine plan.
        const job = step.id ? state.machineJobs?.[`${part.id}/${step.id}`] : undefined;
        const current = livePlan?.jobs.find((item) => item.partId === part.id && item.stepId === step.id);
        const machine = state.shopMachines?.find((item) => item.id === (current?.machineId ?? job?.machineId));
        const person = state.machinists?.find((item) => item.id === (current ? current.machinistId : machine?.machinistId));
        const doing = current?.status ?? job?.status;
        return <li key={step.id ?? index}>
          <Mark signal={JOB[doing ?? ""] ?? "idle"} />
          <div><b>OP{index + 1} {step.type}</b><small>{machine?.code ?? "No machine yet"}, {step.type && isQuickType(step.type) ? "shared" : person?.name ?? "no machinist on the machine"}</small></div>
          <span>{doing ?? ""}{current && <> <WorkCountdown job={current} asOf={livePlan?.asOf} className="block font-semibold text-ink" /></>}</span>
        </li>;
      })}</ol>
      <p>{formatWorkMinutes(plan.knownHours * 60)} known batch time{plan.missing ? `, ${plan.missing} ${plan.missing === 1 ? "estimate" : "estimates"} missing` : ""}</p>
    </>}
    {assigned && <Facts items={[["Machinist", <>{assigned}{removed && <small> removed</small>}</>]]} />}
  </section>;
}

/** Where the part's pieces stand with Quality, who inspected last and what is open. */
function Quality({ part, ledger }: { part: Part; ledger: PieceLedger }) {
  const latest = (part.quality?.lots ?? []).filter((lot) => !lot.voidedAt && !lot.supersededAt && lot.verdict).sort((a, b) => b.round - a.round)[0];
  // Every open item, PPC's own step first.
  const open = [
    { count: ledger.reworkToConfirm + ledger.rejectToConfirm, text: "returned by Quality to confirm" },
    { count: ledger.atVendor, text: "at the vendor for rework" },
    { count: ledger.reordered + Math.max(0, ledger.shortfall), text: "to re-order" },
    { count: ledger.awaiting, text: "waiting for inspection" },
  ].filter((item) => item.count > 0);
  const rows: [string, ReactNode][] = [["Open", open.length ? open.map((item) => `${pcs(item.count)} ${item.text}`).join(", ") : "Nothing"]];
  if (latest?.verdict) rows.push(["Last inspected", <>{latest.verdict.by} <small><time dateTime={latest.verdict.at}>{shortDateTime(latest.verdict.at)}</time></small></>]);
  return <section className="pn-sec" aria-label="Quality">
    <h3>Quality <small className="text-body font-normal text-soft tabular-nums">{Math.max(0, Math.min(ledger.ok, ledger.required))} of {ledger.required} OK</small></h3>
    <PieceStack totals={sumSegments([{ ledger }])} />
    <Facts items={rows} />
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
  return <ol className="pn-rows">
    {history.map((order, index) => <li key={`${order.flow.poNumber ?? order.archivedAt}-${index}`}>
      <div>
        <b>{order.cancellation ? vendorName(order.cancellation.vendorCode) : order.flow.winningVendorCode ? vendorName(order.flow.winningVendorCode) : "No vendor"}</b>
        <small>{order.cancellation ? cancelledWhat(order) : order.flow.poNumber ?? "No PO number"}</small>
        <small>{order.flow.reorder ? "Re-order" : "First order"}, closed {shortDate(order.archivedAt)} by {order.archivedBy}</small>
        {order.cancellation && <small>Reason: {order.cancellation.reason || "No reason given"}</small>}
      </div>
      <span>{pcs(order.flow.orderQty ?? requiredPieces(part))}<small>{order.closedByRev !== undefined ? `Drawing Rev ${order.closedByRev}` : order.reason}</small></span>
    </li>)}
  </ol>;
}
