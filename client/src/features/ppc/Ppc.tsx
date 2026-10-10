import { tw } from "../../shared/styles/classes";
import { emailPartIds } from '../../domain/mail';
import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router";
import {
  ArrowUpRight,
  ClipboardList,
  Factory,
  FileText,
  History,
  Mail,
  Pencil,
  Truck,
  Users,
  X,
} from "lucide-react";
import { demoUsers } from "../../data/demo";
import { groupPartsByAssembly } from "../../domain/grouping";
import {
  partStatus,
  unsentVendors,
  winningQuote,
} from "../../domain/model";
import { ScrollableTable } from "../../shared/components/ScrollableTable";
import {
  SelectionHint,
  SheetCell,
  SheetFooter,
  SheetHeader,
} from "../../shared/sheet/SheetParts";
import { SheetHistoryPanel } from "../../shared/sheet/SheetHistory";
import { useSheet } from "../../shared/sheet/useSheet";
import { useDemo } from "../../state/store";
import { ppcColumns, routeOptions } from "./columns";
import type { Part, Route, VendorFlow } from "../../domain/types";
import {
  AttachmentButton,
  DemoHint,
  EmailRecordDetail,
  money,
  PageHeading,
  PartHistory,
  PartPreview,
  PriorityBadge,
  SearchBox,
  shortDate,
  StatCard,
  StatusBadge,
} from "../../shared/components/ui";

type Panel = { kind: "part"; id: string } | { kind: "history" } | null;

function statusTone(
  part: Part,
): "neutral" | "blue" | "green" | "amber" | "red" | "purple" {
  const status = partStatus(part);
  if (
    status.includes("pending") ||
    status === "Needs route" ||
    status === "Material needed"
  )
    return "amber";
  if (status === "Delayed") return "red";
  if (status === "Delivered" || status === "Mechanist assigned") return "green";
  if (part.ppc.route === "Vendor") return "purple";
  return "blue";
}

function vendorSummary(flow: VendorFlow): string {
  if (flow.orderSentAt) return "Order sent";
  if (flow.winningVendorCode) return "Winner locked";
  const unsent = unsentVendors(flow).length;
  if (unsent) return `${unsent} RFQ${unsent === 1 ? "" : "s"} to send`;
  if (flow.rfqSentAt) return "Awaiting prices";
  return "Choose vendors";
}

export function PpcPage() {
  const { state } = useDemo();
  const [searchParams] = useSearchParams();
  const [search, setSearch] = useState("");
  const [routeFilter, setRouteFilter] = useState<Route | "All routes">(
    "All routes",
  );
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
  const visible = ready.filter((part) => {
    const text =
      `${part.partNo} ${part.partName} ${part.assemblyName} ${part.material}`.toLowerCase();
    return (
      text.includes(search.toLowerCase()) &&
      (routeFilter === "All routes" || part.ppc.route === routeFilter)
    );
  });
  const selectedId = panel?.kind === "part" ? panel.id : null;
  const selected = ready.find((part) => part.id === selectedId);
  const groups = groupPartsByAssembly(visible);
  const columns = useMemo(() => ppcColumns(state.machinists ?? []), [state.machinists]);
  const sheet = useSheet({
    sheet: "PPC",
    user: demoUsers.ppc,
    rows: groups.flatMap((group) => group.parts),
    columns,
  });
  const [routeColumn, ...materialColumns] = columns.slice(0, 7);
  const orderColumns = columns.slice(7);
  const toggleRow = (id: string) =>
    setPanel(selectedId === id ? null : { kind: "part", id });
  // Close the panel on a machine switch, but keep one opened by a ?part= link on first load.
  const shownMachine = useRef(machineCode);
  useEffect(() => {
    if (shownMachine.current === machineCode) return;
    shownMachine.current = machineCode;
    setPanel(null);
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
    setRouteFilter("All routes");
    sheet.revealCell(partId, field);
  };

  return (
    <>
      <PageHeading
        eyebrow={`OPERATIONS / ${machineCode}`}
        title="Production planning"
        description="Route drawing-ready MFG parts by assembly, manage quotations, and prepare in-house work."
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
          detail="RFQ & delivery"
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
        <div className={tw("surface-topline")}>
          <div>
            <span className={tw("section-kicker")}>
              PRODUCTION QUEUE / {machineCode}
            </span>
            <h2>MFG part routing</h2>
            <p>
              Parts are grouped by assembly. Set routes, raw material, Mechanist
              and delivery in the sheet; vendor quotations open in the row
              workspace.
            </p>
          </div>
        </div>
        <div className={tw("list-toolbar")}>
          <div className={tw("toolbar-title")}>
            <span className={tw("active-dot")} /> Drawing-ready parts{" "}
            <span className={tw("count-chip")}>{ready.length}</span>
          </div>
          <div className={tw("toolbar-right")}>
            <SearchBox value={search} onChange={setSearch} />
            <select
              className={tw("toolbar-select")}
              value={routeFilter}
              onChange={(event) =>
                setRouteFilter(event.target.value as Route | "All routes")
              }
              aria-label="Filter by route"
            >
              <option>All routes</option>
              {routeOptions.map((route) => (
                <option key={route}>{route}</option>
              ))}
            </select>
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
          </div>
        </div>
        <div className={tw("list-meta")}>
          <SelectionHint sheet={sheet}>
            <span>
              <b>{visible.length}</b> of {ready.length} available rows across{" "}
              {groups.length} assemblies
            </span>
          </SelectionHint>
          <span>
            {awaitingDrawing}{" "}
            {awaitingDrawing === 1 ? "part is" : "parts are"} waiting for a
            Designer PDF
          </span>
        </div>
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
                <th>Material</th>
                <th>Drawing</th>
                <SheetHeader sheet={sheet} column={routeColumn} />
                {materialColumns.map((column) => (
                  <SheetHeader key={column.key} sheet={sheet} column={column} />
                ))}
                <th>Vendors</th>
                <th className={tw("number-col")}>Vendor unit price</th>
                {orderColumns.map((column) => (
                  <SheetHeader key={column.key} sheet={sheet} column={column} />
                ))}
                <th>Current status</th>
                <th className={tw("action-col")}>Action</th>
              </tr>
            </thead>
            <tbody>
              {groups.flatMap((group) => [
                <tr
                  className={tw("assembly-group-row")}
                  key={`assembly-${group.key}`}
                >
                  <td colSpan={21}>
                    <span className={tw("assembly-group-code")}>
                      {machineCode}-{group.code}
                    </span>
                    <strong>{group.name}</strong>
                    <span>
                      {group.parts.length}{" "}
                      {group.parts.length === 1 ? "part" : "parts"}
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
                      {materialColumns.map((column) => (
                        <SheetCell
                          key={column.key}
                          sheet={sheet}
                          part={part}
                          column={column}
                        />
                      ))}
                      <td>
                        {part.ppc.route === "Vendor" && part.ppc.vendor ? (
                          <button
                            className={tw("attachment-link")}
                            type="button"
                            onClick={() =>
                              setPanel({ kind: "part", id: part.id })
                            }
                            title="Open vendor sourcing"
                          >
                            <Truck size={14} /> {vendorSummary(part.ppc.vendor)}
                          </button>
                        ) : (
                          <span className={tw("muted-cell")}>
                            {sheet.candidateOf(part).ppc.route === "Vendor"
                              ? "Save route first"
                              : "—"}
                          </span>
                        )}
                      </td>
                      <td className={tw("number-col")}>
                        {part.ppc.route === "Vendor" &&
                        part.ppc.vendor?.orderSentAt ? (
                          money(winningQuote(part.ppc.vendor)?.price)
                        ) : (
                          <span className={tw("muted-cell")}>—</span>
                        )}
                      </td>
                      {orderColumns.map((column) => (
                        <SheetCell
                          key={column.key}
                          sheet={sheet}
                          part={part}
                          column={column}
                        />
                      ))}
                      <td>
                        <StatusBadge tone={statusTone(part)}>
                          {partStatus(part)}
                        </StatusBadge>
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
              {ready.length
                ? "No drawing-ready parts match this filter."
                : awaitingDrawing
                  ? `No parts are ready yet: ${awaitingDrawing} MFG ${awaitingDrawing === 1 ? "part on this machine is" : "parts on this machine are"} waiting for the Designer to attach a PDF drawing.`
                  : "No MFG parts on this machine yet. The Designer adds them by uploading the MFG list."}
            </div>
          )}
        </ScrollableTable>
        <SheetFooter sheet={sheet}>
          <div className={tw("surface-foot")}>
            <DemoHint>
              Click or drag to select, double-click to edit every selected cell
              · Ctrl+V pastes from Excel. Only MFG rows with a PDF drawing
              appear here.
            </DemoHint>
            <span>Scroll sideways to see every column →</span>
          </div>
        </SheetFooter>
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

/** Row workspace: vendor sourcing summary with links to Get quotation and Order, emails and part history. */
function PpcRowPanel({ part, onClose }: { part: Part; onClose: () => void }) {
  const { state } = useDemo();
  const flow = part.ppc.vendor;
  const emailLog = state.emails.filter((email) => emailPartIds(email).includes(part.id));
  const vendorName = (code: string) =>
    state.vendors.find((vendor) => vendor.code === code)?.name ?? code;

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
            {part.assemblyName} · {part.quantity} required · {part.material}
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

      {part.ppc.route !== "Vendor" && (
        <div className={tw("attention-line")}>
          {part.ppc.route === "In-house"
            ? "Raw material, dates, status and Mechanist are edited directly in the sheet."
            : "Choose a route in the sheet. Vendor parts get their quotations on the Get quotation page."}
        </div>
      )}

      {part.ppc.route === "Vendor" && flow && (
        <div className={tw("flow-section")}>
          <div className={tw("flow-heading")}>
            <div className={tw("flow-icon purple")}>
              <Truck size={19} />
            </div>
            <div>
              <h3>Vendor sourcing</h3>
              <p>
                RFQs, prices and the winner are handled on Get quotation; the
                purchase order is sent from Order.
              </p>
            </div>
            <StatusBadge tone={flow.orderSentAt ? "green" : "purple"}>
              {vendorSummary(flow)}
            </StatusBadge>
          </div>
          <div className={tw("subsection-title")}>
            <span>{flow.selectedVendorCodes.length}</span>
            <div>
              <h4>Chosen vendors</h4>
              <p>
                {Object.keys(flow.rfqSentTo ?? {}).length} of{" "}
                {flow.selectedVendorCodes.length} have received the RFQ
              </p>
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
          <div className={tw("order-strip")}>
            <div>
              <strong>
                {flow.orderSentAt
                  ? `Order sent to ${vendorName(flow.winningVendorCode ?? "")} on ${shortDate(flow.orderSentAt)}`
                  : flow.winningVendorCode
                    ? `Winner: ${vendorName(flow.winningVendorCode)}`
                    : "No winning quotation yet"}
              </strong>
              <span>
                {flow.orderSentAt
                  ? "Delivery status is updated in the sheet."
                  : flow.winningVendorCode
                    ? `${money(winningQuote(flow)?.price)} · ready for the Order page`
                    : "Send RFQs and record prices on Get quotation, then save a winner."}
              </span>
            </div>
            <Link
              className={tw("button button-secondary")}
              to="/ppc/quotations"
            >
              Get quotation <ArrowUpRight size={15} />
            </Link>
            <Link className={tw("button button-primary")} to="/ppc/orders">
              Order <ArrowUpRight size={15} />
            </Link>
          </div>
        </div>
      )}

      {!!emailLog.length && (
        <div className={tw("sent-block")}>
          <div className={tw("section-label")}>
            <Mail size={15} /> Email history{" "}
            <span className={tw("count-chip")}>{emailLog.length}</span>
          </div>
          <div className={tw("sent-list")}>
            {emailLog.map((email) => (
              <details key={email.id}>
                <summary>
                  <span
                    className={tw(
                      `email-kind kind-${email.kind.toLowerCase()}`,
                    )}
                  >
                    {email.kind}
                  </span>
                  <strong>{vendorName(email.vendorCode)}</strong>
                  <span>{shortDate(email.at)}</span>
                </summary>
                <EmailRecordDetail email={email} />
              </details>
            ))}
          </div>
        </div>
      )}
      <PartHistory state={state} part={part} />
    </section>
  );
}
