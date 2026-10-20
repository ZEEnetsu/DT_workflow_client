import { tw } from "../../shared/styles/classes";
import {
  defaultMaterialFlow,
  defaultVendorFlow,
} from "../../data/demo";
import type {
  DeliveryStatus,
  Machinist,
  MaterialFlow,
  MaterialStatus,
  Part,
  Route,
  VendorFlow,
} from "../../domain/types";
import { money, shortDate, StatusBadge } from "../../shared/components/ui";
import type { SheetColumn } from "../../shared/sheet/useSheet";

export const materialStatuses: MaterialStatus[] = [
  "Needed",
  "Ordered",
  "Received",
];
export const deliveryStatuses: DeliveryStatus[] = [
  "Not ordered",
  "Ordered",
  "In transit",
  "Delayed",
  "Delivered",
];
export const routeOptions: Route[] = ["Unassigned", "In-house", "Vendor"];

const inHouse = (part: Part) => part.ppc.route === "In-house";
const vendorRoute = (part: Part) => part.ppc.route === "Vendor";
const orderLock = (part: Part) =>
  part.ppc.vendor?.orderSentAt
    ? null
    : "Available after the order email is recorded in the row workspace.";
const muted = <span className={tw("muted-cell")}>—</span>;
const routeChip = (route: string) => (
  <span className={tw(`route-chip route-${route.toLowerCase()}`)}>{route}</span>
);
const materialBadge = (status: string) => (
  <StatusBadge tone={status === "Received" ? "green" : "amber"}>{status}</StatusBadge>
);
const deliveryBadge = (status: string) => (
  <StatusBadge tone={status === "Delayed" ? "red" : status === "Delivered" ? "green" : "blue"}>
    {status}
  </StatusBadge>
);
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
    // Inspected pieces (or an archived re-ordered order) tie the part to its route; the server refuses a change.
    lockReason: (part) =>
      part.quality?.lots.some((lot) => !lot.voidedAt) || part.ppc.vendorHistory?.length
        ? "Quality has inspection records for this part, so the route can no longer change."
        : null,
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
    key: "vendor.orderDate",
    field: "Order date",
    label: "Order date",
    kind: "date",
    applies: vendorRoute,
    lockReason: orderLock,
    get: (part) => part.ppc.vendor?.orderDate ?? "",
    set: (part, value) => withVendor(part, { orderDate: String(value) }),
    display: (part) =>
      part.ppc.vendor?.orderDate ? shortDate(part.ppc.vendor.orderDate) : muted,
  },
  {
    key: "vendor.deliveryStatus",
    field: "Delivery status",
    label: "Delivery status",
    kind: "select",
    applies: vendorRoute,
    lockReason: orderLock,
    options: () =>
      deliveryStatuses.filter((status) => status !== "Not ordered"),
    get: (part) => part.ppc.vendor?.deliveryStatus ?? "",
    set: (part, value) =>
      withVendor(part, { deliveryStatus: value as DeliveryStatus }),
    display: (part) =>
      part.ppc.vendor?.orderSentAt ? deliveryBadge(part.ppc.vendor.deliveryStatus) : muted,
    renderOption: deliveryBadge,
  },
];
}
