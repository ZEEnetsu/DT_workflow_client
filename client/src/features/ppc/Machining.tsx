import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { I } from '../../shared/ui/icons'
import { demoUsers } from "../../data/demo";
import { istToday } from "../../domain/days";
import { groupPartsByAssembly } from "../../domain/grouping";
import { assemblyLabel } from "../../domain/orders";
import { batchFileLabel } from "../../domain/batches";
import { orderLock, partPriority, partStatus, requiredPieces } from "../../domain/model";
import { inMachiningTab, isMachiningRow, MACHINING_TAB_LABEL, MACHINING_TABS, machiningState, ppcParts, type MachiningTab } from "../../domain/ppc-stages";
import type { Part } from "../../domain/types";
import { useListFilters, type FilterField } from "../../shared/components/Filters";
import { Pagination, usePagination } from "../../shared/components/Pagination";
import { PriorityBadge } from "../../shared/components/ui";
import { useOnChange } from "../../shared/hooks/useOnChange";
import { columnSort, SheetCell, SheetHeader } from "../../shared/sheet/SheetParts";
import { SortHead, useSheetSort } from "../../shared/sheet/sort";
import { qualityStates, QUALITY_STATES } from "../../domain/quality";
import { SheetSaveActions } from "../../shared/sheet/SheetSave";
import { SheetHistoryPanel } from "../../shared/sheet/SheetHistory";
import { splitKey, useSheet } from "../../shared/sheet/useSheet";
import { tw } from "../../shared/styles/classes";
import { useDemo } from "../../state/store";
import { lockedColumns, ppcColumns } from "./columns";
import { PartDrawer } from "./PartDrawer";
import { QualityCell } from "./QualityCell";
import { partSorts } from "./part-sorts";
import { DueChip } from "./stage-ui";
import { CountTabs } from "../../shared/ui/CountTabs";
import { DrawingCell } from "../../shared/ui/DrawingCell";
import { PartCell } from "../../shared/ui/PartCell";
import { SheetPage } from "../../shared/ui/SheetPage";
import { GroupRow, SheetState, SheetTable, useFolds } from "../../shared/ui/SheetTable";
import { useDetailsBeside, useSideButton } from "../../shared/ui/SidePanel";
import { Nil, Note, Status, type Signal } from "../../shared/ui/Status";
import { statusSignal } from "../../shared/ui/signals";

const TAB_SIGNAL: Partial<Record<MachiningTab, Signal>> = { order: "todo", late: "problem" };
/** The material columns PPC edits here, in the order they stand: where it is first, then when and from whom. */
const MATERIAL_COLUMNS = ["material.status", "material.expectedDate", "material.orderDate", "material.supplier", "material.price"];
const COLUMNS = 13;

const fields: FilterField<Part>[] = [
  { key: "assembly", label: "Assembly", values: (part) => part.assemblyName },
  { key: "status", label: "Material status", values: (part) => part.ppc.material?.status, order: ["Needed", "Ordered", "Received"] },
  { key: "priority", label: "Priority", values: (part) => partPriority(part), order: ["Urgent", "High", "Normal"] },
];

/**
 * Receive stage, in-house side: the selected order's in-house parts with their raw material on the shared PPC sheet.
 * Late material follows the server's reminder rule.
 */
export function MachiningPage() {
  const { state, loadedAt } = useDemo();
  const [params] = useSearchParams();
  const focusId = params.get("part");
  const focusedPage = useRef<string | null>(null);
  const machineCode = state.selectedMachineCode;
  const today = istToday();
  const rows = ppcParts(state.parts, machineCode).filter(isMachiningRow);
  const stateOf = (part: Part) => machiningState(part, today);
  const [tab, setTab] = useState<MachiningTab>("all");
  const [search, setSearch] = useState("");
  const [history, setHistory] = useState(false);
  const [openPart, setOpenPart] = useState<string | null>(null);
  const [jump, setJump] = useState<{ id: string; field: string } | null>(null);
  const beside = useDetailsBeside();
  const query = search.trim().toLowerCase();
  const searched = rows.filter((part) => !query || `${part.partNo} ${part.partName} ${part.assemblyName} ${part.material} ${part.ppc.material?.supplier ?? ""}`.toLowerCase().includes(query));
  const filters = useListFilters(fields, searched);
  const base = filters.apply(searched);
  const counts = Object.fromEntries(MACHINING_TABS.map((key) => [key, base.filter((part) => inMachiningTab(stateOf(part), key)).length])) as Record<MachiningTab, number>;
  // A completed order's machining is read-only.
  const lock = orderLock(state.machines, machineCode);
  const closed = lock?.reason ?? null;
  const columns = useMemo(() => lockedColumns(ppcColumns(), closed), [closed]);
  const materialColumns = useMemo(() => MATERIAL_COLUMNS.map((key) => columns.find((column) => column.key === key)!), [columns]);
  // Every column sorts. Sorted, the sheet is one list without assembly headings; the Part cell names the assembly.
  const sort = useSheetSort<Part>({
    ...partSorts(),
    status: { value: (part) => stateOf(part).late ? "Material late" : partStatus(part) },
    ...Object.fromEntries(materialColumns.map((column) => [column.key, columnSort(column, column.key === "material.status" ? ["Needed", "Ordered", "Received"] : undefined)])),
    quality: { value: (part) => qualityStates(part)[0], order: QUALITY_STATES },
  });
  const sorted = !!sort.by;
  const shown = sort.apply(base.filter((part) => inMachiningTab(stateOf(part), tab)));
  const paging = usePagination(shown, `${machineCode}|${tab}|${search}|${JSON.stringify(filters.selected)}|${JSON.stringify(sort.by)}`);
  useEffect(() => {
    if (!focusId || focusedPage.current === `${machineCode}:${focusId}`) return;
    const index = shown.findIndex((part) => part.id === focusId);
    if (index < 0) return;
    focusedPage.current = `${machineCode}:${focusId}`;
    paging.setPage(Math.floor(index / paging.size) + 1);
  }, [focusId, machineCode, shown, paging.size]);
  const folds = useFolds(paging.exporting || sorted);
  const groups = sorted ? [{ key: "", code: "", name: "", parts: paging.rows }] : groupPartsByAssembly(paging.rows);
  // The heading counts the whole assembly, also the parts on the next page.
  const sizeOf = useMemo(() => new Map(groupPartsByAssembly(shown).map((group) => [group.key, group.parts.length])), [shown]);

  const sheet = useSheet({ sheet: "PPC", user: demoUsers.ppc, rows: groups.flatMap((group) => folds.isOpen(group.key) ? group.parts : []), columns: materialColumns, allColumns: columns });
  useEffect(() => {
    if (!jump) return;
    const index = shown.findIndex((part) => part.id === jump.id);
    if (index < 0) return;
    const targetPage = Math.floor(index / paging.size) + 1;
    if (paging.page !== targetPage) { paging.setPage(targetPage); return; }
    folds.open(groupPartsByAssembly([shown[index]])[0].key);
    sheet.revealCell(jump.id, jump.field);
    setJump(null);
  }, [jump, shown, paging.page, paging.size]);

  useEffect(() => {
    if (!focusId) return;
    const frame = requestAnimationFrame(() => document.querySelector(`[data-part-row=${JSON.stringify(focusId)}]`)?.scrollIntoView?.({ block: "center" }));
    return () => cancelAnimationFrame(frame);
  }, [focusId, paging.page]);

  // The part's details: a press on its name opens them; beside the sheet they follow the row in use.
  const selected = rows.find((part) => part.id === openPart);
  const lastOpen = useRef(openPart);
  if (openPart) lastOpen.current = openPart;
  const openDetails = (id: string) => { setHistory(false); setOpenPart(id); };
  const follow = (id: string) => { if (beside && openPart && openPart !== id) setOpenPart(id); };
  const activePart = sheet.active ? splitKey(sheet.active).partId : null;
  useOnChange([activePart], () => { if (activePart) follow(activePart); });
  useOnChange([machineCode], () => { setOpenPart(null); setHistory(false); });
  useSideButton("part details", shown.length ? () => openDetails((shown.find((part) => part.id === activePart) ?? shown.find((part) => part.id === lastOpen.current) ?? shown[0]).id) : undefined);
  const showAll = () => { setSearch(""); filters.clear(); setTab("all"); };

  return <>
    <SheetPage
      title="In-house - Receiving"
      notices={closed && <Note signal={lock?.held ? "hold" : "done"}>{closed}</Note>}
      tabs={<CountTabs label="In-house queues" tabs={MACHINING_TABS.map((key) => ({ key, label: MACHINING_TAB_LABEL[key], count: counts[key], signal: TAB_SIGNAL[key] }))} value={tab} onChange={setTab} />}
      search={{ value: search, onChange: setSearch, placeholder: "Search part or supplier" }}
      filters={filters}
      download={{ name: `inhouse - receiving ${batchFileLabel(state.machines, machineCode)}`, blocked: sheet.summary.cells ? "Save or discard your changes first" : undefined, prepareDownload: paging.prepareDownload, finishDownload: paging.finishDownload }}
      more={[{ label: "Sheet history", icon: I.history, onSelect: () => { setOpenPart(null); setHistory(true); } }]}
      loadedAt={loadedAt}
    >
      <SheetTable width={1500} {...sheet.tableProps} state={!groups.length && <SheetState noun="parts" filtered={rows.length > 0} onShowAll={showAll} title="No in-house parts on this order">
        Route parts in-house on <Link className="ui-link" to="/ppc">Production planning</Link>.
      </SheetState>}>
        <thead><tr>
          <SortHead sort={sort} name="part" label="Part" className="ui-part-col" columns={["Part no.", "Preview", "Part name"]} />
          <SortHead sort={sort} name="status" label="Status" />
          {materialColumns.map((column) => <SheetHeader key={column.key} sheet={sheet} column={column} sort={sort} />)}
          <SortHead sort={sort} name="material" label="Material" />
          <SortHead sort={sort} name="quality" label="Quality" />
          <SortHead sort={sort} name="priority" label="Priority" />
          <SortHead sort={sort} name="quantity" label="Qty" className="ui-num" />
          <SortHead sort={sort} name="batch" label="Batch qty" className="ui-num" />
          <SortHead sort={sort} name="drawing" label="Drawing" />
        </tr></thead>
        <tbody>{groups.flatMap((group) => [
          ...sorted ? [] : [<GroupRow key={`assembly-${group.key}`} columns={COLUMNS} name={group.name} open={folds.isOpen(group.key)} onToggle={() => folds.toggle(group.key)}
            note={`${assemblyLabel(machineCode, group.code)}, ${sizeOf.get(group.key)} ${sizeOf.get(group.key) === 1 ? "part" : "parts"}`}
            exportAs={`${assemblyLabel(machineCode, group.code)} · ${group.name} · ${group.parts.length} ${group.parts.length === 1 ? "part" : "parts"}`} />],
          ...(folds.isOpen(group.key) ? group.parts : []).map((part) => {
            const material = stateOf(part);
            const focused = part.id === focusId;
            const open = part.id === openPart;
            const status = material.late ? "Material late" : partStatus(part);
            return <tr className={tw(`part-row ${focused || open ? "selected-row" : ""}`)} data-selected={focused || open ? "true" : "false"} data-part-row={part.id} key={part.id} onClick={() => follow(part.id)}>
              <td className="ui-part-col"><PartCell part={part} assembly={sorted} onOpen={() => openDetails(part.id)} /></td>
              <td><Status signal={statusSignal(status, material.late ? "red" : material.received ? "green" : material.toOrder ? "amber" : "blue")}>{status}</Status></td>
              {/* Expected material day: while it is ordered, a chip says how it stands. */}
              {materialColumns.map((column) => <SheetCell key={column.key} sheet={sheet} part={part} column={column}
                suffix={column.key === "material.expectedDate" && material.awaiting && material.days !== undefined ? <span className="ml-1.5 inline-flex"><DueChip days={material.days} /></span> : undefined} />)}
              <td>{[part.material, part.hardening, part.surfaceTreatment].filter(Boolean).join(" · ") || <Nil />}</td>
              <td><QualityCell part={part} /></td>
              <td><PriorityBadge priority={partPriority(part)} /></td>
              <td className="ui-num">{part.quantity}</td>
              <td className="ui-num">{requiredPieces(part)}</td>
              <td><DrawingCell drawing={part.drawing} nameOnly /></td>
            </tr>;
          }),
        ])}</tbody>
      </SheetTable>
    </SheetPage>
    <Pagination {...paging} noun="parts" selection={{
      count: sheet.selectionCount, onClear: sheet.clearSelection,
      choose: sheet.selectionColumn && { label: `Choose a ${sheet.selectionColumn.label.toLowerCase()}`, onSelect: sheet.chooseForSelection },
    }} />
    <SheetSaveActions sheet={sheet} />
    {history && <SheetHistoryPanel sheet="PPC" onJump={(partId, field) => { showAll(); setJump({ id: partId, field }); }} onClose={() => setHistory(false)} />}
    {selected && <PartDrawer key={selected.id} part={selected} onClose={() => setOpenPart(null)} />}
  </>;
}
