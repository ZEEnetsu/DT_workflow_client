import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { ArrowUpRight, ClipboardList, Hourglass, History, TriangleAlert, UserCheck, Users } from "lucide-react";
import { demoUsers } from "../../data/demo";
import { istToday } from "../../domain/days";
import { groupPartsByAssembly } from "../../domain/grouping";
import { assemblyLabel, orderLabel } from "../../domain/orders";
import { batchFileLabel } from "../../domain/batches";
import { orderLock, partPriority, partStatus, requiredPieces } from "../../domain/model";
import { inMachiningTab, isMachiningRow, MACHINING_TAB_LABEL, MACHINING_TABS, machiningState, ppcParts, type MachiningTab } from "../../domain/ppc-stages";
import type { Part } from "../../domain/types";
import { useListFilters, type FilterField } from "../../shared/components/Filters";
import { ListHeader } from "../../shared/components/ListHeader";
import { Pagination, usePagination } from "../../shared/components/Pagination";
import { ScrollableTable } from "../../shared/components/ScrollableTable";
import { PageHeading, PartPreview, PriorityBadge, SearchBox, StatCard, StatusBadge } from "../../shared/components/ui";
import { SelectionHint, SheetCell, SheetHeader } from "../../shared/sheet/SheetParts";
import { SheetSaveActions } from "../../shared/sheet/SheetSave";
import { SheetHistoryPanel } from "../../shared/sheet/SheetHistory";
import { useSheet } from "../../shared/sheet/useSheet";
import { tw } from "../../shared/styles/classes";
import { useDemo } from "../../state/store";
import { lockedColumns, ppcColumns } from "./columns";
import { QualityCell } from "./QualityCell";
import { PartOpenButton } from './PartOpenButton'
import { DueChip, QueueTabs } from "./stage-ui";

const TAB_TONES: Partial<Record<MachiningTab, string>> = { order: "q-tone-rework", awaiting: "q-tone-awaiting", late: "q-tone-reject", assign: "q-tone-rework", assigned: "q-tone-ok" };

const fields: FilterField<Part>[] = [
  { key: "assembly", label: "Assembly", values: (part) => part.assemblyName },
  { key: "status", label: "Material status", values: (part) => part.ppc.material?.status, order: ["Needed", "Ordered", "Received"] },
  { key: "mechanist", label: "Mechanist", values: (part) => part.ppc.material?.assignedMachinist },
  { key: "priority", label: "Priority", values: (part) => partPriority(part), order: ["Urgent", "High", "Normal"] },
];

/**
 * Receive stage, in-house side: the selected machine's in-house parts with their raw material and
 * machinist, on the shared PPC sheet. Late material follows the server's reminder rule.
 */
export function MachiningPage() {
  const { state } = useDemo();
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
  const [jump, setJump] = useState<{ id: string; field: string } | null>(null);
  const query = search.trim().toLowerCase();
  const searched = rows.filter((part) => !query || `${part.partNo} ${part.partName} ${part.assemblyName} ${part.material} ${part.ppc.material?.supplier ?? ""} ${part.ppc.material?.assignedMachinist ?? ""}`.toLowerCase().includes(query));
  const filters = useListFilters(fields, searched);
  const base = filters.apply(searched);
  const counts = Object.fromEntries(MACHINING_TABS.map((key) => [key, base.filter((part) => inMachiningTab(stateOf(part), key)).length])) as Record<MachiningTab, number>;
  const shown = base.filter((part) => inMachiningTab(stateOf(part), tab));
  const paging = usePagination(shown, `${machineCode}|${tab}|${search}|${JSON.stringify(filters.selected)}`);
  useEffect(() => {
    if (!focusId || focusedPage.current === `${machineCode}:${focusId}`) return;
    const index = shown.findIndex((part) => part.id === focusId);
    if (index < 0) return;
    focusedPage.current = `${machineCode}:${focusId}`;
    paging.setPage(Math.floor(index / paging.size) + 1);
  }, [focusId, machineCode, shown, paging.size]);
  const groups = groupPartsByAssembly(paging.rows);

  // A completed order's machining is read-only.
  const lock = orderLock(state.machines, machineCode);
  const closed = lock?.reason ?? null;
  const columns = useMemo(() => lockedColumns(ppcColumns(state.machinists ?? []), closed), [state.machinists, closed]);
  const materialColumns = useMemo(() => columns.filter((column) => column.key.startsWith("material.")), [columns]);
  const sheet = useSheet({ sheet: "PPC", user: demoUsers.ppc, rows: groups.flatMap((group) => group.parts), columns: materialColumns, allColumns: columns });
  useEffect(() => {
    if (!jump) return;
    const index = shown.findIndex((part) => part.id === jump.id);
    if (index < 0) return;
    const targetPage = Math.floor(index / paging.size) + 1;
    if (paging.page !== targetPage) { paging.setPage(targetPage); return; }
    sheet.revealCell(jump.id, jump.field);
    setJump(null);
  }, [jump, shown, paging.page, paging.size]);
  const all = rows.map(stateOf);
  const totals = { order: all.filter((item) => item.toOrder).length, awaiting: all.filter((item) => item.awaiting).length, late: all.filter((item) => item.late).length, assigned: all.filter((item) => item.assigned).length };

  useEffect(() => {
    if (!focusId) return;
    const frame = requestAnimationFrame(() => document.querySelector(`[data-part-row=${JSON.stringify(focusId)}]`)?.scrollIntoView?.({ block: "center" }));
    return () => cancelAnimationFrame(frame);
  }, [focusId, paging.page]);

  return <>
    <PageHeading eyebrow={`PPC / RECEIVE / ${orderLabel(machineCode)}`} title="In-house machining" aside={state.machinists && <Link className={tw("button button-secondary")} to="/ppc/machinists"><Users size={16} /> Machinists <ArrowUpRight size={15} /></Link>} />
    <div className={tw("stat-grid")}>
      <StatCard icon={<ClipboardList size={19} />} label="Material to order" value={totals.order} detail="Status Needed" tone="amber" />
      <StatCard icon={<Hourglass size={19} />} label="Awaiting material" value={totals.awaiting} detail="Ordered, not received" />
      <StatCard icon={<TriangleAlert size={19} />} label="Late material" value={totals.late} detail="Past the expected day" tone="red" />
      <StatCard icon={<UserCheck size={19} />} label="Assigned" value={totals.assigned} detail="With a machinist" tone="green" />
    </div>

    <section className={tw("surface table-surface")}>
      <ListHeader
        title="Material and machinists"
        count={rows.length}
        download={{ name: `In-house machining ${batchFileLabel(state.machines, machineCode)}`, blocked: sheet.summary.cells ? "Save or discard your changes first" : undefined, prepareDownload: paging.prepareDownload, finishDownload: paging.finishDownload }}
        tabs={<QueueTabs label="In-house queues" tabs={MACHINING_TABS} labels={MACHINING_TAB_LABEL} counts={counts} tones={TAB_TONES} value={tab} onChange={setTab} />}
        search={<SearchBox value={search} onChange={setSearch} placeholder="Search part, supplier or machinist" />}
        filters={filters}
        actions={<><SheetSaveActions sheet={sheet} /><button className={tw("button button-secondary toolbar-button")} type="button" aria-pressed={history} onClick={() => setHistory((open) => !open)}><History size={16} /> Sheet history</button></>}
        meta={<><SelectionHint sheet={sheet}><span><b>{shown.length}</b> of {rows.length} parts</span></SelectionHint>{closed && <StatusBadge tone={lock?.held ? "amber" : "neutral"}>{closed}</StatusBadge>}</>}
      />
      <ScrollableTable>
        <table className={tw("data-table machining-table")} {...sheet.tableProps}>
          <thead><tr>
            <th className={tw("mfg-pin-no sticky-head")}>Part no.</th><th className={tw("mfg-pin-preview sticky-head")}>Preview</th><th className={tw("mfg-pin-name sticky-head")}>Part name</th><th>Priority</th><th className={tw("number-col")}>Qty</th><th className={tw("number-col")}>Batch qty</th><th>Material</th>
            {materialColumns.map((column) => <SheetHeader key={column.key} sheet={sheet} column={column} />)}
            <th>Status</th><th>Quality</th><th className={tw("action-col")} data-export="skip">Open</th>
          </tr></thead>
          <tbody>{groups.flatMap((group) => [
            <tr className={tw("assembly-group-row")} key={`assembly-${group.key}`}><td colSpan={16}>
              <span className={tw("group-row-label")}><span className={tw("assembly-group-code")}>{assemblyLabel(machineCode, group.code)}</span><strong>{group.name}</strong><span>{group.parts.length} {group.parts.length === 1 ? "part" : "parts"}</span></span>
            </td></tr>,
            ...group.parts.map((part) => {
              const material = stateOf(part);
              const focused = part.id === focusId;
              return <tr className={tw(`part-row ${focused ? "selected-row" : ""}`)} data-selected={focused} data-part-row={part.id} key={part.id}>
                <td className={tw("mfg-pin-no sticky-body")}><span className={tw("part-code")}>{part.partNo}</span></td>
                <td className={tw("mfg-pin-preview sticky-body")}><PartPreview part={part} /></td>
                <td className={tw("mfg-pin-name sticky-body")} title={part.partName}><strong className={tw("part-name")}>{part.partName}</strong></td>
                <td><PriorityBadge priority={partPriority(part)} /></td><td className={tw("number-col quantity-cell")}>{part.quantity}</td>
                <td className={tw("number-col quantity-cell")}>{requiredPieces(part)}</td>
                <td>{[part.material, part.hardening, part.surfaceTreatment].filter(Boolean).join(" · ") || <span className={tw("muted-cell")}>—</span>}</td>
                {/* Expected material day: while it is ordered, a chip says how it stands. */}
                {materialColumns.map((column) => <SheetCell key={column.key} sheet={sheet} part={part} column={column}
                  suffix={column.key === "material.expectedDate" && material.awaiting && material.days !== undefined ? <span className="ml-1.5 inline-flex"><DueChip days={material.days} /></span> : undefined} />)}
                <td><StatusBadge tone={material.late ? "red" : material.assigned ? "green" : material.readyToAssign || material.toOrder ? "amber" : "blue"}>{material.late ? "Material late" : partStatus(part)}</StatusBadge></td>
                <td><QualityCell part={part} /></td>
                <td className={tw("action-col")}><PartOpenButton part={part} /></td>
              </tr>;
            }),
          ])}</tbody>
        </table>
        {!groups.length && <div className={tw("empty-table")}>{rows.length
          ? <>No parts match. <button type="button" className={tw("text-link")} onClick={() => { setSearch(""); filters.clear(); setTab("all"); }}>Show all</button></>
          : <>No in-house parts on this machine. Route parts in-house on <Link className={tw("text-link")} to="/ppc">Production planning</Link>.</>}</div>}
      </ScrollableTable>
      <Pagination {...paging} />
    </section>
    {history && <SheetHistoryPanel sheet="PPC" onJump={(partId, field) => { setSearch(""); filters.clear(); setTab("all"); setJump({ id: partId, field }); }} onClose={() => setHistory(false)} />}
  </>;
}
