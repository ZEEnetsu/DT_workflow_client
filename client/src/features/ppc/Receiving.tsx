import { useEffect, useMemo, useRef, useState } from "react";
import { orderLabel } from '../../domain/orders'
import { batchFileLabel } from '../../domain/batches'
import { Link, useSearchParams } from "react-router";
import { ArrowUpRight, CheckCircle2, Clock, History, PackageCheck, RotateCcw, TriangleAlert, Truck } from "lucide-react";
import { demoUsers } from "../../data/demo";
import { dayLabel, istToday, validDay } from "../../domain/days";
import { orderLock, partPriority, RECEIVING_ON_HOLD, requiredPieces } from "../../domain/model";
import { cancelledOrders, DELIVERY_TAB_LABEL, DELIVERY_TABS, deliveryState, inDeliveryTab, isDeliveryRow, poGroups, ppcParts, type CancelledOrder, type DeliveryTab } from "../../domain/ppc-stages";
import { arrivalLots, deliveryStage, dueRange, orderPieces, pendingPieces, receivedPieces } from "../../domain/receiving";
import type { Cancellation, Part } from "../../domain/types";
import { retryCancellationEmail } from "../../lib/workflow-api";
import { useListFilters, type FilterField } from "../../shared/components/Filters";
import { ListHeader } from "../../shared/components/ListHeader";
import { Pagination, usePagination } from "../../shared/components/Pagination";
import { ScrollableTable } from "../../shared/components/ScrollableTable";
import { AttachmentButton, BusyIcon, PageHeading, PartPreview, PriorityBadge, SearchBox, StatCard, StatusBadge } from "../../shared/components/ui";
import { SelectionHint, SheetCell, SheetHeader } from "../../shared/sheet/SheetParts";
import { SheetSaveActions } from "../../shared/sheet/SheetSave";
import { SheetHistoryPanel } from "../../shared/sheet/SheetHistory";
import { useSheet } from "../../shared/sheet/useSheet";
import { tw } from "../../shared/styles/classes";
import { useDemo } from "../../state/store";
import { CancelRequestBadge } from "./CancelRequest";
import { lockedColumns, ppcColumns } from "./columns";
import { QualityCell } from "./QualityCell";
import { ReorderBadge } from "./ReorderBadge";
import { PartOpenButton } from './PartOpenButton'
import { DueChip, DueDay } from "./stage-ui";
import { ArrivalDialog } from './ArrivalDialog'
import { CountTabs } from '../../shared/ui/CountTabs'
import type { Signal } from '../../shared/ui/Status'

/** The receipt queues, then the purchase orders the Director cancelled: a separate, read-only list. */
type ReceivingTab = DeliveryTab | "cancelled";
const RECEIVING_TABS: readonly ReceivingTab[] = [...DELIVERY_TABS, "cancelled"];
const RECEIVING_TAB_LABEL: Record<ReceivingTab, string> = { ...DELIVERY_TAB_LABEL, cancelled: "Cancelled" };
const TAB_SIGNAL: Partial<Record<ReceivingTab, Signal>> = { late: "problem", soon: "todo" };
type EmailStatus = NonNullable<Cancellation["email"]>["status"];
const EMAIL_STATUS: Record<EmailStatus, { label: string; tone: "blue" | "green" | "red" | "amber" }> = {
  pending: { label: "Sending", tone: "blue" }, sent: { label: "Sent", tone: "green" }, failed: { label: "Not sent", tone: "red" }, uncertain: { label: "Check mailbox", tone: "amber" },
};
/** The sheet columns PPC edits here, in display order: the due date (a revised day) and the status. */
const RECEIVING_COLUMNS = ["vendor.revisedDate", "vendor.deliveryStatus", "vendor.returnedMaterialQty"];
// A YYYY-MM-DD day, or a timestamp shown as its India day.
const day = (value?: string) => value ? <span className="tabular-nums">{dayLabel(validDay(value) ?? istToday(new Date(value)))}</span> : <span className={tw("muted-cell")}>—</span>;

/**
 * Receive stage, vendor side: every purchase order sent for the selected machine, grouped by PO (one
 * combined PO per vendor), delayed ones first. PPC records receipts and revised due dates here on the
 * shared PPC sheet; every recorded arrival hands its pieces to Quality.
 */
export function ReceivingPage() {
  const { state, drafts } = useDemo();
  const [arrivalId, setArrivalId] = useState<string | null>(null)
  const [params] = useSearchParams();
  const focusId = params.get("part");
  const focusedPage = useRef<string | null>(null);
  const machineCode = state.selectedMachineCode;
  const today = istToday();
  const vendorName = (code?: string) => (code && state.vendors.find((vendor) => vendor.code === code)?.name) || code || "No vendor";
  const rows = ppcParts(state.parts, machineCode).filter(isDeliveryRow);
  const states = new Map(rows.map((part) => [part.id, deliveryState(part, today)]));
  const stateOf = (part: Part) => states.get(part.id) ?? deliveryState(part, today);
  // A link to a received part opens on All, so the part is on screen.
  const [tab, setTab] = useState<ReceivingTab>(() => rows.find((part) => part.id === focusId)?.ppc.vendor?.deliveryStatus === "Received" ? "all" : "open");
  const queue = tab === "cancelled" ? null : tab;
  const [search, setSearch] = useState("");
  const [history, setHistory] = useState(false);
  const [jump, setJump] = useState<{ id: string; field: string } | null>(null);

  const fields = useMemo<FilterField<Part>[]>(() => [
    { key: "vendor", label: "Vendor", values: (part) => part.ppc.vendor?.winningVendorCode, format: (code) => vendorName(code) },
    { key: "status", label: "Status", values: (part) => part.ppc.vendor && deliveryStage(part.ppc.vendor, today), order: ["Ordered", "Partially received", "Delayed", "Received"] },
    { key: "assembly", label: "Assembly", values: (part) => part.assemblyName },
  ], [state.vendors, today]);
  const query = search.trim().toLowerCase();
  const searched = rows.filter((part) => !query || `${part.partNo} ${part.partName} ${part.assemblyName} ${part.ppc.vendor?.poNumber ?? ""} ${vendorName(part.ppc.vendor?.winningVendorCode)}`.toLowerCase().includes(query));
  const filters = useListFilters(fields, searched);
  const base = filters.apply(searched);
  // Cancelled orders are archived, never receipt rows: they count only on their own tab.
  const cancelled = cancelledOrders(state.parts, machineCode);
  const shownCancelled = cancelled.filter((line) => !query || `${line.part.partNo} ${line.part.partName} ${line.order.flow.poNumber ?? ""} ${vendorName(line.cancellation.vendorCode)}`.toLowerCase().includes(query));
  const counts = { ...Object.fromEntries(DELIVERY_TABS.map((key) => [key, base.filter((part) => inDeliveryTab(stateOf(part), key)).length])), cancelled: shownCancelled.length } as Record<ReceivingTab, number>;
  const signals: typeof TAB_SIGNAL = { ...TAB_SIGNAL, ...(cancelled.some((line) => line.cancellation.email?.status === "failed") ? { cancelled: "problem" } : {}) };
  // A PO heading always speaks for the whole order; the rows under it follow the queue tab.
  const activeFiltered = queue ? base.filter((part) => inDeliveryTab(stateOf(part), queue)) : [];
  const activePaging = usePagination(activeFiltered, `${machineCode}|${tab}|${search}|${JSON.stringify(filters.selected)}`);
  useEffect(() => {
    if (!focusId || focusedPage.current === `${machineCode}:${focusId}`) return;
    const index = activeFiltered.findIndex((part) => part.id === focusId);
    if (index < 0) return;
    focusedPage.current = `${machineCode}:${focusId}`;
    activePaging.setPage(Math.floor(index / activePaging.size) + 1);
  }, [focusId, machineCode, activeFiltered, activePaging.size]);
  const cancelPaging = usePagination(shownCancelled, `${machineCode}|cancelled|${search}`);
  const paging = queue ? activePaging : cancelPaging;
  const pagedIds = new Set(activePaging.rows.map((part) => part.id));
  const groups = queue ? poGroups(base, today).map((group) => ({ ...group, shown: group.parts.filter((part) => pagedIds.has(part.id) && inDeliveryTab(stateOf(part), queue)) })).filter((group) => group.shown.length) : [];

  // A completed order's receipts are read-only; on hold, deliveries are still recorded.
  const lock = orderLock(state.machines, machineCode);
  const closed = lock?.reason ?? null;
  const columns = useMemo(() => lockedColumns(ppcColumns(), closed, lock?.held ? RECEIVING_ON_HOLD : []), [closed, lock?.held]);
  const receivingColumns = useMemo(() => RECEIVING_COLUMNS.map((key) => columns.find((column) => column.key === key)!), [columns]);
  const sheet = useSheet({ sheet: "PPC", user: demoUsers.ppc, rows: groups.flatMap((group) => group.shown), columns: receivingColumns, allColumns: columns });
  useEffect(() => {
    if (!jump) return;
    const index = activeFiltered.findIndex((part) => part.id === jump.id);
    if (index < 0) return;
    const targetPage = Math.floor(index / activePaging.size) + 1;
    if (activePaging.page !== targetPage) { activePaging.setPage(targetPage); return; }
    sheet.revealCell(jump.id, jump.field);
    setJump(null);
  }, [jump, activeFiltered, activePaging.page, activePaging.size]);
  const totals = { open: rows.filter((part) => !stateOf(part).received).length, late: rows.filter((part) => stateOf(part).late).length, soon: rows.filter((part) => stateOf(part).dueSoon).length, received: rows.filter((part) => stateOf(part).received).length };
  const arrivalPart = state.parts.find((part) => part.id === arrivalId)
  const [dueColumn, statusColumn, materialReturnColumn] = receivingColumns;

  useEffect(() => {
    if (!focusId) return;
    const frame = requestAnimationFrame(() => document.querySelector(`[data-part-row=${JSON.stringify(focusId)}]`)?.scrollIntoView?.({ block: "center" }));
    return () => cancelAnimationFrame(frame);
  }, [focusId, activePaging.page]);

  return <>
    <PageHeading eyebrow={`PPC / RECEIVE / ${orderLabel(machineCode)}`} title="Vendor - Receiving" aside={<Link className={tw("button button-secondary")} to="/ppc/orders"><PackageCheck size={16} /> Purchase orders <ArrowUpRight size={15} /></Link>} />
    <div className={tw("stat-grid")}>
      <StatCard icon={<Truck size={19} />} label="Open orders" value={totals.open} detail="Parts with pieces pending" />
      <StatCard icon={<TriangleAlert size={19} />} label="Delayed" value={totals.late} detail="Past the due date" tone="red" />
      <StatCard icon={<Clock size={19} />} label="Due in 3 days" value={totals.soon} detail="Today included" tone="amber" />
      <StatCard icon={<CheckCircle2 size={19} />} label="Received" value={totals.received} detail="Handed to Quality" tone="green" />
    </div>

    <section className={tw("surface table-surface")}>
      <ListHeader
        title="Receipt tracking"
        count={rows.length}
        download={{ name: `${queue ? "Vendor - Receiving" : "Cancelled orders"} ${batchFileLabel(state.machines, machineCode)}`, blocked: sheet.summary.cells ? "Save or discard your changes first" : undefined, prepareDownload: paging.prepareDownload, finishDownload: paging.finishDownload }}
        tabs={<CountTabs label="Receiving queues" tabs={RECEIVING_TABS.map((key) => ({ key, label: RECEIVING_TAB_LABEL[key], count: counts[key], signal: signals[key] }))} value={tab} onChange={setTab} />}
        search={<SearchBox value={search} onChange={setSearch} placeholder="Search part, PO or vendor" />}
        filters={queue ? filters : undefined}
        actions={<><SheetSaveActions sheet={sheet} /><button className={tw("button button-secondary toolbar-button")} type="button" aria-pressed={history} onClick={() => setHistory((open) => !open)}><History size={16} /> Sheet history</button></>}
        meta={<>{queue
          ? <SelectionHint sheet={sheet}><span><b>{activeFiltered.length}</b> of {rows.length} parts</span></SelectionHint>
          : <span><b>{shownCancelled.length}</b> of {cancelled.length} cancelled {cancelled.length === 1 ? "line" : "lines"}</span>}{lock && <StatusBadge tone={lock.held ? "amber" : "neutral"}>{lock.receiving}</StatusBadge>}</>}
      />
      {queue ? <ScrollableTable>
        <table className={tw("data-table delivery-table")} {...sheet.tableProps}>
          <thead><tr>
            <th className={tw("mfg-pin-no sticky-head")}>Part no.</th><th className={tw("mfg-pin-preview sticky-head")}>Preview</th><th className={tw("mfg-pin-name sticky-head")}>Part name</th><th>Drawing</th><th>Assembly</th><th>Priority</th><th className={tw("number-col")}>Qty</th><th className={tw("number-col")}>Batch qty</th><th>Order date</th>
            <SheetHeader sheet={sheet} column={dueColumn} /><SheetHeader sheet={sheet} column={statusColumn} /><th>Received / PO</th><SheetHeader sheet={sheet} column={materialReturnColumn} />
            <th>Receiving date</th><th>Quality</th><th className={tw("action-col")} data-export="skip">Open</th>
          </tr></thead>
          <tbody>{groups.flatMap((group) => [
            <tr className={tw("po-group-row")} data-late={group.late} key={`po-${group.key}`}><td colSpan={16}><span className={tw("group-row-label")}>
              <span className={tw("assembly-group-code")}>{group.poNumber ?? "No PO number"}</span>
              <strong>{vendorName(group.vendorCode)}</strong>
              <span className={tw("po-group-meta")}>Due <PoDue group={group} /></span>
              <span><StatusBadge tone={group.received === group.parts.length ? "green" : group.late ? "red" : "neutral"}>{group.receivedPieces} of {group.orderedPieces} pcs received</StatusBadge></span>
            </span></td></tr>,
            ...group.shown.map((part) => {
              const focused = part.id === focusId;
              return <tr className={tw(`part-row ${focused ? "selected-row" : ""}`)} data-selected={focused} data-part-row={part.id} key={part.id}>
                <td className={tw("mfg-pin-no sticky-body")}><span className={tw("part-code")}>{part.partNo}</span></td>
                <td className={tw("mfg-pin-preview sticky-body")}><PartPreview part={part} /></td>
                <td className={tw("mfg-pin-name sticky-body")} title={part.partName}><span className="flex min-w-0 items-center gap-1.5"><strong className={tw("part-name")}>{part.partName}</strong><ReorderBadge part={part} /><CancelRequestBadge part={part} /></span></td>
                <td><AttachmentButton attachment={part.drawing} label="View PDF" /></td>
                <td>{part.assemblyName}</td><td><PriorityBadge priority={partPriority(part)} /></td>
                <td className={tw("number-col quantity-cell")}>{part.quantity}</td>
                <td className={tw("number-col quantity-cell")}>{requiredPieces(part)}</td>
                <td>{day(part.ppc.vendor?.orderDate)}</td>
                <SheetCell sheet={sheet} part={part} column={dueColumn} />
                <SheetCell sheet={sheet} part={part} column={statusColumn} />
                <td><span className="block whitespace-nowrap text-body font-bold tabular-nums">{receivedPieces(part)} / {orderPieces(part)} <span className="font-normal text-muted">({pendingPieces(part)} pending)</span></span><button type="button" className={tw('text-link')} disabled={((!!closed && !lock?.held) && pendingPieces(part) > 0) || !!drafts.PPC.patches[part.id]} title={drafts.PPC.patches[part.id] ? 'Save or discard this row’s pending changes first.' : undefined} onClick={() => setArrivalId(part.id)}>{pendingPieces(part) ? 'Add arrival' : 'Arrival history'}</button></td>
                <SheetCell sheet={sheet} part={part} column={materialReturnColumn} />
                <td>{day(arrivalLots(part).at(-1)?.deliveredAt ?? part.ppc.vendor?.receivedDate)}</td>
                <td><QualityCell part={part} /></td>
                <td className={tw("action-col")}><PartOpenButton part={part} /></td>
              </tr>;
            }),
          ])}</tbody>
        </table>
        {!groups.length && <div className={tw("empty-table")}>{rows.length
          ? <>No orders match. <button type="button" className={tw("text-link")} onClick={() => { setSearch(""); filters.clear(); setTab("all"); }}>Show all</button></>
          : <>No purchase orders sent on this machine yet. <Link className={tw("text-link")} to="/ppc/orders">Purchase orders</Link></>}</div>}
      </ScrollableTable> : <CancelledOrders lines={cancelPaging.rows} total={cancelled.length} vendorName={vendorName} />}
      <Pagination {...paging} noun="parts" />
    </section>
    {history && <SheetHistoryPanel sheet="PPC" onJump={(partId, field) => { setSearch(""); filters.clear(); setTab("all"); setJump({ id: partId, field }); }} onClose={() => setHistory(false)} />}
    {arrivalPart && <ArrivalDialog part={arrivalPart} onClose={() => setArrivalId(null)} />}
  </>;
}

/** A purchase order's due day; lines due on different days show the range ("12–21 Nov"), as the PO email says "see each line". */
function PoDue({ group }: { group: ReturnType<typeof poGroups>[number] }) {
  const done = group.received === group.parts.length;
  const range = dueRange(group.parts.map((part) => part.ppc.vendor!));
  if (!range || range.from === range.to) return <DueDay day={group.due} days={group.days} done={done} />;
  return <span className="inline-flex flex-wrap items-center gap-1.5">
    <span className="tabular-nums">{range.label}</span>
    {!done && group.days !== undefined && <DueChip days={group.days} />}
  </span>;
}

/**
 * Purchase orders the Director cancelled, read-only: what went, when, by whom and why, and whether the
 * vendor was told. A cancellation email that failed can be sent again from here.
 */
function CancelledOrders({ lines, total, vendorName }: { lines: CancelledOrder[]; total: number; vendorName: (code?: string) => string }) {
  const { refresh, notify } = useDemo();
  const [retrying, setRetrying] = useState<string | null>(null);
  const retry = async (dispatchId: string) => {
    setRetrying(dispatchId);
    try {
      await retryCancellationEmail(dispatchId);
      await refresh();
    } catch (failure) {
      notify("error", failure instanceof Error ? failure.message : "The cancellation email could not be sent.");
    } finally { setRetrying(null); }
  };
  return <ScrollableTable>
    <table className={tw("data-table delivery-table")}>
      <thead><tr>
        <th className={tw("sticky-col sticky-head")}>PO no.</th><th>Part</th><th>Vendor</th><th className={tw("number-col")}>Cancelled qty</th><th>Cancelled on</th><th>By</th><th>Reason</th><th>Email</th>
      </tr></thead>
      <tbody>{lines.map(({ key, part, order, cancellation }) => {
        const email = cancellation.email;
        return <tr className={tw("part-row")} data-cancelled-row={key} key={key}>
          <td className={tw("sticky-col sticky-body")}><span className={tw("part-code")}>{order.flow.poNumber ?? "No PO number"}</span></td>
          <td><span className="grid"><span className={tw("part-code")}>{part.partNo}</span><span className="text-small text-muted">{part.partName}</span></span></td>
          <td>{vendorName(cancellation.vendorCode)}</td>
          <td className={tw("number-col quantity-cell")}>{cancellation.pendingQty ?? order.flow.orderQty ?? requiredPieces(part)}</td>
          <td>{day(order.archivedAt)}</td>
          <td>{cancellation.by}</td>
          <td className="min-w-50 whitespace-normal">{cancellation.reason || <span className="text-muted">No reason given</span>}</td>
          <td>{email
            ? <span className="inline-flex flex-wrap items-center gap-2">
              <StatusBadge tone={EMAIL_STATUS[email.status].tone}>{EMAIL_STATUS[email.status].label}</StatusBadge>
              {email.status === "failed" && <button className={tw("attachment-link")} type="button" disabled={!!retrying} aria-label={`Retry the cancellation email for ${part.partNo}`} onClick={() => void retry(email.dispatchId)}><BusyIcon busy={retrying === email.dispatchId} icon={RotateCcw} size={14} /> Retry</button>}
            </span>
            : <span className={tw("muted-cell")}>—</span>}</td>
        </tr>;
      })}</tbody>
    </table>
    {!lines.length && <div className={tw("empty-table")}>{total ? "No cancelled orders match." : "No purchase order on this batch was cancelled."}</div>}
  </ScrollableTable>;
}
