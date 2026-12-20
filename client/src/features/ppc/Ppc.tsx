import { orderLock, partPriority, requiredPieces } from "../../domain/model";
import { tw } from "../../shared/styles/classes";
import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router";
import {
  ArrowUpRight,
  ClipboardList,
  Cog,
  Factory,
  FileText,
  History,
  PanelRightOpen,
  RotateCcw,
  Route as RouteIcon,
  Truck,
  Users,
} from "lucide-react";
import { demoUsers } from "../../data/demo";
import { dayLabel, istToday } from "../../domain/days";
import { groupPartsByAssembly } from "../../domain/grouping";
import { assemblyLabel, orderLabel } from "../../domain/orders";
import { batchFileLabel } from "../../domain/batches";
import { machiningState, ppcStatus } from "../../domain/ppc-stages";
import { isDirect, unsentVendors } from "../../domain/model";
import { deliveryDelay, effectiveDue } from "../../domain/receiving";
import { ScrollableTable } from "../../shared/components/ScrollableTable";
import { ListHeader } from "../../shared/components/ListHeader";
import { Pagination, usePagination } from "../../shared/components/Pagination";
import { useListFilters, type FilterField } from "../../shared/components/Filters";
import { SelectionHint, SheetCell, SheetHeader } from "../../shared/sheet/SheetParts";
import { SheetSaveActions } from "../../shared/sheet/SheetSave";
import { SheetHistoryPanel } from "../../shared/sheet/SheetHistory";
import { useSheet } from "../../shared/sheet/useSheet";
import { useAuth } from "../../state/auth";
import { useDemo } from "../../state/store";
import { dueDisplay, lockedColumns, ppcColumns } from "./columns";
import { qualityStates, QUALITY_STATES, returnProgress } from "../../domain/quality";
import { QualityCell } from "./QualityCell";
import { PartDrawer } from "./PartDrawer";
import { DelayBadge } from "./stage-ui";
import { RevBadge, RevisionPendingTag } from "../../shared/components/Revision";
import type { Part, VendorFlow } from "../../domain/types";
import {
  AttachmentButton,
  PageHeading,
  PartPreview,
  SearchBox,
  StatCard,
  StatusBadge,
} from "../../shared/components/ui";

/** A vendor part's order, for the delivery columns; other routes have none. */
const vendorFlowOf = (part: Part) => part.ppc.route === "Vendor" ? part.ppc.vendor : undefined;
const muted = <span className={tw("muted-cell")}>—</span>;

function vendorSummary(flow: VendorFlow): string {
  if (flow.orderSentAt) return "Order sent";
  if (isDirect(flow))
    return flow.winningVendorCode ? "Direct order · ready" : "Direct order";
  if (flow.winningVendorCode) return "Winner locked";
  const unsent = unsentVendors(flow).length;
  if (unsent) return `${unsent} RFQ${unsent === 1 ? "" : "s"} to send`;
  if (flow.rfqSentAt) return "Awaiting prices";
  return "Choose vendors";
}

/** An open Quality return: where it stands, linked to the Quality returns tab that lists the part. */
function ReturnStep({ part }: { part: Part }) {
  const { has } = useAuth();
  const progress = returnProgress(part)!;
  const text = <><RotateCcw size={14} /><span>{progress.status}</span></>;
  return has("quality.returns:write")
    ? <Link className={tw("next-step-link")} to={`/ppc/quality-returns?tab=${progress.tab}&q=${encodeURIComponent(part.partNo)}`} title={`${progress.status} · open in Quality returns`}>{text}</Link>
    : <span className={tw("next-step-link next-step-text")} title={progress.status}>{text}</span>;
}

/** What in-house raw material receiving asks next for this part. */
function machiningStep(part: Part): string {
  const state = machiningState(part, istToday());
  if (state.late) return "Chase late material";
  if (state.toOrder) return "Order material";
  if (state.awaiting) return "Awaiting material";
  return "Material received";
}

/** Production planning filters: OR within a field, AND across fields. */
const ppcFilterFields: FilterField<Part>[] = [
  { key: "assembly", label: "Assembly", values: (part) => part.assemblyName },
  { key: "priority", label: "Priority", values: (part) => partPriority(part), order: ["Urgent", "High", "Normal"] },
  { key: "route", label: "Route", values: (part) => part.ppc.route, order: ["Unassigned", "In-house", "Vendor"] },
  // Quality included: an open return, pieces with Quality, all OK, then the route and order status.
  { key: "status", label: "Status", values: (part) => ppcStatus(part).label, order: ["Needs route", "Material needed", "Material ordered", "Material received", "Mechanist assigned", "Choose vendors", "Awaiting quote decision", "Winner selected", "Direct order", "Ready to order", "Ordered", "Delayed", "Received", "With Quality · to inspect", "Return to confirm", "Rework · At vendor", "Rework · Delayed", "Rework back · to inspect", "All OK"] },
  { key: "quality", label: "Quality", values: qualityStates, order: QUALITY_STATES },
];

export function PpcPage() {
  const { state, refresh } = useDemo();
  const [searchParams] = useSearchParams();
  const [search, setSearch] = useState("");
  // The part drawer and the inline sheet history open independently; a ?part= link opens its part on first load.
  const [openPart, setOpenPart] = useState<string | null>(() => searchParams.get("part"));
  const [jump, setJump] = useState<{ id: string; field: string } | null>(null);
  const [showHistory, setShowHistory] = useState(false);
  const machineCode = state.selectedMachineCode;
  const ready = state.parts.filter(
    (part) =>
      part.machineCode === machineCode && part.kind === "MFG" && !!part.drawing,
  );
  const awaitingDrawing =
    state.awaitingDrawings?.[machineCode] ??
    state.parts.filter(
      (part) =>
        part.machineCode === machineCode && part.kind === "MFG" && !part.drawing,
    ).length;
  const searched = ready.filter((part) =>
    `${part.partNo} ${part.partName} ${part.assemblyName} ${part.material}`
      .toLowerCase()
      .includes(search.trim().toLowerCase()),
  );
  const filters = useListFilters(ppcFilterFields, searched);
  const visible = filters.apply(searched);
  const paging = usePagination(visible, `${machineCode}|${search}|${JSON.stringify(filters.selected)}`);
  const selected = ready.find((part) => part.id === openPart);
  const groups = groupPartsByAssembly(paging.rows);
  // A completed order's planning is read-only.
  const lock = orderLock(state.machines, machineCode);
  const closed = lock?.reason ?? null;
  const columns = useMemo(() => lockedColumns(ppcColumns(), closed), [closed]);
  // Planning edits the batch priority and the route; both receiving pages edit the rest of the same PPC sheet.
  const routeColumn = columns[0];
  const priorityColumn = columns.find((column) => column.key === "batchPriority")!;
  const sheet = useSheet({
    sheet: "PPC",
    user: demoUsers.ppc,
    rows: groups.flatMap((group) => group.parts),
    columns: [priorityColumn, routeColumn],
    allColumns: columns,
  });
  useEffect(() => {
    if (!jump) return;
    const index = visible.findIndex((part) => part.id === jump.id);
    if (index < 0) return;
    const targetPage = Math.floor(index / paging.size) + 1;
    if (paging.page !== targetPage) { paging.setPage(targetPage); return; }
    sheet.revealCell(jump.id, jump.field);
    setJump(null);
  }, [jump, visible]);
  // Close the drawer and history on a machine switch, but keep a part opened by a ?part= link on first load.
  const shownMachine = useRef(machineCode);
  useEffect(() => {
    if (shownMachine.current === machineCode) return;
    shownMachine.current = machineCode;
    setOpenPart(null);
    setShowHistory(false);
    filters.clear();
  }, [machineCode]);
  useEffect(() => {
    if (!showHistory) return;
    const frame = requestAnimationFrame(() =>
      document
        .querySelector("[data-row-editor]")
        ?.scrollIntoView({ behavior: "smooth", block: "start" }),
    );
    return () => cancelAnimationFrame(frame);
  }, [showHistory]);

  const jumpToCell = (partId: string, field: string) => {
    setSearch("");
    filters.clear();
    setJump({ id: partId, field });
  };

  return (
    <>
      <PageHeading
        eyebrow={`PPC / PLAN / ${orderLabel(machineCode)}`}
        title="Production planning"
        aside={
          <Link className={tw("button button-secondary")} to="/ppc/vendors">
            <Users size={16} /> Vendor directory <ArrowUpRight size={15} />
          </Link>
        }
      />
      <div className={tw("stat-grid")}>
        <StatCard
          icon={<ClipboardList size={19} />}
          label="Ready for PPC"
          value={ready.length}
          detail="MFG parts with drawings"
        />
        <StatCard
          icon={<Factory size={19} />}
          label="In-house"
          value={ready.filter((part) => part.ppc.route === "In-house").length}
          detail="Raw material & assignment"
          tone="green"
        />
        <StatCard
          icon={<Truck size={19} />}
          label="Vendor route"
          value={ready.filter((part) => part.ppc.route === "Vendor").length}
          detail="RFQ & receiving"
          tone="purple"
        />
        <StatCard
          icon={<FileText size={19} />}
          label="Awaiting drawing"
          value={awaitingDrawing}
          detail="Still with Designer"
          tone="amber"
          animatedPending
        />
      </div>

      <section className={tw("surface table-surface")}>
        <ListHeader
          title="MFG part routing"
          count={ready.length}
          download={{ name: `Production planning ${batchFileLabel(state.machines, machineCode)}`, blocked: sheet.summary.cells ? "Save or discard your changes first" : undefined, prepareDownload: paging.prepareDownload, finishDownload: paging.finishDownload }}
          search={<SearchBox value={search} onChange={setSearch} />}
          filters={filters}
          actions={
            <>
              <SheetSaveActions sheet={sheet} />
              <button
                className={tw("button button-secondary toolbar-button")}
                type="button"
                aria-pressed={showHistory}
                onClick={() => setShowHistory((open) => !open)}
              >
                <History size={16} /> Sheet history
              </button>
            </>
          }
          meta={
            <>
              <SelectionHint sheet={sheet}>
                <span>
                  <b>{visible.length}</b> of {ready.length} rows ·{" "}
                  {groups.length} assemblies
                </span>
              </SelectionHint>
              {awaitingDrawing > 0 && (
                <span>{awaitingDrawing} waiting for a Designer PDF</span>
              )}
              {closed && <StatusBadge tone={lock?.held ? "amber" : "neutral"}>{closed}</StatusBadge>}
            </>
          }
        />
        <ScrollableTable>
          <table className={tw("data-table ppc-table")} {...sheet.tableProps}>
            <thead>
              <tr>
                <th className={tw("mfg-pin-no sticky-head")}>Part no.</th>
                <th className={tw("mfg-pin-preview sticky-head")}>Preview</th>
                <th className={tw("mfg-pin-name sticky-head")}>Part name</th>
                <th>Assembly</th>
                <SheetHeader sheet={sheet} column={priorityColumn} />
                <th className={tw("number-col")}>Qty</th>
                <th className={tw("number-col")}>Batch qty</th>
                <th>Material</th>
                <th>Drawing</th>
                <SheetHeader sheet={sheet} column={routeColumn} />
                <th>Next step</th>
                <th>Current status</th>
                <th>Delivery due</th>
                <th>Received on</th>
                <th>Delay</th>
                <th>Quality</th>
                <th className={tw("open-col")} data-export="skip">Open</th>
              </tr>
            </thead>
            <tbody>
              {groups.flatMap((group) => [
                <tr
                  className={tw("assembly-group-row")}
                  key={`assembly-${group.key}`}
                >
                  <td colSpan={17}>
                    <span className={tw("group-row-label")}>
                      <span className={tw("assembly-group-code")}>
                        {assemblyLabel(machineCode, group.code)}
                      </span>
                      <strong>{group.name}</strong>
                      <span>
                        {group.parts.length}{" "}
                        {group.parts.length === 1 ? "part" : "parts"}
                      </span>
                    </span>
                  </td>
                </tr>,
                ...group.parts.map((part) => {
                  const open = openPart === part.id;
                  const flow = vendorFlowOf(part);
                  return (
                    <tr
                      className={tw(`part-row ${open ? "selected-row" : ""}`)}
                      data-selected={open ? "true" : "false"}
                      key={part.id}
                    >
                      <td className={tw("mfg-pin-no sticky-body")}>
                        <span className={tw("part-code")}>{part.partNo}</span>
                        <RowButton part={part} onOpen={setOpenPart} mobile />
                      </td>
                      <td className={tw("mfg-pin-preview sticky-body")}>
                        <PartPreview part={part} />
                      </td>
                      <td className={tw("mfg-pin-name sticky-body")} title={part.partName}>
                        <strong className={tw("part-name")}>
                          {part.partName}
                        </strong>
                      </td>
                      <td>{part.assemblyName}</td>
                      <SheetCell
                        sheet={sheet}
                        part={part}
                        column={priorityColumn}
                      />
                      <td className={tw("number-col quantity-cell")}>
                        {part.quantity}
                      </td>
                      <td className={tw("number-col quantity-cell")}>
                        {requiredPieces(part)}
                      </td>
                      <td>{part.material}</td>
                      <td>
                        <AttachmentButton
                          attachment={part.drawing}
                          label="View PDF"
                          attention={state.drawingReview?.[part.id]?.needsReview}
                          onViewed={() => { void fetch(`/api/parts/${encodeURIComponent(part.id)}/drawing-review`, { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ drawingId: part.drawing?.id }) }).then((response) => { if (response.ok) return refresh(); throw new Error('Could not record the drawing review.') }).catch(() => undefined) }}
                        />
                        {(!!part.drawing?.rev || state.revisions?.[part.id]?.pending) && <span className="mt-1 flex flex-wrap items-center gap-1.5"><RevBadge rev={part.drawing?.rev} /><RevisionPendingTag pending={state.revisions?.[part.id]?.pending} /></span>}
                        <small className="mt-1 block text-small text-muted">Replaced {state.drawingReview?.[part.id]?.replaceCount ?? 0} times</small>
                      </td>
                      <SheetCell
                        sheet={sheet}
                        part={part}
                        column={routeColumn}
                      />
                      <td>
                        {part.ppc.route === "In-house" ? (
                          <div className="flex flex-col items-start gap-1.5">
                            <Link
                              className={tw("next-step-link")}
                              to={`/ppc/machining?part=${encodeURIComponent(part.id)}`}
                              title={`${machiningStep(part)} · open in inhouse - receiving`}
                            >
                              <Cog size={14} /><span>{machiningStep(part)}</span>
                            </Link>
                            <Link className="inline-flex items-center gap-1 text-small font-bold text-accent-ink hover:underline" to={`/ppc/operations?part=${encodeURIComponent(part.id)}`}><RouteIcon size={12} /> Plan operations</Link>
                          </div>
                        ) : returnProgress(part) ? (
                          <ReturnStep part={part} />
                        ) : part.ppc.route === "Vendor" && part.ppc.vendor?.orderSentAt ? (
                          <Link
                            className={tw("next-step-link")}
                            to={`/ppc/receiving?part=${encodeURIComponent(part.id)}`}
                            title="Open in Vendor - Receiving"
                          >
                            <Truck size={14} /><span>{part.ppc.vendor.deliveryStatus === "Received" ? "Received" : "Track receipt"}</span>
                          </Link>
                        ) : part.ppc.route === "Vendor" && part.ppc.vendor ? (
                          <button
                            className={tw("next-step-link")}
                            type="button"
                            onClick={() => setOpenPart(part.id)}
                            title="Open vendor sourcing"
                          >
                            <Truck size={14} /><span>{vendorSummary(part.ppc.vendor)}</span>
                          </button>
                        ) : part.rerouteRev && sheet.candidateOf(part).ppc.route === "Unassigned" ? (
                          <StatusBadge tone="amber">Rev {part.rerouteRev} · route again</StatusBadge>
                        ) : (
                          <span className={tw("muted-cell")}>
                            {sheet.candidateOf(part).ppc.route !== part.ppc.route
                              ? "Save route first"
                              : "Choose a route"}
                          </span>
                        )}
                      </td>
                      <td>
                        <StatusBadge tone={ppcStatus(part).tone}>
                          {ppcStatus(part).label}
                        </StatusBadge>
                      </td>
                      <td>{flow && effectiveDue(flow) ? dueDisplay(flow, { chip: false }) : muted}</td>
                      <td className="tabular-nums">{flow?.deliveryStatus === "Received" && flow.receivedDate ? dayLabel(flow.receivedDate) : muted}</td>
                      <td><DelayBadge days={flow ? deliveryDelay(flow) : undefined} /></td>
                      <td>
                        <QualityCell part={part} />
                      </td>
                      <td className={tw("open-col")}>
                        <RowButton part={part} onOpen={setOpenPart} />
                      </td>
                    </tr>
                  );
                }),
              ])}
            </tbody>
          </table>
          {!visible.length && (
            <div className={tw("empty-table")}>
              {ready.length ? (
                <>
                  No parts match.{" "}
                  <button
                    type="button"
                    className={tw("text-link")}
                    onClick={() => {
                      setSearch("");
                      filters.clear();
                    }}
                  >
                    Clear filters
                  </button>
                </>
              ) : awaitingDrawing ? (
                `No drawing-ready parts yet · ${awaitingDrawing} waiting for a Designer PDF`
              ) : (
                "No MFG parts yet."
              )}
            </div>
          )}
        </ScrollableTable>
        <Pagination {...paging} />
      </section>
      {showHistory && (
        <SheetHistoryPanel
          sheet="PPC"
          onJump={jumpToCell}
          onClose={() => setShowHistory(false)}
        />
      )}
      {selected && (
        <PartDrawer
          key={selected.id}
          part={selected}
          onClose={() => setOpenPart(null)}
        />
      )}
    </>
  );
}

/** Opens the part's details drawer; on phones an icon-only copy sits in the pinned Part no. cell. */
function RowButton({ part, onOpen, mobile = false }: { part: Part; onOpen: (id: string) => void; mobile?: boolean }) {
  return (
    <button
      className={tw(mobile ? "mobile-row-action" : "open-action")}
      type="button"
      data-export="skip"
      aria-label={`Open ${part.partNo} details`}
      aria-haspopup="dialog"
      title="Open part details"
      onClick={() => onOpen(part.id)}
    >
      <PanelRightOpen size={mobile ? 14 : 15} aria-hidden="true" />
      {!mobile && <span>Open</span>}
    </button>
  );
}
