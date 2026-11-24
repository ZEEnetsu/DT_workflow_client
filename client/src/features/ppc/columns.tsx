import { tw } from "../../shared/styles/classes";
import {
  defaultMaterialFlow,
  defaultVendorFlow,
} from "../../data/demo";
import { dayLabel, daysBetween, istToday } from "../../domain/days";
import { partPriority, routeLockReason } from "../../domain/model";
import { agreedDue, deliveryStage, effectiveDue } from "../../domain/receiving";
import type {
  DeliveryStatus,
  Machinist,
  MaterialFlow,
  MaterialStatus,
  Part,
  Priority,
  Route,
  VendorFlow,
} from "../../domain/types";
import { money, PriorityBadge, shortDate, StatusBadge } from "../../shared/components/ui";
import { priorities } from "../designer/columns";
import type { SheetColumn } from "../../shared/sheet/useSheet";
import { DueChip } from "./stage-ui";

export const materialStatuses: MaterialStatus[] = [
  "Needed",
  "Ordered",
  "Received",
];
/** What PPC can set once the order is sent; Delayed follows from the due day. */
export const deliveryStatuses: DeliveryStatus[] = ["Ordered", "Partially received", "Received"];
export const routeOptions: Route[] = ["Unassigned", "In-house", "Vendor"];

const inHouse = (part: Part) => part.ppc.route === "In-house";
const vendorRoute = (part: Part) => part.ppc.route === "Vendor";
const orderLock = (part: Part) =>
  part.ppc.vendor?.orderSentAt
    ? null
    : "Available after the order email is recorded in the row workspace.";
const dueLock = (part: Part) =>
  orderLock(part) ??
  (part.ppc.vendor?.deliveryStatus === "Received"
    ? "Received: the due date no longer changes."
    : null);
const muted = <span className={tw("muted-cell")}>—</span>;
const routeChip = (route: string) => (
  <span className={tw(`route-chip route-${route.toLowerCase()}`)}>{route}</span>
);
const materialBadge = (status: string) => (
  <StatusBadge tone={status === "Received" ? "green" : "amber"}>{status}</StatusBadge>
);
const deliveryBadge = (status: string) => (
  <StatusBadge tone={status === "Delayed" ? "red" : status === "Received" ? "green" : "blue"}>
    {status}
  </StatusBadge>
);
/** The due day with how it stands today; a revised day follows the agreed one, struck through. */
export function dueDisplay(flow: VendorFlow, { chip = true }: { chip?: boolean } = {}) {
  const due = effectiveDue(flow);
  if (!due) return <span className={tw("muted-cell")}>No date</span>;
  const agreed = agreedDue(flow);
  return (
    <span className={`inline-flex items-center gap-1.5 ${chip ? "flex-wrap" : "whitespace-nowrap"}`}>
      {agreed && agreed !== due && (
        <s className={tw("due-struck")} title="Agreed with the vendor">{dayLabel(agreed)}</s>
      )}
      <span className="tabular-nums">{dayLabel(due)}</span>
      {chip && flow.deliveryStatus !== "Received" && <DueChip days={daysBetween(istToday(), due)} />}
    </span>
  );
}
// Removed machinists keep their assignments, marked so PPC can see they are no longer on the roster.
const mechanistName = (roster: Machinist[]) => (name: string) => {
  if (!name) return <span className={tw("muted-cell")}>Not assigned</span>;
  const person = roster.find((item) => item.name === name && !item.removedAt);
  return person
    ? <span>{name} <span className={tw("muted-cell")}>· {person.employeeId}</span></span>
    : <span>{name} <span className={tw("muted-cell")}>· removed</span></span>;
};

const withMaterial = (part: Part, patch: Partial<MaterialFlow>): Part =>
  part.ppc.material
    ? {
        ...part,
        ppc: { ...part.ppc, material: { ...part.ppc.material, ...patch } },
      }
    : part;
const withVendor = (part: Part, patch: Partial<VendorFlow>): Part =>
  part.ppc.vendor
    ? {
        ...part,
        ppc: { ...part.ppc, vendor: { ...part.ppc.vendor, ...patch } },
      }
    : part;

type MaterialTextKey = "supplier" | "price" | "orderDate" | "expectedDate";
const materialText = (
  key: MaterialTextKey,
  field: string,
  label: string,
  kind: "text" | "number" | "date",
  display?: (value: string) => string,
): SheetColumn => ({
  key: `material.${key}`,
  field,
  label,
  kind,
  applies: inHouse,
  className: kind === "number" ? "number-col" : undefined,
  get: (part) => part.ppc.material?.[key] ?? "",
  set: (part, value) => withMaterial(part, { [key]: String(value) }),
  display: (part) =>
    part.ppc.material?.[key]
      ? display
        ? display(part.ppc.material[key])
        : part.ppc.material[key]
      : muted,
});

/** The batch's priority; PPC's own choice carries a tag and names the Designer's value. */
export function priorityDisplay(part: Part) {
  return (
    <span
      className={tw("priority-cell")}
      title={part.batchPriority ? `Designer: ${part.priority} · changed by PPC for this batch` : undefined}
    >
      <PriorityBadge priority={partPriority(part)} />
      {part.batchPriority && <span className={tw("priority-ppc-tag")}>PPC</span>}
    </span>
  );
}

/**
 * Every cell of a read-only sheet (a completed order, or one on hold) shows its value locked, with `reason` as the
 * tooltip; the `open` columns stay editable.
 */
export const lockedColumns = (columns: SheetColumn[], reason: string | null, open: readonly string[] = []): SheetColumn[] =>
  reason ? columns.map((column) => open.includes(column.key) ? column : { ...column, lockReason: () => reason }) : columns;

/**
 * PPC sheet columns, in apply order: the route comes first so its details can follow in the same save.
 * The Mechanist options come from the active machinist roster.
 */
export function ppcColumns(roster: Machinist[]): SheetColumn[] {
  const active = roster.filter((person) => !person.removedAt);
  const mechanist = mechanistName(roster);
  return [
  {
    key: "route",
    field: "Route",
    label: "Route",
    kind: "select",
    // Inspected pieces, a re-ordered order or a chosen vendor tie the saved part to its route; the server refuses a change.
    lockReason: (_part, saved) => routeLockReason(saved),
    options: () => routeOptions,
    get: (part) => part.ppc.route,
    set: (part, value) =>
      value === part.ppc.route
        ? part
        : {
            ...part,
            ppc:
              value === "Vendor"
                ? { route: "Vendor", vendor: defaultVendorFlow() }
                : value === "In-house"
                  ? { route: "In-house", material: defaultMaterialFlow() }
                  : { route: "Unassigned" },
          },
    display: (part) => routeChip(part.ppc.route),
    renderOption: routeChip,
  },
  materialText(
    "supplier",
    "Raw material supplier",
    "Material supplier",
    "text",
  ),
  materialText(
    "price",
    "Raw material price",
    "Material price",
    "number",
    money,
  ),
  materialText(
    "orderDate",
    "Raw material order date",
    "Material ordered",
    "date",
    shortDate,
  ),
  materialText(
    "expectedDate",
    "Raw material expected date",
    "Material expected",
    "date",
    shortDate,
  ),
  {
    key: "material.status",
    field: "Raw material status",
    label: "Material status",
    kind: "select",
    applies: inHouse,
    options: () => materialStatuses,
    get: (part) => part.ppc.material?.status ?? "",
    // Assignment only stands while the material is Received.
    set: (part, value) =>
      withMaterial(part, {
        status: value as MaterialStatus,
        ...(value === "Received" ? {} : { assignedMachinist: "" }),
      }),
    display: (part) => materialBadge(part.ppc.material?.status ?? ""),
    renderOption: materialBadge,
  },
  {
    key: "material.assignedMachinist",
    field: "Assigned Mechanist",
    label: "Mechanist",
    kind: "select",
    applies: inHouse,
    lockReason: (part) =>
      part.ppc.material?.status === "Received"
        ? null
        : "Available after raw material is marked Received.",
    options: () => ["", ...active.map((person) => person.name)],
    optionLabel: (value) => {
      const person = active.find((item) => item.name === value);
      return !value ? "Not assigned" : person ? `${person.name} · ${person.employeeId}` : value;
    },
    get: (part) => part.ppc.material?.assignedMachinist ?? "",
    set: (part, value) =>
      withMaterial(part, { assignedMachinist: String(value) }),
    display: (part) => mechanist(part.ppc.material?.assignedMachinist ?? ""),
    renderOption: mechanist,
  },
  {
    // The cell shows the day the order is due; a day other than the agreed one is recorded as the revised date.
    key: "vendor.revisedDate",
    field: "Revised date",
    label: "Due date",
    kind: "date",
    applies: vendorRoute,
    lockReason: dueLock,
    get: (part) => (part.ppc.vendor ? effectiveDue(part.ppc.vendor) ?? "" : ""),
    set: (part, value) => {
      const day = String(value);
      const agreed = part.ppc.vendor ? agreedDue(part.ppc.vendor) : undefined;
      return withVendor(part, { revisedDate: day && day !== agreed ? day : undefined });
    },
    display: (part) => (part.ppc.vendor ? dueDisplay(part.ppc.vendor) : muted),
  },
  {
    key: "vendor.deliveryStatus",
    field: "Status",
    label: "Status",
    kind: "select",
    applies: vendorRoute,
    lockReason: (part) => orderLock(part) ?? 'Use Add arrival on Receiving to record delivered pieces.',
    options: () => deliveryStatuses,
    get: (part) => part.ppc.vendor?.deliveryStatus ?? "",
    set: (part, value) =>
      withVendor(part, { deliveryStatus: value as DeliveryStatus }),
    display: (part) =>
      part.ppc.vendor?.orderSentAt ? deliveryBadge(deliveryStage(part.ppc.vendor)) : muted,
    renderOption: deliveryBadge,
  },
  {
    key: "vendor.returnedMaterialQty",
    field: "Material returned",
    label: "Leftover returned",
    kind: "number",
    applies: (part) => part.ppc.vendor?.poTerms?.material.source === 'house',
    lockReason: orderLock,
    get: (part) => part.ppc.vendor?.returnedMaterialQty === undefined ? '' : String(part.ppc.vendor.returnedMaterialQty),
    set: (part, value) => withVendor(part, { returnedMaterialQty: value === '' ? undefined : Number(value) }),
    display: (part) => part.ppc.vendor?.poTerms?.material.source === 'house'
      ? <span>{part.ppc.vendor.returnedMaterialQty ?? '—'} / {part.ppc.vendor.poTerms.material.expectedReturn ?? 0} {part.ppc.vendor.poTerms.material.unit}</span>
      : muted,
  },
  {
    // PPC's priority for this batch only; picking the Designer's value follows the Designer again.
    key: "batchPriority",
    field: "Priority",
    label: "Priority",
    kind: "select",
    options: () => priorities,
    get: (part) => partPriority(part),
    set: (part, value) => {
      const { batchPriority: _own, ...rest } = part;
      return value === part.priority ? rest : { ...rest, batchPriority: value as Priority };
    },
    display: priorityDisplay,
    renderOption: (value) => <PriorityBadge priority={value as Priority} />,
  },
];
}
