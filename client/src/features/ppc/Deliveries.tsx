import { useEffect, useMemo, useState } from "react";
import { orderLabel } from '../../domain/orders'
import { Link, useSearchParams } from "react-router";
import { ArrowUpRight, CheckCircle2, Clock, History, PackageCheck, TriangleAlert, Truck } from "lucide-react";
import { demoUsers } from "../../data/demo";
import { istToday } from "../../domain/days";
import { requiredPieces } from "../../domain/model";
import { DELIVERY_TAB_LABEL, DELIVERY_TABS, deliveryState, inDeliveryTab, isDeliveryRow, poGroups, ppcParts, type DeliveryTab } from "../../domain/ppc-stages";
import type { Part } from "../../domain/types";
import { useListFilters, type FilterField } from "../../shared/components/Filters";
import { ListHeader } from "../../shared/components/ListHeader";
import { ScrollableTable } from "../../shared/components/ScrollableTable";
import { PageHeading, PartPreview, SearchBox, shortDate, StatCard, StatusBadge } from "../../shared/components/ui";
import { SelectionHint, SheetCell, SheetFooter, SheetHeader } from "../../shared/sheet/SheetParts";
import { SheetHistoryPanel } from "../../shared/sheet/SheetHistory";
import { useSheet } from "../../shared/sheet/useSheet";
import { tw } from "../../shared/styles/classes";
import { useDemo } from "../../state/store";
import { ppcColumns } from "./columns";
import { QualityCell } from "./QualityCell";
import { ReorderBadge } from "./ReorderBadge";
import { DueDay, QueueTabs } from "./stage-ui";

const TAB_TONES: Partial<Record<DeliveryTab, string>> = { open: "q-tone-awaiting", late: "q-tone-reject", soon: "q-tone-rework", delivered: "q-tone-ok" };

/**
 * Receive stage, vendor side: every purchase order sent for the selected machine, grouped by PO (one
 * combined PO per vendor), late ones first. PPC records the delivery status here on the shared PPC
 * sheet; marking Delivered hands the pieces to Quality.
 */
export function DeliveriesPage() {
  const { state } = useDemo();
  const [params] = useSearchParams();
  const focusId = params.get("part");
  const machineCode = state.selectedMachineCode;
  const today = istToday();
  const vendorName = (code?: string) => (code && state.vendors.find((vendor) => vendor.code === code)?.name) || code || "No vendor";
  const rows = ppcParts(state.parts, machineCode).filter(isDeliveryRow);
  const states = new Map(rows.map((part) => [part.id, deliveryState(part, today)]));
  const stateOf = (part: Part) => states.get(part.id) ?? deliveryState(part, today);
  // A link to a delivered part opens on All, so the part is on screen.
  const [tab, setTab] = useState<DeliveryTab>(() => rows.find((part) => part.id === focusId)?.ppc.vendor?.deliveryStatus === "Delivered" ? "all" : "open");
  const [search, setSearch] = useState("");
  const [history, setHistory] = useState(false);

  const fields = useMemo<FilterField<Part>[]>(() => [
    { key: "vendor", label: "Vendor", values: (part) => part.ppc.vendor?.winningVendorCode, format: (code) => vendorName(code) },
    { key: "status", label: "Delivery status", values: (part) => part.ppc.vendor?.deliveryStatus, order: ["Ordered", "In transit", "Delayed", "Delivered"] },
    { key: "assembly", label: "Assembly", values: (part) => part.assemblyName },
  ], [state.vendors]);
  const query = search.trim().toLowerCase();
  const searched = rows.filter((part) => !query || `${part.partNo} ${part.partName} ${part.assemblyName} ${part.ppc.vendor?.poNumber ?? ""} ${vendorName(part.ppc.vendor?.winningVendorCode)}`.toLowerCase().includes(query));
  const filters = useListFilters(fields, searched);
  const base = filters.apply(searched);
  const counts = Object.fromEntries(DELIVERY_TABS.map((key) => [key, base.filter((part) => inDeliveryTab(stateOf(part), key)).length])) as Record<DeliveryTab, number>;
  // A PO heading always speaks for the whole order; the rows under it follow the queue tab.
  const groups = poGroups(base, today).map((group) => ({ ...group, shown: group.parts.filter((part) => inDeliveryTab(stateOf(part), tab)) })).filter((group) => group.shown.length);

  const columns = useMemo(() => ppcColumns(state.machinists ?? []), [state.machinists]);
  const deliveryColumns = useMemo(() => columns.filter((column) => column.key === "vendor.orderDate" || column.key === "vendor.deliveryStatus"), [columns]);
  const sheet = useSheet({ sheet: "PPC", user: demoUsers.ppc, rows: groups.flatMap((group) => group.shown), columns: deliveryColumns, allColumns: columns });
  const totals = { open: rows.filter((part) => !stateOf(part).delivered).length, late: rows.filter((part) => stateOf(part).late).length, soon: rows.filter((part) => stateOf(part).dueSoon).length, delivered: rows.filter((part) => stateOf(part).delivered).length };

  useEffect(() => {
    if (!focusId) return;
    const frame = requestAnimationFrame(() => document.querySelector(`[data-part-row=${JSON.stringify(focusId)}]`)?.scrollIntoView?.({ block: "center" }));
    return () => cancelAnimationFrame(frame);
  }, [focusId]);

  return <>
    <PageHeading eyebrow={`PPC / RECEIVE / ${orderLabel(machineCode)}`} title="Deliveries" aside={<Link className={tw("button button-secondary")} to="/ppc/orders"><PackageCheck size={16} /> Purchase orders <ArrowUpRight size={15} /></Link>} />
    <div className={tw("stat-grid")}>
      <StatCard icon={<Truck size={19} />} label="Open orders" value={totals.open} detail="Parts not delivered yet" />
      <StatCard icon={<TriangleAlert size={19} />} label="Late" value={totals.late} detail="Past the agreed day" tone="red" />
      <StatCard icon={<Clock size={19} />} label="Due in 3 days" value={totals.soon} detail="Today included" tone="amber" />
      <StatCard icon={<CheckCircle2 size={19} />} label="Delivered" value={totals.delivered} detail="Handed to Quality" tone="green" />
    </div>

    <section className={tw("surface table-surface")}>
      <ListHeader
        title="Delivery tracking"
        count={rows.length}
        tabs={<QueueTabs label="Delivery queues" tabs={DELIVERY_TABS} labels={DELIVERY_TAB_LABEL} counts={counts} tones={TAB_TONES} value={tab} onChange={setTab} />}
        search={<SearchBox value={search} onChange={setSearch} placeholder="Search part, PO or vendor" />}
        filters={filters}
        actions={<button className={tw("button button-secondary toolbar-button")} type="button" aria-pressed={history} onClick={() => setHistory((open) => !open)}><History size={16} /> Sheet history</button>}
        meta={<SelectionHint sheet={sheet}><span><b>{groups.reduce((sum, group) => sum + group.shown.length, 0)}</b> of {rows.length} parts · {groups.length} {groups.length === 1 ? "purchase order" : "purchase orders"}</span></SelectionHint>}
      />
      <ScrollableTable>
        <table className={tw("data-table delivery-table")} {...sheet.tableProps}>
          <thead><tr>
            <th className={tw("sticky-col sticky-head")}>Part no.</th><th>Preview</th><th>Part name</th><th>Assembly</th><th className={tw("number-col")}>Qty</th><th className={tw("number-col")}>Batch qty</th><th>Due</th>
            {deliveryColumns.map((column) => <SheetHeader key={column.key} sheet={sheet} column={column} />)}
            <th>Quality</th><th className={tw("action-col")}>Open</th>
          </tr></thead>
          <tbody>{groups.flatMap((group) => [
            <tr className={tw("po-group-row")} data-late={group.late} key={`po-${group.key}`}><td colSpan={11}><span className={tw("group-row-label")}>
              <span className={tw("assembly-group-code")}>{group.poNumber ?? "No PO number"}</span>
              <strong>{vendorName(group.vendorCode)}</strong>
              <span className={tw("po-group-meta")}>{group.sentAt && <>Sent {shortDate(group.sentAt)} ·</>} Due <DueDay day={group.due} days={group.days} done={group.delivered === group.parts.length} /></span>
              <span><StatusBadge tone={group.delivered === group.parts.length ? "green" : group.late ? "red" : "neutral"}>{group.delivered} of {group.parts.length} delivered</StatusBadge></span>
            </span></td></tr>,
            ...group.shown.map((part) => {
              const delivery = stateOf(part);
              const focused = part.id === focusId;
              return <tr className={tw(`part-row ${focused ? "selected-row" : ""}`)} data-selected={focused} data-part-row={part.id} key={part.id}>
                <td className={tw("sticky-col sticky-body")}><span className={tw("part-code")}>{part.partNo}</span></td>
                <td><PartPreview part={part} /></td>
                <td><span className="inline-flex flex-wrap items-center gap-1.5"><strong className={tw("part-name")}>{part.partName}</strong><ReorderBadge part={part} /></span></td>
                <td>{part.assemblyName}</td>
                <td className={tw("number-col quantity-cell")}>{part.quantity}</td>
                <td className={tw("number-col quantity-cell")}>{requiredPieces(part)}</td>
                <td><DueDay day={delivery.due} days={delivery.days} done={delivery.delivered} /></td>
                {deliveryColumns.map((column) => <SheetCell key={column.key} sheet={sheet} part={part} column={column} />)}
                <td><QualityCell part={part} /></td>
                <td className={tw("action-col")}><Link className={tw("table-action")} aria-label={`Open ${part.partNo} in Production planning`} title="Open this part in Production planning" to={`/ppc?part=${encodeURIComponent(part.id)}`}><ArrowUpRight size={15} /></Link></td>
              </tr>;
            }),
          ])}</tbody>
        </table>
        {!groups.length && <div className={tw("empty-table")}>{rows.length
          ? <>No deliveries match. <button type="button" className={tw("text-link")} onClick={() => { setSearch(""); filters.clear(); setTab("all"); }}>Show all</button></>
          : <>No purchase orders sent on this machine yet. <Link className={tw("text-link")} to="/ppc/orders">Purchase orders</Link></>}</div>}
      </ScrollableTable>
      <SheetFooter sheet={sheet} />
    </section>
    {history && <SheetHistoryPanel sheet="PPC" onJump={(partId, field) => { setSearch(""); filters.clear(); setTab("all"); sheet.revealCell(partId, field); }} onClose={() => setHistory(false)} />}
  </>;
}
