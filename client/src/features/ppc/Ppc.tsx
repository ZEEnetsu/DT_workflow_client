import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";
import { I } from '../../shared/ui/icons'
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
import { useOnChange } from "../../shared/hooks/useOnChange";
import { SheetCell, SheetHeader } from "../../shared/sheet/SheetParts";
import { SheetHistoryPanel } from "../../shared/sheet/SheetHistory";
import { SheetSaveActions } from "../../shared/sheet/SheetSave";
import { SortHead, useSheetSort, type SortColumn } from "../../shared/sheet/sort";
import { splitKey, useSheet, type SheetController } from "../../shared/sheet/useSheet";
import { tw } from "../../shared/styles/classes";
import { CountTabs } from "../../shared/ui/CountTabs";
import { DrawingCell } from "../../shared/ui/DrawingCell";
import { PartCell, PART_COLUMNS } from "../../shared/ui/PartCell";
import { SheetPage } from "../../shared/ui/SheetPage";
import { GroupRow, SheetState, SheetTable, useFolds } from "../../shared/ui/SheetTable";
import { useDetailsBeside, useSideButton } from "../../shared/ui/SidePanel";
import { Delay, Nil, Note, Status } from "../../shared/ui/Status";
import { statusSignal } from "../../shared/ui/signals";
import { useAuth } from "../../state/auth";
import { useDemo } from "../../state/store";
import { dueDisplay, lockedColumns, ppcColumns } from "./columns";
import { nextStep } from "./next-step";
import { PartDrawer } from "./PartDrawer";

const ROUTES = ["Unassigned", "In-house", "Vendor"];
const PRIORITIES = ["Urgent", "High", "Normal"];
const none = <Nil />;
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
  drawing: { value: (part) => part.drawing?.name },
};

export function PpcPage() {
  const { state, refresh, loadedAt } = useDemo();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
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
  const folds = useFolds(paging.exporting || sorted);
  const groups = sorted ? [{ key: "", code: "", name: "", parts: paging.rows }] : groupPartsByAssembly(paging.rows);
  // The heading counts the whole assembly, also the parts on the next page.
  const sizeOf = useMemo(() => new Map(groupPartsByAssembly(visible).map((group) => [group.key, group.parts.length])), [visible]);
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
    rows: groups.flatMap((group) => folds.isOpen(group.key) ? group.parts : []),
    columns: [routeColumn, priorityColumn],
    allColumns: columns,
  });

  useEffect(() => {
    if (!jump) return;
    const index = visible.findIndex((part) => part.id === jump.id);
    if (index < 0) return;
    const targetPage = Math.floor(index / paging.size) + 1;
    if (paging.page !== targetPage) { paging.setPage(targetPage); return; }
    folds.open(groupPartsByAssembly([visible[index]])[0].key);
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
  // A link is followed once; the same link works again later.
  useEffect(() => { if (linked) setSearchParams((params) => { params.delete("part"); return params; }, { replace: true }); }, [linked]);

  const lastOpen = useRef(openPart);
  const openDetails = (id: string) => { setShowHistory(false); setOpenPart(id); };
  /** Details that stand beside the sheet follow the row the user works in. */
  const follow = (id: string) => { if (beside && openPart && openPart !== id) setOpenPart(id); };
  const activePart = sheet.active ? splitKey(sheet.active).partId : null;
  useOnChange([activePart], () => { if (activePart) follow(activePart); });
  if (openPart) lastOpen.current = openPart;
  useSideButton("part details", visible.length ? () => openDetails((visible.find((part) => part.id === activePart) ?? visible.find((part) => part.id === lastOpen.current) ?? visible[0]).id) : undefined);

  const showAll = () => { setTab("all"); setSearch(""); filters.clear(); };
  const jumpToCell = (id: string, field: string) => { showAll(); sort.set("", null); setJump({ id, field }); };
  const countOf = (key: PlanTab) => ready.filter(inTab[key]).length;

  return <>
    <SheetPage
      title="Production planning"
      line={awaitingDrawing > 0 && `${awaitingDrawing} more ${awaitingDrawing === 1 ? "part waits" : "parts wait"} for a drawing from the Designer`}
      more={[
        { label: "Sheet history", icon: I.history, onSelect: () => { setOpenPart(null); setShowHistory(true); } },
        { label: "Vendor directory", icon: I.users, onSelect: () => navigate("/ppc/vendors") },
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
      loadedAt={loadedAt}
      download={{ name: `Production planning ${batchFileLabel(state.machines, machineCode)}`, blocked: sheet.summary.cells ? "Save or discard your changes first" : undefined, prepareDownload: paging.prepareDownload, finishDownload: paging.finishDownload }}
    >
      <SheetTable width={1280} {...sheet.tableProps} state={!visible.length && <SheetState noun="parts" filtered={!!ready.length} onShowAll={showAll} title={awaitingDrawing ? "No parts to plan yet" : "No MFG parts yet"}>
        {awaitingDrawing ? `${awaitingDrawing} ${awaitingDrawing === 1 ? "part waits" : "parts wait"} for a drawing from the Designer. They appear here as soon as the PDF is added.` : undefined}
      </SheetState>}>
          <thead><tr>
            <SortHead sort={sort} name="part" label="Part" className="ui-part-col" columns={PART_COLUMNS} />
            <SheetHeader sheet={sheet} column={routeColumn} sort={sort} />
            <SheetHeader sheet={sheet} column={priorityColumn} sort={sort} />
            <SortHead sort={sort} name="status" label="Current status" columns={["Current status", "Quality"]} />
            <SortHead sort={sort} name="next" label="Next step" />
            <SortHead sort={sort} name="quantity" label="Per machine" className={tw("number-col")} />
            <SortHead sort={sort} name="batch" label="Batch qty" className={tw("number-col")} />
            <SortHead sort={sort} name="due" label="Delivery due" className="ui-apart" />
            <SortHead sort={sort} name="received" label="Received on" />
            <SortHead sort={sort} name="delay" label="Delay" />
            <SortHead sort={sort} name="material" label="Material" />
            <SortHead sort={sort} name="drawing" label="Drawing" />
          </tr></thead>
          <tbody>
            {groups.flatMap((group) => [
              ...(sorted || !group.parts.length ? [] : [<GroupRow key={`assembly-${group.key}`} columns={12} name={group.name} open={folds.isOpen(group.key)} onToggle={() => folds.toggle(group.key)}
                note={`${assemblyLabel(machineCode, group.code)}, ${sizeOf.get(group.key)} ${sizeOf.get(group.key) === 1 ? "part" : "parts"}`}
                exportAs={`${assemblyLabel(machineCode, group.code)} · ${group.name} · ${sizeOf.get(group.key)} ${sizeOf.get(group.key) === 1 ? "part" : "parts"}`} />]),
              ...(folds.isOpen(group.key) ? group.parts : []).map((part) => <PartRow key={part.id} {...{ part, sheet, routeColumn, priorityColumn, sorted, refresh }}
                open={openPart === part.id} onOpen={openDetails} onFollow={follow} />),
            ])}
          </tbody>
      </SheetTable>
    </SheetPage>
    <Pagination {...paging} noun="parts" selection={{
      count: sheet.selectionCount, onClear: sheet.clearSelection,
      choose: sheet.selectionColumn && { label: `Choose a ${sheet.selectionColumn.label.toLowerCase()}`, onSelect: sheet.chooseForSelection },
    }} />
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
    <td className="ui-apart">{flow && effectiveDue(flow) ? dueDisplay(flow, { chip: false }) : none}</td>
    <td className="tabular-nums">{receivedOn(flow) ? dayLabel(receivedOn(flow)!) : none}</td>
    <td><Delay days={flow ? deliveryDelay(flow) : undefined} closed={flow?.deliveryStatus === "Received"} /></td>
    <td>{part.material || none}</td>
    <td>
      <DrawingCell drawing={part.drawing} pending={state.revisions?.[part.id]?.pending} replaced={review?.replaceCount} isNew={review?.needsReview}
        onViewed={() => { void fetch(`/api/parts/${encodeURIComponent(part.id)}/drawing-review`, { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ drawingId: part.drawing?.id }) }).then((response) => { if (response.ok) return refresh(); throw new Error('Could not record the drawing review.') }).catch(() => undefined) }} />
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
  const Also = step.also?.to.startsWith("/ppc/operations") ? I.flow : I.truck;
  return <span className="pp-steps">
    {!step.to ? <button type="button" className={look} aria-haspopup="dialog" onClick={() => onOpen(part.id)}>{step.label}</button>
      : returnProgress(part) && !has("quality.returns:write") ? <span>{step.label}</span>
      : <Link className={look} to={step.to}>{step.label}</Link>}
    {step.also && <Link className="pp-also" to={step.also.to} aria-label={`${step.also.label}: ${part.partNo}`} title={step.also.label}><Also size={15} aria-hidden="true" /></Link>}
  </span>;
}
