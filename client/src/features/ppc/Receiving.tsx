import { useEffect, useMemo, useRef, useState } from "react";
import { batchFileLabel } from '../../domain/batches'
import { Link, useNavigate, useSearchParams } from "react-router";
import { I } from '../../shared/ui/icons'
import { demoUsers } from "../../data/demo";
import { dayLabel, dueText, istToday, validDay } from "../../domain/days";
import { orderLock, partPriority, RECEIVING_ON_HOLD, requiredPieces } from "../../domain/model";
import { cancelledOrders, DELIVERY_TAB_LABEL, DELIVERY_TABS, deliveryState, inDeliveryTab, isDeliveryRow, poGroups, ppcParts, type CancelledOrder, type DeliveryTab } from "../../domain/ppc-stages";
import { arrivalLots, deliveryStage, dueRange, orderPieces, pendingPieces, receivedPieces } from "../../domain/receiving";
import type { Cancellation, Part } from "../../domain/types";
import { retryCancellationEmail } from "../../lib/workflow-api";
import { useListFilters, type FilterField } from "../../shared/components/Filters";
import { Pagination, usePagination } from "../../shared/components/Pagination";
import { PriorityBadge } from "../../shared/components/ui";
import { useOnChange } from "../../shared/hooks/useOnChange";
import { SheetCell, SheetHeader } from "../../shared/sheet/SheetParts";
import { SheetSaveActions } from "../../shared/sheet/SheetSave";
import { SheetHistoryPanel } from "../../shared/sheet/SheetHistory";
import { splitKey, useSheet } from "../../shared/sheet/useSheet";
import { tw } from "../../shared/styles/classes";
import { useDemo } from "../../state/store";
import { cancelRequestFlag } from "./CancelRequest";
import { lockedColumns, ppcColumns } from "./columns";
import { PartDrawer } from "./PartDrawer";
import { QualityCell } from "./QualityCell";
import { reorderFlag } from "./ReorderBadge";
import { DueChip, DueDay } from "./stage-ui";
import { ArrivalDialog } from './ArrivalDialog'
import { CountTabs } from '../../shared/ui/CountTabs'
import { DrawingCell } from '../../shared/ui/DrawingCell'
import { PartCell, PartFlags, type PartFlag } from '../../shared/ui/PartCell'
import { SheetPage } from '../../shared/ui/SheetPage'
import { GroupRow, SheetState, SheetTable, useFolds } from '../../shared/ui/SheetTable'
import { useDetailsBeside, useSideButton } from '../../shared/ui/SidePanel'
import { Nil, Note, Status, type Signal } from '../../shared/ui/Status'

/** The receipt queues, then the purchase orders the Director cancelled: a separate, read-only list. */
type ReceivingTab = DeliveryTab | "cancelled";
const RECEIVING_TABS: readonly ReceivingTab[] = [...DELIVERY_TABS, "cancelled"];
const RECEIVING_TAB_LABEL: Record<ReceivingTab, string> = { ...DELIVERY_TAB_LABEL, cancelled: "Cancelled" };
const TAB_SIGNAL: Partial<Record<ReceivingTab, Signal>> = { late: "problem", soon: "todo" };
type EmailStatus = NonNullable<Cancellation["email"]>["status"];
const EMAIL_STATUS: Record<EmailStatus, { label: string; signal: Signal }> = {
  pending: { label: "Sending", signal: "active" }, sent: { label: "Sent", signal: "done" }, failed: { label: "Not sent", signal: "problem" }, uncertain: { label: "Check mailbox", signal: "todo" },
};
/** The sheet columns PPC edits here, in display order: the due date (a revised day) and the status. */
const RECEIVING_COLUMNS = ["vendor.revisedDate", "vendor.deliveryStatus", "vendor.returnedMaterialQty"];
// A YYYY-MM-DD day, or a timestamp shown as its India day.
const day = (value?: string) => value ? <span className="tabular-nums">{dayLabel(validDay(value) ?? istToday(new Date(value)))}</span> : <Nil />;
const flagsOf = (part: Part) => [reorderFlag(part), cancelRequestFlag(part)].filter((flag): flag is PartFlag => !!flag);
const COLUMNS = 14;

/**
 * Receive stage, vendor side: every purchase order sent for the selected order, grouped by PO (one combined PO per
 * vendor), delayed ones first. PPC records receipts and revised due dates here on the shared PPC sheet; every recorded
 * arrival hands its pieces to Quality.
 */
export function ReceivingPage() {
  const { state, drafts, loadedAt } = useDemo();
  const navigate = useNavigate();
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
  const [openPart, setOpenPart] = useState<string | null>(null);
  const [jump, setJump] = useState<{ id: string; field: string } | null>(null);
  const beside = useDetailsBeside();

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
  const folds = useFolds(paging.exporting);
  const pagedIds = new Set(activePaging.rows.map((part) => part.id));
  const groups = queue ? poGroups(base, today).map((group) => ({ ...group, shown: group.parts.filter((part) => pagedIds.has(part.id) && inDeliveryTab(stateOf(part), queue)) })).filter((group) => group.shown.length) : [];

  // A completed order's receipts are read-only; on hold, deliveries are still recorded.
  const lock = orderLock(state.machines, machineCode);
  const closed = lock?.reason ?? null;
  const columns = useMemo(() => lockedColumns(ppcColumns(), closed, lock?.held ? RECEIVING_ON_HOLD : []), [closed, lock?.held]);
  const receivingColumns = useMemo(() => RECEIVING_COLUMNS.map((key) => columns.find((column) => column.key === key)!), [columns]);
  const sheet = useSheet({ sheet: "PPC", user: demoUsers.ppc, rows: groups.flatMap((group) => folds.isOpen(group.key) ? group.shown : []), columns: receivingColumns, allColumns: columns });
  useEffect(() => {
    if (!jump) return;
    const index = activeFiltered.findIndex((part) => part.id === jump.id);
    if (index < 0) return;
    const targetPage = Math.floor(index / activePaging.size) + 1;
    if (activePaging.page !== targetPage) { activePaging.setPage(targetPage); return; }
    const group = groups.find((item) => item.shown.some((part) => part.id === jump.id));
    if (group) folds.open(group.key);
    sheet.revealCell(jump.id, jump.field);
    setJump(null);
  }, [jump, activeFiltered, activePaging.page, activePaging.size]);
  const arrivalPart = state.parts.find((part) => part.id === arrivalId)
  const [dueColumn, statusColumn, materialReturnColumn] = receivingColumns;

  useEffect(() => {
    if (!focusId) return;
    const frame = requestAnimationFrame(() => document.querySelector(`[data-part-row=${JSON.stringify(focusId)}]`)?.scrollIntoView?.({ block: "center" }));
    return () => cancelAnimationFrame(frame);
  }, [focusId, activePaging.page]);

  // The part's details: a press on its name opens them; beside the sheet they follow the row in use.
  const selected = rows.find((part) => part.id === openPart);
  const lastOpen = useRef(openPart);
  if (openPart) lastOpen.current = openPart;
  const openDetails = (id: string) => { setHistory(false); setOpenPart(id); };
  const follow = (id: string) => { if (beside && openPart && openPart !== id) setOpenPart(id); };
  const activePart = sheet.active ? splitKey(sheet.active).partId : null;
  useOnChange([activePart], () => { if (activePart) follow(activePart); });
  useOnChange([machineCode], () => { setOpenPart(null); setHistory(false); });
  useSideButton("part details", activeFiltered.length ? () => openDetails((activeFiltered.find((part) => part.id === activePart) ?? activeFiltered.find((part) => part.id === lastOpen.current) ?? activeFiltered[0]).id) : undefined);
  const showAll = () => { setSearch(""); filters.clear(); setTab("all"); };

  return <>
    <SheetPage
      title="Vendor - Receiving"
      notices={lock && <Note signal={lock.held ? "hold" : "done"}>{lock.receiving}</Note>}
      tabs={<CountTabs label="Receiving queues" tabs={RECEIVING_TABS.map((key) => ({ key, label: RECEIVING_TAB_LABEL[key], count: counts[key], signal: signals[key] }))} value={tab} onChange={setTab} />}
      search={{ value: search, onChange: setSearch, placeholder: "Search part, PO or vendor" }}
      filters={queue ? filters : undefined}
      download={{ name: `${queue ? "Vendor - Receiving" : "Cancelled orders"} ${batchFileLabel(state.machines, machineCode)}`, blocked: sheet.summary.cells ? "Save or discard your changes first" : undefined, prepareDownload: paging.prepareDownload, finishDownload: paging.finishDownload }}
      more={[
        { label: "Sheet history", icon: I.history, onSelect: () => { setOpenPart(null); setHistory(true); } },
        { label: "Purchase orders", icon: I.cart, onSelect: () => navigate("/ppc/orders") },
      ]}
      loadedAt={loadedAt}
    >
      {queue ? <SheetTable width={1560} {...sheet.tableProps} state={!groups.length && <SheetState noun="parts" filtered={rows.length > 0} onShowAll={showAll} title="No purchase orders sent on this machine yet">
        Send them from <Link className="ui-link" to="/ppc/orders">Purchase orders</Link>.
      </SheetState>}>
        <thead><tr>
          <th className="ui-part-col" data-export-columns="Part no.|Preview|Part name">Part</th>
          <SheetHeader sheet={sheet} column={statusColumn} />
          <SheetHeader sheet={sheet} column={dueColumn} />
          <th>Received / PO</th>
          <th>Receiving date</th>
          <th>Quality</th>
          <SheetHeader sheet={sheet} column={materialReturnColumn} />
          <th>Priority</th>
          <th className="ui-num">Qty</th>
          <th className="ui-num">Batch qty</th>
          <th>Order date</th>
          <th>Assembly</th>
          <th>Drawing</th>
          <th className="ui-go" data-export="skip"><span className="sr-only">Arrivals</span></th>
        </tr></thead>
        <tbody>{groups.flatMap((group) => [
          <GroupRow key={`po-${group.key}`} columns={COLUMNS} name={vendorName(group.vendorCode)} open={folds.isOpen(group.key)} onToggle={() => folds.toggle(group.key)}
            note={`${group.poNumber ?? "No PO number"}, ${group.receivedPieces} of ${group.orderedPieces} pcs received`}
            exportAs={`${group.poNumber ?? "No PO number"} · ${vendorName(group.vendorCode)} · Due · ${poDueText(group)} · ${group.receivedPieces} of ${group.orderedPieces} pcs received`}>
            <span className="ui-group-due">Due <PoDue group={group} /></span>
          </GroupRow>,
          ...(folds.isOpen(group.key) ? group.shown : []).map((part) => {
            const focused = part.id === focusId;
            const open = part.id === openPart;
            const pending = pendingPieces(part);
            const blocked = ((!!closed && !lock?.held) && pending > 0) || !!drafts.PPC.patches[part.id];
            return <tr className={tw(`part-row ${focused || open ? "selected-row" : ""}`)} data-selected={focused || open ? "true" : "false"} data-part-row={part.id} key={part.id} onClick={() => follow(part.id)}>
              <td className="ui-part-col"><PartCell part={part} flags={flagsOf(part)} onOpen={() => openDetails(part.id)} /></td>
              <SheetCell sheet={sheet} part={part} column={statusColumn} suffix={<PartFlags flags={flagsOf(part)} />} />
              <SheetCell sheet={sheet} part={part} column={dueColumn} />
              <td><span className="tabular-nums" data-export-value={`${receivedPieces(part)} / ${orderPieces(part)} (${pending} pending)`}>{receivedPieces(part)} of {orderPieces(part)}</span><small data-export="skip">{pending ? `${pending} pending` : "All received"}</small></td>
              <td>{day(arrivalLots(part).at(-1)?.deliveredAt ?? part.ppc.vendor?.receivedDate)}</td>
              <td><QualityCell part={part} /></td>
              <SheetCell sheet={sheet} part={part} column={materialReturnColumn} />
              <td><PriorityBadge priority={partPriority(part)} /></td>
              <td className="ui-num">{part.quantity}</td>
              <td className="ui-num">{requiredPieces(part)}</td>
              <td>{day(part.ppc.vendor?.orderDate)}</td>
              <td>{part.assemblyName}</td>
              <td><DrawingCell drawing={part.drawing} nameOnly /></td>
              <td className="ui-go" data-export="skip"><button type="button" className="ui-link" disabled={blocked} title={drafts.PPC.patches[part.id] ? "Save or discard this row’s pending changes first." : undefined} onClick={(event) => { event.stopPropagation(); setArrivalId(part.id); }}>{pending ? "Add arrival" : "Arrival history"}</button></td>
            </tr>;
          }),
        ])}</tbody>
      </SheetTable> : <CancelledOrders lines={cancelPaging.rows} total={cancelled.length} vendorName={vendorName} onShowAll={() => setSearch("")} />}
    </SheetPage>
    <Pagination {...paging} noun="parts" selection={queue ? {
      count: sheet.selectionCount, onClear: sheet.clearSelection,
      choose: sheet.selectionColumn && { label: `Choose a ${sheet.selectionColumn.label.toLowerCase()}`, onSelect: sheet.chooseForSelection },
    } : undefined} />
    <SheetSaveActions sheet={sheet} />
    {history && <SheetHistoryPanel sheet="PPC" onJump={(partId, field) => { showAll(); setJump({ id: partId, field }); }} onClose={() => setHistory(false)} />}
    {selected && <PartDrawer key={selected.id} part={selected} onClose={() => setOpenPart(null)} />}
    {arrivalPart && <ArrivalDialog part={arrivalPart} onClose={() => setArrivalId(null)} />}
  </>;
}

/** The due day of a purchase order in words, as Excel always had it: "24 Nov · 27d late", or the range of its lines. */
function poDueText(group: ReturnType<typeof poGroups>[number]) {
  const done = group.received === group.parts.length;
  const range = dueRange(group.parts.map((part) => part.ppc.vendor!));
  const shown = range && range.from !== range.to ? range.label : group.due && group.days !== undefined ? dayLabel(group.due) : null;
  if (!shown) return "No date";
  return [shown, !done && group.days !== undefined && dueText(group.days)].filter(Boolean).join(" · ");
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
function CancelledOrders({ lines, total, vendorName, onShowAll }: { lines: CancelledOrder[]; total: number; vendorName: (code?: string) => string; onShowAll: () => void }) {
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
  return <SheetTable list width={1100} state={!lines.length && <SheetState noun="cancelled orders" filtered={total > 0} onShowAll={onShowAll} title="No purchase order on this batch was cancelled" />}>
    <thead><tr>
      <th className="ui-name-col">PO no.</th><th>Part</th><th>Vendor</th><th className="ui-num">Cancelled qty</th><th>Cancelled on</th><th>By</th><th>Reason</th><th>Email</th>
    </tr></thead>
    <tbody>{lines.map(({ key, part, order, cancellation }) => {
      const email = cancellation.email;
      return <tr data-cancelled-row={key} key={key}>
        <td className="ui-name-col"><strong className="tabular-nums">{order.flow.poNumber ?? "No PO number"}</strong></td>
        <td><span data-export-value={`${part.partNo} · ${part.partName}`}>{part.partName}<small className="tabular-nums">{part.partNo}</small></span></td>
        <td>{vendorName(cancellation.vendorCode)}</td>
        <td className="ui-num">{cancellation.pendingQty ?? order.flow.orderQty ?? requiredPieces(part)}</td>
        <td>{day(order.archivedAt)}</td>
        <td>{cancellation.by}</td>
        <td className="min-w-50 max-w-[320px] whitespace-normal">{cancellation.reason || <span className="text-muted">No reason given</span>}</td>
        <td>{email
          ? <span className="inline-flex flex-wrap items-center gap-x-3">
            <Status signal={EMAIL_STATUS[email.status].signal}>{EMAIL_STATUS[email.status].label}</Status>
            {email.status === "failed" && <button className="ui-link" type="button" data-export="skip" disabled={!!retrying} aria-busy={retrying === email.dispatchId || undefined} aria-label={`Retry the cancellation email for ${part.partNo}`} onClick={() => void retry(email.dispatchId)}>{retrying === email.dispatchId ? "Retrying…" : "Retry"}</button>}
          </span>
          : <Nil />}</td>
      </tr>;
    })}</tbody>
  </SheetTable>;
}
