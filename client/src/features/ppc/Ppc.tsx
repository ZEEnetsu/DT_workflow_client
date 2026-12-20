import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";
import { History, Route as RouteIcon, Truck, Users } from "lucide-react";
import { demoUsers } from "../../data/demo";
import { dayLabel, istToday } from "../../domain/days";
import { groupPartsByAssembly } from "../../domain/grouping";
import { assemblyLabel } from "../../domain/orders";
import { batchFileLabel } from "../../domain/batches";
import { orderLock, orderShort, partPriority, requiredPieces } from "../../domain/model";
import { machiningState, ppcStatus } from "../../domain/ppc-stages";
import { qualityChips, qualityStates, QUALITY_STATES, returnProgress } from "../../domain/quality";
import { deliveryDelay, effectiveDue } from "../../domain/receiving";
import type { Part, VendorFlow } from "../../domain/types";
import { useListFilters, type FilterField } from "../../shared/components/Filters";
import { Pagination, usePagination } from "../../shared/components/Pagination";
import { RevisionPendingTag } from "../../shared/components/Revision";
import { ScrollableTable } from "../../shared/components/ScrollableTable";
import { AttachmentButton } from "../../shared/components/ui";
import { useOnChange } from "../../shared/hooks/useOnChange";
import { SheetCell, SheetHeader } from "../../shared/sheet/SheetParts";
import { SheetHistoryPanel } from "../../shared/sheet/SheetHistory";
import { SheetSaveActions } from "../../shared/sheet/SheetSave";
import { SortHead, useSheetSort, type SortColumn } from "../../shared/sheet/sort";
import { splitKey, useSheet, type SheetController } from "../../shared/sheet/useSheet";
import { tw } from "../../shared/styles/classes";
import { CountTabs } from "../../shared/ui/CountTabs";
import { PartCell, PART_COLUMNS } from "../../shared/ui/PartCell";
import { SheetPage } from "../../shared/ui/SheetPage";
import { useDetailsBeside } from "../../shared/ui/SidePanel";
import { Delay, Note, Status } from "../../shared/ui/Status";
import { statusSignal } from "../../shared/ui/signals";
import { useAuth } from "../../state/auth";
import { useDemo } from "../../state/store";
import { dueDisplay, lockedColumns, ppcColumns } from "./columns";
import { nextStep } from "./next-step";
import { PartDrawer } from "./PartDrawer";

const ROUTES = ["Unassigned", "In-house", "Vendor"];
const PRIORITIES = ["Urgent", "High", "Normal"];
const none = <span className="text-muted">—</span>;
/** A vendor part's order, for the delivery columns; other routes have none. */
const vendorFlowOf = (part: Part) => part.ppc.route === "Vendor" ? part.ppc.vendor : undefined;
const receivedOn = (flow?: VendorFlow) => flow?.deliveryStatus === "Received" ? flow.receivedDate : undefined;

type PlanTab = "all" | "route" | "late" | "house" | "vendor";
/** Still out after its day: the vendor's delivery, or the raw material of an in-house part. */
function isLate(part: Part, today = istToday()) {
  if (part.ppc.route === "In-house") return machiningState(part, today).late;
  const flow = vendorFlowOf(part);
  return !!flow && flow.deliveryStatus !== "Received" && (deliveryDelay(flow, today) ?? 0) > 0;
}
const inTab: Record<PlanTab, (part: Part) => boolean> = {
  all: () => true,
  route: (part) => part.ppc.route === "Unassigned",
  late: (part) => isLate(part),
  house: (part) => part.ppc.route === "In-house",
  vendor: (part) => part.ppc.route === "Vendor",
};

const STATUS_ORDER = ["Needs route", "Material needed", "Material ordered", "Material received", "Mechanist assigned", "Choose vendors", "Awaiting quote decision", "Winner selected", "Direct order", "Ready to order", "Ordered", "Delayed", "Received", "With Quality · to inspect", "Return to confirm", "Rework · At vendor", "Rework · Delayed", "Rework back · to inspect", "All OK"];

/** Production planning filters: OR within a field, AND across fields. */
const ppcFilterFields: FilterField<Part>[] = [
  { key: "assembly", label: "Assembly", values: (part) => part.assemblyName },
  { key: "priority", label: "Priority", values: (part) => partPriority(part), order: PRIORITIES },
  { key: "route", label: "Route", values: (part) => part.ppc.route, order: ROUTES },
  // Quality included: an open return, pieces with Quality, all OK, then the route and order status.
  { key: "status", label: "Status", values: (part) => ppcStatus(part).label, order: STATUS_ORDER },
  { key: "quality", label: "Quality", values: qualityStates, order: QUALITY_STATES },
];

const sortColumns: Record<string, SortColumn<Part>> = {
  part: { value: (part) => part.partNo },
  route: { value: (part) => part.ppc.route, order: ROUTES },
  batchPriority: { value: (part) => partPriority(part), order: PRIORITIES },
  status: { value: (part) => ppcStatus(part).label, order: STATUS_ORDER },
  next: { value: (part) => nextStep(part)?.label },
  quantity: { value: (part) => part.quantity },
  batch: { value: (part) => requiredPieces(part) },
  due: { value: (part) => { const flow = vendorFlowOf(part); return flow && effectiveDue(flow); } },
  received: { value: (part) => receivedOn(vendorFlowOf(part)) },
  delay: { value: (part) => { const flow = vendorFlowOf(part); return flow && deliveryDelay(flow); } },
  material: { value: (part) => part.material },
};

export function PpcPage() {
  const { state, refresh } = useDemo();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const [tab, setTab] = useState<PlanTab>("all");
  const [search, setSearch] = useState("");
  // What stands beside the sheet: one part's details or the sheet history. A ?part= link opens its part.
  const [openPart, setOpenPart] = useState<string | null>(() => searchParams.get("part"));
  const [showHistory, setShowHistory] = useState(false);
  const [jump, setJump] = useState<{ id: string; field: string } | null>(null);
  const beside = useDetailsBeside();
  const sort = useSheetSort(sortColumns);
  const machineCode = state.selectedMachineCode;
  const mfg = state.parts.filter((part) => part.machineCode === machineCode && part.kind === "MFG");
  const ready = mfg.filter((part) => !!part.drawing);
  const awaitingDrawing = state.awaitingDrawings?.[machineCode] ?? mfg.length - ready.length;
  const searched = ready.filter((part) => inTab[tab](part) &&
    `${part.partNo} ${part.partName} ${part.assemblyName} ${part.material}`.toLowerCase().includes(search.trim().toLowerCase()));
  const filters = useListFilters(ppcFilterFields, searched);
  // Sorted by a column there are no assembly groups: the assembly stands beside the part number instead.
  const sorted = !!sort.by;
  const visible = sort.apply(filters.apply(searched));
  const paging = usePagination(visible, `${machineCode}|${tab}|${search}|${JSON.stringify(filters.selected)}|${sort.by?.key}${sort.by?.down}`);
  const groups = sorted ? [{ key: "", code: "", name: "", parts: paging.rows }] : groupPartsByAssembly(paging.rows);
  const selected = ready.find((part) => part.id === openPart);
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
    columns: [routeColumn, priorityColumn],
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
  useOnChange([machineCode], () => {
    setOpenPart(null);
    setShowHistory(false);
    setTab("all");
    filters.clear();
  });
  // A ?part= link followed while the page is open already.
  const linked = searchParams.get("part");
  useOnChange([linked], () => { if (linked) openDetails(linked); });

  const openDetails = (id: string) => { setShowHistory(false); setOpenPart(id); };
  /** Details that stand beside the sheet follow the row the user works in. */
  const follow = (id: string) => { if (beside && openPart && openPart !== id) setOpenPart(id); };
  const activePart = sheet.active ? splitKey(sheet.active).partId : null;
  useOnChange([activePart], () => { if (activePart) follow(activePart); });

  const showAll = () => { setTab("all"); setSearch(""); filters.clear(); };
  const jumpToCell = (id: string, field: string) => { showAll(); sort.set("", null); setJump({ id, field }); };
  const countOf = (key: PlanTab) => ready.filter(inTab[key]).length;

  return <>
    <SheetPage
      title="Production planning"
      line={awaitingDrawing > 0 && `${awaitingDrawing} more ${awaitingDrawing === 1 ? "part waits" : "parts wait"} for a drawing from the Designer`}
      more={[
        { label: "Sheet history", icon: History, onSelect: () => { setOpenPart(null); setShowHistory(true); } },
        { label: "Vendor directory", icon: Users, onSelect: () => navigate("/ppc/vendors") },
      ]}
      notices={closed && <Note signal={lock?.held ? "hold" : "done"}>{closed}</Note>}
      tabs={<CountTabs<PlanTab> label="Parts" value={tab} onChange={setTab} tabs={[
        { key: "all", label: "All parts", count: ready.length },
        { key: "route", label: "Needs route", count: countOf("route"), signal: "todo" },
        { key: "late", label: "Late", count: countOf("late"), signal: "problem" },
        { key: "house", label: "In-house", count: countOf("house") },
        { key: "vendor", label: "Vendor", count: countOf("vendor") },
      ]} />}
      search={{ value: search, onChange: setSearch, placeholder: "Search parts" }}
      filters={filters}
      download={{ name: `Production planning ${batchFileLabel(state.machines, machineCode)}`, blocked: sheet.summary.cells ? "Save or discard your changes first" : undefined, prepareDownload: paging.prepareDownload, finishDownload: paging.finishDownload }}
    >
      <ScrollableTable>
        <table className={`${tw("data-table")} pp-table`} {...sheet.tableProps}>
          <thead><tr>
            <SortHead sort={sort} name="part" label="Part" className="ui-part-col" columns={PART_COLUMNS} />
            <SheetHeader sheet={sheet} column={routeColumn} sort={sort} />
            <SheetHeader sheet={sheet} column={priorityColumn} sort={sort} />
            <SortHead sort={sort} name="status" label="Current status" columns={["Current status", "Quality"]} />
            <SortHead sort={sort} name="next" label="Next step" />
            <SortHead sort={sort} name="quantity" label="Per machine" className={tw("number-col")} />
            <SortHead sort={sort} name="batch" label="Batch qty" className={tw("number-col")} />
            <SortHead sort={sort} name="due" label="Delivery due" className="pp-apart" />
            <SortHead sort={sort} name="received" label="Received on" />
            <SortHead sort={sort} name="delay" label="Delay" />
            <SortHead sort={sort} name="material" label="Material" />
            <th>Drawing</th>
          </tr></thead>
          <tbody>
            {groups.flatMap((group) => [
              ...(sorted || !group.parts.length ? [] : [<tr className={tw("assembly-group-row")} key={`assembly-${group.key}`}>
                <td colSpan={12}><span className={tw("group-row-label")}>
                  <strong>{group.name}</strong>
                  <span>{assemblyLabel(machineCode, group.code)}, {group.parts.length} {group.parts.length === 1 ? "part" : "parts"}</span>
                </span></td>
              </tr>]),
              ...group.parts.map((part) => <PartRow key={part.id} {...{ part, sheet, routeColumn, priorityColumn, sorted, refresh }}
                open={openPart === part.id} onOpen={openDetails} onFollow={follow} />),
            ])}
          </tbody>
        </table>
        {!visible.length && <div className={tw("empty-table")}>
          {ready.length ? <>No parts match. <button type="button" className={tw("text-link")} onClick={showAll}>Show all parts</button></>
            : awaitingDrawing ? `No parts to plan yet. ${awaitingDrawing} ${awaitingDrawing === 1 ? "part waits" : "parts wait"} for a drawing from the Designer.`
            : "No MFG parts yet."}
        </div>}
      </ScrollableTable>
    </SheetPage>
    <Pagination {...paging} noun="parts" selected={sheet.selectionCount} />
    <SheetSaveActions sheet={sheet} />
    {showHistory && <SheetHistoryPanel sheet="PPC" onJump={jumpToCell} onClose={() => setShowHistory(false)} />}
    {selected && <PartDrawer key={selected.id} part={selected} onClose={() => setOpenPart(null)} />}
  </>;
}

function PartRow({ part, sheet, routeColumn, priorityColumn, sorted, open, onOpen, onFollow, refresh }: {
  part: Part; sheet: SheetController; routeColumn: Parameters<typeof SheetCell>[0]["column"]; priorityColumn: Parameters<typeof SheetCell>[0]["column"]
  sorted: boolean; open: boolean; onOpen: (id: string) => void; onFollow: (id: string) => void; refresh: () => Promise<unknown> | unknown
}) {
  const { state } = useDemo();
  const flow = vendorFlowOf(part);
  const status = ppcStatus(part);
  const review = state.drawingReview?.[part.id];
  const replaced = review?.replaceCount ?? 0;
  const pending = state.revisions?.[part.id]?.pending;
  return <tr className={tw(`part-row ${open ? "selected-row" : ""}`)} data-selected={open ? "true" : "false"} onClick={() => onFollow(part.id)}>
    <td className="ui-part-col"><PartCell part={part} assembly={sorted} onOpen={() => onOpen(part.id)} /></td>
    <SheetCell sheet={sheet} part={part} column={routeColumn} />
    <SheetCell sheet={sheet} part={part} column={priorityColumn} />
    <td>
      <span data-export-part="Current status"><Status signal={statusSignal(status.label, status.tone)} note={qualityNote(part)}>{status.label}</Status></span>
      <span hidden data-export-part="Quality">{qualityText(part)}</span>
    </td>
    <td><NextStepCell part={part} changed={sheet.candidateOf(part).ppc.route !== part.ppc.route} onOpen={onOpen} /></td>
    <td className={tw("number-col quantity-cell")}>{part.quantity}</td>
    <td className={tw("number-col quantity-cell")}>{requiredPieces(part)}</td>
    <td className="pp-apart">{flow && effectiveDue(flow) ? dueDisplay(flow, { chip: false }) : none}</td>
    <td className="tabular-nums">{receivedOn(flow) ? dayLabel(receivedOn(flow)!) : none}</td>
    <td><Delay days={flow ? deliveryDelay(flow) : undefined} closed={flow?.deliveryStatus === "Received"} /></td>
    <td>{part.material || none}</td>
    <td>
      <span className="ui-file" data-new={review?.needsReview || undefined}>
        <AttachmentButton
          attachment={part.drawing}
          label="View PDF"
          onViewed={() => { void fetch(`/api/parts/${encodeURIComponent(part.id)}/drawing-review`, { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ drawingId: part.drawing?.id }) }).then((response) => { if (response.ok) return refresh(); throw new Error('Could not record the drawing review.') }).catch(() => undefined) }}
        />
        {review?.needsReview && <i role="img" aria-label="Not viewed since the last change" title="Not viewed since the last change" data-export="skip" />}
      </span>
      {(!!part.drawing?.rev || pending || replaced > 0) && <small className="pp-file-note">
        {!!part.drawing?.rev && <span>Rev {part.drawing.rev}</span>}
        <RevisionPendingTag pending={pending} />
        {replaced > 0 && <span>Replaced {replaced === 1 ? "once" : `${replaced} times`}</span>}
      </small>}
    </td>
  </tr>;
}

/** The pieces behind the status: how many are OK and what is open, or what the order is short of. */
function qualityNote(part: Part) {
  const ledger = part.quality?.ledger;
  const short = orderShort(part);
  if (!ledger) return short > 0 && <span data-export="skip" title="The order now needs more pieces than the purchase order asked for; re-order them once it is received.">Short {short}, re-order once received</span>;
  if (ledger.ok >= ledger.required) return undefined;
  // The status already says that pieces wait for inspection.
  const inspecting = ppcStatus(part).label.endsWith("to inspect");
  const rest = qualityChips(ledger).slice(1).map((chip) => chip.label).filter((label) => !inspecting || !label.startsWith("To inspect"));
  return <span data-export="skip" title={rest.join(", ") || undefined}>{ledger.ok} of {ledger.required} OK{rest.length > 0 && `, ${rest[0].toLowerCase()}`}{rest.length > 1 && ` +${rest.length - 1}`}</span>;
}

/** The Quality column of the Excel file. */
function qualityText(part: Part) {
  const ledger = part.quality?.ledger;
  if (!ledger) { const short = orderShort(part); return short > 0 ? `Short ${short} · re-order once received` : "—"; }
  const [ok, ...open] = qualityChips(ledger).map((chip) => chip.label);
  const back = returnProgress(part)?.chip;
  // The return says more than its own count: "Rework 2 · Delayed" instead of "Rework 2".
  return [ok, ...(back ? [back] : []), ...open.filter((label) => !back?.startsWith(label.replace(/ \d+$/, "")))].join(" · ");
}

function NextStepCell({ part, changed, onOpen }: { part: Part; changed: boolean; onOpen: (id: string) => void }) {
  const { has } = useAuth();
  const step = nextStep(part);
  if (changed) return <span className="text-muted">Save the route first</span>;
  if (!step) return part.rerouteRev ? <span className="pp-again">Rev {part.rerouteRev}, route again</span> : none;
  const look = `pp-next${step.act ? " pp-next-act" : ""}`;
  const Also = step.also?.to.startsWith("/ppc/operations") ? RouteIcon : Truck;
  return <span className="pp-steps">
    {!step.to ? <button type="button" className={look} aria-haspopup="dialog" onClick={() => onOpen(part.id)}>{step.label}</button>
      : returnProgress(part) && !has("quality.returns:write") ? <span>{step.label}</span>
      : <Link className={look} to={step.to}>{step.label}</Link>}
    {step.also && <Link className="pp-also" to={step.also.to} aria-label={`${step.also.label}: ${part.partNo}`} title={step.also.label}><Also size={15} aria-hidden="true" /></Link>}
  </span>;
}
