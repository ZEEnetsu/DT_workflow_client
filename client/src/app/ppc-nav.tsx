import { useEffect, useState } from "react";
import { NavLink } from "react-router";
import { Building2, ChevronDown, ClipboardList, Cog, HardHat, ListChecks, PackageCheck, ReceiptText, RotateCcw, Route as RouteIcon, Truck, UserCog, type LucideIcon } from "lucide-react";
import type { PpcCounts } from "../domain/ppc-stages";
import { tw } from "../shared/styles/classes";

export interface PpcNavItem {
  to: string
  label: string
  icon: LucideIcon
  /** Matches only this exact path (Production planning lives at /ppc itself). */
  end?: boolean
  permission?: string
  count?: keyof PpcCounts
  /** A non-zero count is shown in red: something is overdue. */
  alert?: boolean
}
export interface PpcStage { key: string; label: string; items: PpcNavItem[] }

/** PPC pages in the order a part moves through them; every page belongs to one stage. */
export const PPC_STAGES: readonly PpcStage[] = [
  { key: "plan", label: "Plan", items: [
    { to: "/ppc", end: true, label: "Production planning", icon: ListChecks, count: "plan" },
    { to: "/ppc/operations", label: "Operation planning", icon: RouteIcon, count: "operations" },
    { to: "/ppc/machinist-plan", label: "Machinist plan", icon: UserCog, count: "assign", permission: "machinists:read" },
  ] },
  { key: "source", label: "Source", items: [
    { to: "/ppc/quotations", label: "Get quotation", icon: ReceiptText, count: "quotations" },
    { to: "/ppc/orders", label: "Purchase orders", icon: PackageCheck, count: "orders" },
  ] },
  { key: "receive", label: "Receive", items: [
    { to: "/ppc/receiving", label: "Vendor - Receiving", icon: Truck, count: "receiving", alert: true },
    { to: "/ppc/machining", label: "inhouse - receiving", icon: Cog, count: "machining" },
  ] },
  { key: "quality", label: "Quality", items: [{ to: "/ppc/quality-returns", label: "Quality returns", icon: RotateCcw, permission: "quality.returns:write", count: "returns" }] },
  { key: "directory", label: "Directory", items: [
    { to: "/ppc/vendors", label: "Vendors", icon: Building2 },
    { to: "/ppc/machinists", label: "Machinists", icon: HardHat, permission: "machinists:read" },
  ] },
];

/** The PPC stage and page a path belongs to; a vendor profile belongs to Vendors. */
export function ppcPageOf(pathname: string): { stage: PpcStage; item: PpcNavItem } | undefined {
  for (const stage of PPC_STAGES)
    for (const item of stage.items)
      if (item.end ? pathname === item.to : pathname === item.to || pathname.startsWith(`${item.to}/`)) return { stage, item };
  return undefined;
}

/** Narrow screens, where the sidebar menu scrolls sideways and every item stays in view. */
const PHONE = "(max-width: 850px)";
function usePhone() {
  const [phone, setPhone] = useState(() => typeof window !== "undefined" && !!window.matchMedia?.(PHONE).matches);
  useEffect(() => {
    const query = window.matchMedia?.(PHONE);
    if (!query) return;
    const update = () => setPhone(query.matches);
    update();
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);
  return phone;
}

/** Stages opened or closed by hand, remembered per user on this device; blocked storage only means not remembered. */
function useOpenStages(userId: string | undefined, current: string | undefined) {
  const key = `dt.nav.ppc.v1.${userId ?? "anonymous"}`;
  const [stages, setStages] = useState<Record<string, boolean>>(() => {
    try {
      const value: unknown = JSON.parse(window.localStorage.getItem(key) ?? "{}");
      return value && typeof value === "object" && !Array.isArray(value)
        ? Object.fromEntries(Object.entries(value).filter(([, open]) => typeof open === "boolean")) as Record<string, boolean>
        : {};
    } catch { return {}; }
  });
  // Arriving on a page opens its stage.
  useEffect(() => { if (current) setStages((value) => value[current] ? value : { ...value, [current]: true }); }, [current]);
  useEffect(() => { try { window.localStorage.setItem(key, JSON.stringify(stages)); } catch { /* not remembered */ } }, [key, stages]);
  const isOpen = (stage: string) => stages[stage] ?? stage === current;
  return [isOpen, (stage: string) => setStages((value) => ({ ...value, [stage]: !isOpen(stage) }))] as const;
}

/**
 * The PPC menu by stage, each stage a collapsible group; the stage of the current page opens by itself.
 * `flat` puts the stages straight into the sidebar (an account whose only workspace is PPC); otherwise
 * they sit inside a collapsible PPC group. In the collapsed sidebar and on phones every item stays in
 * view, the stages divided by a rule.
 */
export function PpcNav({ flat, open, active, counts, has, onToggle, pathname, userId, collapsed }: {
  flat: boolean
  open: boolean
  active: boolean
  counts: PpcCounts
  has: (permission: string) => boolean
  onToggle: () => void
  pathname: string
  userId?: string
  /** The sidebar is folded to icons. */
  collapsed: boolean
}) {
  const phone = usePhone();
  const [isOpen, toggle] = useOpenStages(userId, ppcPageOf(pathname)?.stage.key);
  const stages = PPC_STAGES
    .map((stage) => ({ ...stage, items: stage.items.filter((item) => !item.permission || has(item.permission)) }))
    .filter((stage) => stage.items.length);
  const groups = stages.map((stage, index) => {
    const shown = isOpen(stage.key) || collapsed || phone;
    const counted = stage.items.filter((item) => item.count);
    const total = counted.reduce((sum, item) => sum + counts[item.count!], 0);
    const alert = counted.some((item) => item.alert && counts[item.count!] > 0);
    const id = `ppc-stage-${stage.key}`;
    return <div key={stage.key} role="group" aria-label={stage.label} className={tw("nav-stage-group")}>
      <div className={tw(`nav-stage-rule ${index === 0 ? "nav-stage-first" : ""}`)} aria-hidden="true" />
      <button type="button" className={tw(`${flat ? "nav-stage-toggle" : "nav-stage-toggle-sub"} ${index === 0 ? "nav-stage-first" : ""}`)}
        aria-expanded={isOpen(stage.key)} aria-controls={id} onClick={() => toggle(stage.key)}>
        <span>{stage.label}</span>
        {!isOpen(stage.key) && total > 0 && <span className={tw(`nav-count ${alert ? "nav-count-alert" : ""}`)} aria-label={`${total} waiting`}>{total}</span>}
        <ChevronDown size={14} aria-hidden="true" className={tw("nav-stage-chevron")} />
      </button>
      <div id={id} className={tw("nav-stage-items")} data-open={shown} inert={!shown}>
        <div>{stage.items.map((item) => (
          <NavLink key={item.to} to={item.to} end={item.end} title={item.label}
            className={({ isActive }) => tw(`nav-link ${flat ? "" : "nav-sublink"} ${isActive ? "active" : ""}`)}>
            <item.icon size={flat ? 18 : 16} />
            <span>{item.label}</span>
            {item.count && <span className={tw(`nav-count ${item.alert && counts[item.count] > 0 ? "nav-count-alert" : ""}`)}>{counts[item.count]}</span>}
          </NavLink>
        ))}</div>
      </div>
    </div>;
  });
  if (flat) return <>{groups}</>;
  return <>
    <button type="button" className={tw(`nav-link nav-group ${active ? "nav-group-active" : ""}`)} aria-expanded={open} aria-controls="ppc-nav" title="PPC" onClick={onToggle}>
      <ClipboardList size={18} />
      <span>PPC</span>
      <ChevronDown size={15} className={tw("nav-chevron")} />
    </button>
    <div id="ppc-nav" className={tw("nav-sub")} data-open={open}><div>{groups}</div></div>
  </>;
}
