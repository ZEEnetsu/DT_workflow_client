import { NavLink } from "react-router";
import { Grid3x3, MonitorSmartphone, ScrollText, SlidersHorizontal, Users, type LucideIcon } from "lucide-react";
import { loadOverview } from "../features/developer/developer-api";
import { useLiveQuery } from "../shared/hooks/useLiveQuery";
import { tw } from "../shared/styles/classes";

export interface DeveloperPage { to: string; label: string; icon: LucideIcon; permission: string }

/** The Developer panel: who may sign in where, and the security settings around it. */
export const DEVELOPER_PAGES: readonly DeveloperPage[] = [
  { to: "/developer/devices", label: "Devices", icon: MonitorSmartphone, permission: "devices:manage" },
  { to: "/developer/accounts", label: "Accounts", icon: Users, permission: "users:read" },
  { to: "/developer/matrix", label: "Access matrix", icon: Grid3x3, permission: "devices:manage" },
  { to: "/developer/settings", label: "Security settings", icon: SlidersHorizontal, permission: "security:read" },
  { to: "/developer/log", label: "Security log", icon: ScrollText, permission: "security:read" },
];

export const developerPageOf = (pathname: string) => DEVELOPER_PAGES.find((page) => pathname === page.to || pathname.startsWith(`${page.to}/`));

/** The panel's links straight in the sidebar; Devices counts what waits for the Developer (requests and changed devices). */
export function DeveloperNav({ has }: { has: (permission: string) => boolean }) {
  const overview = useLiveQuery(loadOverview);
  const waiting = overview.data?.devices.filter((device) => device.status === "pending" || device.status === "changed").length ?? 0;
  return <>{DEVELOPER_PAGES.filter((page) => has(page.permission)).map((page) => (
    <NavLink key={page.to} to={page.to} title={page.label} className={({ isActive }) => tw(`nav-link ${isActive ? "active" : ""}`)}>
      <page.icon size={18} />
      <span>{page.label}</span>
      {page.to === "/developer/devices" && waiting > 0 && <span className={tw("nav-count nav-count-alert")} aria-label={`${waiting} waiting`}>{waiting}</span>}
    </NavLink>
  ))}</>;
}
