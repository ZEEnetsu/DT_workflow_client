import { PartHistory } from '../../shared/components/HistoryChange';
import { orderReadOnly, requiredPieces } from "../../domain/model";
import { EmailHistory } from '../../shared/components/EmailRecordCard';
import { tw } from "../../shared/styles/classes";
import { emailPartIds } from '../../domain/mail';
import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router";
import {
  ArrowUpRight,
  BadgeCheck,
  ClipboardList,
  Cog,
  Factory,
  FileText,
  History,
  Mail,
  Pencil,
  RotateCcw,
  Truck,
  Users,
  X,
} from "lucide-react";
import { demoUsers } from "../../data/demo";
import { istToday } from "../../domain/days";
import { groupPartsByAssembly } from "../../domain/grouping";
import { assemblyLabel, orderLabel } from "../../domain/orders";
import { machiningState, ppcStatus } from "../../domain/ppc-stages";
import {
  isDirect,
  unsentVendors,
  winningQuote,
} from "../../domain/model";
import { ScrollableTable } from "../../shared/components/ScrollableTable";
import { ListHeader } from "../../shared/components/ListHeader";
import { useListFilters, type FilterField } from "../../shared/components/Filters";
import {
  SelectionHint,
  SheetCell,
  SheetFooter,
  SheetHeader,
} from "../../shared/sheet/SheetParts";
import { SheetHistoryPanel } from "../../shared/sheet/SheetHistory";
import { useSheet } from "../../shared/sheet/useSheet";
import { useAuth } from "../../state/auth";
import { useDemo } from "../../state/store";
import { lockedColumns, ppcColumns } from "./columns";
import { ReasonHint } from "./ReasonHint";
import { pcs, qualityStates, QUALITY_STATES, RETURN_TABS, returnBoard, returnProgress, sumSegments } from "../../domain/quality";
import { QualityCell } from "./QualityCell";
import { PieceStack } from "../quality/PieceBar";
import { InspectorStamp } from "./ReturnCard";
import { ReorderBadge } from "./ReorderBadge";
import { useCancelRequest } from "./CancelRequest";
import type { ArchivedOrder, Part, PieceLedger, VendorFlow } from "../../domain/types";
import {
  AttachmentButton,
  money,
  PageHeading,
  PartPreview,
  PriorityBadge,
  SearchBox,
  shortDate,
  StatCard,
  StatusBadge,
} from "../../shared/components/ui";

type Panel = { kind: "part"; id: string } | { kind: "history" } | null;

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

/** What In-house machining asks next for this part. */
function machiningStep(part: Part): string {
  const state = machiningState(part, istToday());
  if (state.late) return "Chase late material";
  if (state.toOrder) return "Order material";
  if (state.awaiting) return "Awaiting material";
  if (state.readyToAssign) return "Assign a machinist";
  return `With ${part.ppc.material?.assignedMachinist}`;
}

/** Production planning filters: OR within a field, AND across fields. */
const ppcFilterFields: FilterField<Part>[] = [
  { key: "assembly", label: "Assembly", values: (part) => part.assemblyName },
  { key: "priority", label: "Priority", values: (part) => part.priority, order: ["Urgent", "High", "Normal"] },
  { key: "route", label: "Route", values: (part) => part.ppc.route, order: ["Unassigned", "In-house", "Vendor"] },
  // Quality included: an open return, pieces with Quality, all OK, then the route and order status.
  { key: "status", label: "Status", values: (part) => ppcStatus(part).label, order: ["Needs route", "Material needed", "Material ordered", "Ready to assign", "Mechanist assigned", "Choose vendors", "Awaiting quote decision", "Winner selected", "Direct order", "Ready to order", "Ordered", "Delayed", "Received", "With Quality · to inspect", "Return to confirm", "Rework · At vendor", "Rework · Delayed", "Rework back · to inspect", "All OK"] },
  { key: "quality", label: "Quality", values: qualityStates, order: QUALITY_STATES },
];

export function PpcPage() {
  const { state } = useDemo();
  const [searchParams] = useSearchParams();
  const [search, setSearch] = useState("");
  const [panel, setPanel] = useState<Panel>(() =>
    searchParams.get("part")
      ? { kind: "part", id: searchParams.get("part")! }
      : null,
  );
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
  const selectedId = panel?.kind === "part" ? panel.id : null;
  const selected = ready.find((part) => part.id === selectedId);
  const groups = groupPartsByAssembly(visible);
  // A completed order's planning is read-only.
  const closed = orderReadOnly(state.machines, machineCode);
  const columns = useMemo(() => lockedColumns(ppcColumns(state.machinists ?? []), closed), [state.machinists, closed]);
  // Planning edits the route only; Receiving and In-house machining edit the rest of the same PPC sheet.
  const routeColumn = columns[0];
  const sheet = useSheet({
    sheet: "PPC",
    user: demoUsers.ppc,
    rows: groups.flatMap((group) => group.parts),
    columns: [routeColumn],
    allColumns: columns,
  });
  const toggleRow = (id: string) =>
    setPanel(selectedId === id ? null : { kind: "part", id });
  // Close the panel on a machine switch, but keep one opened by a ?part= link on first load.
  const shownMachine = useRef(machineCode);
  useEffect(() => {
    if (shownMachine.current === machineCode) return;
    shownMachine.current = machineCode;
    setPanel(null);
    filters.clear();
  }, [machineCode]);
  useEffect(() => {
    if (!panel) return;
    const frame = requestAnimationFrame(() =>
      document
        .querySelector("[data-row-editor]")
        ?.scrollIntoView({ behavior: "smooth", block: "start" }),
    );
    return () => cancelAnimationFrame(frame);
  }, [panel]);

  const jumpToCell = (partId: string, field: string) => {
    setSearch("");
    filters.clear();
    sheet.revealCell(partId, field);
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
          search={<SearchBox value={search} onChange={setSearch} />}
          filters={filters}
          actions={
            <button
              className={tw("button button-secondary toolbar-button")}
              type="button"
              aria-pressed={panel?.kind === "history"}
              onClick={() =>
                setPanel(panel?.kind === "history" ? null : { kind: "history" })
              }
            >
              <History size={16} /> Sheet history
            </button>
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
              {closed && <StatusBadge tone="neutral">{closed}</StatusBadge>}
            </>
          }
        />
        <ScrollableTable>
          <table className={tw("data-table ppc-table")} {...sheet.tableProps}>
            <thead>
              <tr>
                <th className={tw("sticky-col sticky-head")}>Part no.</th>
                <th>Preview</th>
                <th>Part name</th>
                <th>Assembly</th>
                <th>Priority</th>
                <th className={tw("number-col")}>Qty</th>
                <th className={tw("number-col")}>Batch qty</th>
                <th>Material</th>
                <th>Drawing</th>
                <SheetHeader sheet={sheet} column={routeColumn} />
                <th>Next step</th>
                <th>Current status</th>
                <th>Quality</th>
                <th className={tw("action-col")}>Action</th>
              </tr>
            </thead>
            <tbody>
              {groups.flatMap((group) => [
                <tr
                  className={tw("assembly-group-row")}
                  key={`assembly-${group.key}`}
                >
                  <td colSpan={14}>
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
                  const open = selectedId === part.id;
                  return (
                    <tr
                      className={tw(`part-row ${open ? "selected-row" : ""}`)}
                      data-selected={open ? "true" : "false"}
                      key={part.id}
                    >
                      <td className={tw("sticky-col sticky-body")}>
                        <span className={tw("part-code")}>{part.partNo}</span>
                        <RowButton
                          part={part}
                          open={open}
                          onToggle={toggleRow}
                          mobile
                        />
                      </td>
                      <td>
                        <PartPreview part={part} />
                      </td>
                      <td>
                        <strong className={tw("part-name")}>
                          {part.partName}
                        </strong>
                      </td>
                      <td>{part.assemblyName}</td>
                      <td>
                        <PriorityBadge priority={part.priority} />
                      </td>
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
                        />
                      </td>
                      <SheetCell
                        sheet={sheet}
                        part={part}
                        column={routeColumn}
                      />
                      <td>
                        {part.ppc.route === "In-house" ? (
                          <Link
                            className={tw("next-step-link")}
                            to={`/ppc/machining?part=${encodeURIComponent(part.id)}`}
                            title={`${machiningStep(part)} · open in In-house machining`}
                          >
                            <Cog size={14} /><span>{machiningStep(part)}</span>
                          </Link>
                        ) : returnProgress(part) ? (
                          <ReturnStep part={part} />
                        ) : part.ppc.route === "Vendor" && part.ppc.vendor?.orderSentAt ? (
                          <Link
                            className={tw("next-step-link")}
                            to={`/ppc/receiving?part=${encodeURIComponent(part.id)}`}
                            title="Open in Receiving"
                          >
                            <Truck size={14} /><span>{part.ppc.vendor.deliveryStatus === "Received" ? "Received" : "Track receipt"}</span>
                          </Link>
                        ) : part.ppc.route === "Vendor" && part.ppc.vendor ? (
                          <button
                            className={tw("next-step-link")}
                            type="button"
                            onClick={() =>
                              setPanel({ kind: "part", id: part.id })
                            }
                            title="Open vendor sourcing"
                          >
                            <Truck size={14} /><span>{vendorSummary(part.ppc.vendor)}</span>
                          </button>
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
                      <td>
                        <QualityCell part={part} />
                      </td>
                      <td className={tw("action-col")}>
                        <RowButton
                          part={part}
                          open={open}
                          onToggle={toggleRow}
                        />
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
        <ReasonHint sheet={sheet} />
        <SheetFooter sheet={sheet} />
      </section>
      {panel?.kind === "history" && (
        <SheetHistoryPanel
          sheet="PPC"
          onJump={jumpToCell}
          onClose={() => setPanel(null)}
        />
      )}
      {selected && (
        <PpcRowPanel
          key={selected.id}
          part={selected}
          onClose={() => setPanel(null)}
        />
      )}
    </>
  );
}

function RowButton({
  part,
  open,
  onToggle,
  mobile = false,
}: {
  part: Part;
  open: boolean;
  onToggle: (id: string) => void;
  mobile?: boolean;
}) {
  return (
    <button
      className={tw(mobile ? "mobile-row-action" : "table-action")}
      type="button"
      aria-label={`${open ? "Close" : "Open"} ${part.partNo} row`}
      title={open ? "Close row" : "Open row"}
      aria-expanded={open}
      onClick={() => onToggle(part.id)}
    >
      {open ? (
        <X size={mobile ? 14 : 15} />
      ) : (
        <Pencil size={mobile ? 14 : 15} />
      )}
    </button>
  );
}

/** Row workspace: vendor sourcing summary with links to Get quotation, Purchase orders and Receiving, emails and part history. */
function PpcRowPanel({ part, onClose }: { part: Part; onClose: () => void }) {
  const { state } = useDemo();
  const flow = part.ppc.vendor;
  const emailLog = state.emails.filter((email) => emailPartIds(email).includes(part.id));
  const vendorName = (code: string) =>
    state.vendors.find((vendor) => vendor.code === code)?.name ?? code;
  const cancelRequest = useCancelRequest(part, vendorName(flow?.winningVendorCode ?? ""));

  return (
    <section
      className={tw("surface editor-surface")}
      data-row-editor
      aria-label={`PPC row ${part.partNo}`}
    >
      <div className={tw("editor-header")}>
        <div>
          <div className={tw("section-kicker")}>PPC / ROW WORKSPACE</div>
          <h2>
            {part.partNo} <span>· {part.partName}</span>
          </h2>
          <p>
            {part.assemblyName} · {requiredPieces(part)} required{(part.units ?? 1) > 1 ? ` (${part.quantity} × ${part.units} machines)` : ''} · {part.material}
          </p>
        </div>
        <button
          className={tw("icon-button")}
          type="button"
          aria-label="Close row"
          onClick={onClose}
        >
          <X size={18} />
        </button>
      </div>

      {part.ppc.route === "Vendor" && flow && (
        <div className={tw("flow-section")}>
          <div className={tw("flow-heading")}>
            <div className={tw("flow-icon purple")}>
              <Truck size={19} />
            </div>
            <div>
              <h3>Vendor sourcing</h3>
            </div>
            <ReorderBadge part={part} />
            <StatusBadge tone={flow.orderSentAt ? "green" : "purple"}>
              {vendorSummary(flow)}
            </StatusBadge>
          </div>
          <div className={tw("subsection-title")}>
            <span>{flow.selectedVendorCodes.length}</span>
            <div>
              <h4>{isDirect(flow) ? "Direct order" : "Chosen vendors"}</h4>
              {!isDirect(flow) && (
                <p>
                  {Object.keys(flow.rfqSentTo ?? {}).length} of{" "}
                  {flow.selectedVendorCodes.length} have received the RFQ
                </p>
              )}
            </div>
          </div>
          {flow.selectedVendorCodes.length ? (
            <div className={tw("quote-list")}>
              {flow.selectedVendorCodes.map((code) => {
                const quote = flow.quotes.find(
                  (item) => item.vendorCode === code,
                );
                const sentAt = flow.rfqSentTo?.[code];
                return (
                  <div
                    className={tw(
                      `quote-row ${flow.winningVendorCode === code ? "winner" : ""}`,
                    )}
                    key={code}
                  >
                    <StatusBadge
                      tone={
                        flow.winningVendorCode === code
                          ? "green"
                          : sentAt
                            ? "blue"
                            : "amber"
                      }
                    >
                      {flow.winningVendorCode === code
                        ? "Winner"
                        : sentAt
                          ? "RFQ sent"
                          : "Not sent"}
                    </StatusBadge>
                    <div className={tw("quote-vendor")}>
                      <strong>{vendorName(code)}</strong>
                      <small>{code}</small>
                    </div>
                    <span className={tw("part-name")}>
                      {quote?.price ? money(quote.price) : "No price yet"}
                    </span>
                    <span className={tw("field-hint")}>
                      {sentAt ? `RFQ sent ${shortDate(sentAt)}` : "RFQ not sent yet"}
                    </span>
                  </div>
                );
              })}
            </div>
          ) : (
            <p className={tw("save-first")}>No vendors chosen yet.</p>
          )}
          {cancelRequest.note}
          <div className={tw("order-strip")}>
            <div>
              <strong>
                {flow.orderSentAt
                  ? `Order sent to ${vendorName(flow.winningVendorCode ?? "")} on ${shortDate(flow.orderSentAt)}`
                  : flow.winningVendorCode
                    ? `Winner: ${vendorName(flow.winningVendorCode)}`
                    : "No winning quotation yet"}
              </strong>
              {!flow.orderSentAt && flow.winningVendorCode && (
                <span>{money(winningQuote(flow)?.price)}</span>
              )}
            </div>
            <Link
              className={tw("button button-secondary")}
              to="/ppc/quotations"
            >
              Get quotation <ArrowUpRight size={15} />
            </Link>
            <Link className={tw(`button ${flow.orderSentAt ? "button-secondary" : "button-primary"}`)} to="/ppc/orders">
              Purchase orders <ArrowUpRight size={15} />
            </Link>
            {flow.orderSentAt && (
              <Link className={tw("button button-primary")} to={`/ppc/receiving?part=${encodeURIComponent(part.id)}`}>
                Receiving <ArrowUpRight size={15} />
              </Link>
            )}
            {cancelRequest.button}
          </div>
          {cancelRequest.dialog}
        </div>
      )}

      {/* The server sends a ledger only once pieces reached Quality: a withdrawn delivery is no inspection. */}
      {part.quality?.ledger && (
        <InspectionSummary
          part={part}
          ledger={part.quality.ledger}
          onReturnsPage={state.machines.some(
            (machine) => machine.code === part.machineCode && machine.status === "Active",
          )}
        />
      )}
      {!!part.ppc.vendorHistory?.length && (
        <EarlierOrders part={part} vendorName={vendorName} />
      )}

      {!!emailLog.length && (
        <div className={tw("sent-block")}>
          <div className={tw("section-label")}>
            <Mail size={15} /> Email history{" "}
            <span className={tw("count-chip")}>{emailLog.length}</span>
          </div>
          <EmailHistory emails={emailLog} vendorName={vendorName} />
        </div>
      )}
      <PartHistory state={state} part={part} />
    </section>
  );
}

/** Where the part's pieces stand with Quality, the latest verdict, and the way to Quality returns. */
function InspectionSummary({
  part,
  ledger,
  onReturnsPage,
}: {
  part: Part;
  ledger: PieceLedger;
  onReturnsPage: boolean;
}) {
  const latest = (part.quality?.lots ?? [])
    .filter((lot) => !lot.voidedAt && lot.verdict)
    .sort((a, b) => b.round - a.round)[0];
  const reorder = ledger.reordered + Math.max(0, ledger.shortfall);
  // Every open item, PPC's own step first.
  const open = [
    { count: ledger.reworkToConfirm + ledger.rejectToConfirm, text: "returned by Quality to confirm" },
    { count: ledger.atVendor, text: "at the vendor for rework" },
    { count: reorder, text: "to re-order" },
    { count: ledger.awaiting, text: "waiting for inspection" },
  ].filter((item) => item.count > 0);
  // The link opens the first Quality returns tab that lists the part; pieces awaiting a first inspection are on none.
  const board = returnBoard([part]);
  const tab = onReturnsPage ? RETURN_TABS.find((key) => board[key].length > 0) : undefined;

  return (
    <div className={tw("flow-section")}>
      <div className={tw("flow-heading")}>
        <div className={tw("flow-icon green")}>
          <BadgeCheck size={19} />
        </div>
        <div>
          <h3>Inspection</h3>
        </div>
        <StatusBadge tone={ledger.ok >= ledger.required ? "green" : "neutral"}>
          OK {Math.max(0, Math.min(ledger.ok, ledger.required))}/{ledger.required}
        </StatusBadge>
      </div>
      <div className={tw("qr-panel-body")}>
        <PieceStack totals={sumSegments([{ ledger }])} size="lg" />
        {latest?.verdict && <InspectorStamp verdict={latest.verdict} />}
        <div className={tw("order-strip")}>
          <div>
            <strong>
              {open.length
                ? open.map((item) => `${pcs(item.count)} ${item.text}`).join(" · ")
                : "No returns open"}
            </strong>
          </div>
          {tab && (
            <Link
              className={tw("button button-secondary")}
              to={`/ppc/quality-returns?tab=${tab}&q=${encodeURIComponent(part.partNo)}`}
            >
              Quality returns <ArrowUpRight size={15} />
            </Link>
          )}
        </div>
      </div>
    </div>
  );
}

/** What the Director cancelled, as one line under the vendor: the PO, the chosen vendor before its PO, or one RFQ. */
const cancelledWhat = (order: ArchivedOrder) =>
  order.cancellation?.kind === "PO" ? `${order.flow.poNumber ?? "Purchase order"} cancelled`
    : order.cancellation?.kind === "Winner" ? "Choice cancelled before the PO"
    : "RFQ withdrawn";

/** Orders a re-order replaced or the Director cancelled, kept for history: vendor and PO, pieces, when and why. */
function EarlierOrders({
  part,
  vendorName,
}: {
  part: Part;
  vendorName: (code: string) => string;
}) {
  const history = [...(part.ppc.vendorHistory ?? [])].reverse();
  return (
    <div className={tw("flow-section")}>
      <div className={tw("flow-heading")}>
        <div className={tw("flow-icon purple")}>
          <History size={19} />
        </div>
        <div>
          <h3>Earlier orders</h3>
        </div>
        <span className={tw("count-chip")}>{history.length}</span>
      </div>
      <ol className={tw("qr-history")}>
        {history.map((order, index) => (
          <li
            key={`${order.flow.poNumber ?? order.archivedAt}-${index}`}
            className={tw("qr-history-row")}
          >
            <div>
              <strong>
                {order.cancellation
                  ? vendorName(order.cancellation.vendorCode)
                  : order.flow.winningVendorCode
                    ? vendorName(order.flow.winningVendorCode)
                    : "No vendor"}
              </strong>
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
            <StatusBadge tone={order.reason === "Shortfall" ? "amber" : "red"}>
              {order.reason}
            </StatusBadge>
            {order.cancellation && (
              <p className="col-span-full m-0 text-[11.5px] text-muted">
                Reason: <span className="text-ink-soft">{order.cancellation.reason}</span>
              </p>
            )}
          </li>
        ))}
      </ol>
    </div>
  );
}
