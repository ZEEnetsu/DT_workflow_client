import { BadgeCheck, BookUser, Boxes, Building2, Cog, Contact, Factory, FilePenLine, Grid3x3, HardHat, Layers3, LayoutGrid, ListChecks, MonitorSmartphone, PackageCheck, ReceiptText, RotateCcw, Route as RouteIcon, ScrollText, ShieldCheck, ShoppingCart, SlidersHorizontal, Truck, UserCog, Users, Wrench, type LucideIcon } from 'lucide-react'
import type { PpcCounts } from '../../domain/ppc-stages'

export interface MenuPage {
  to: string
  label: string
  icon: LucideIcon
  /** Only this exact path (Production planning lives at /ppc itself). */
  end?: boolean
  permission?: string
  /** Which number stands behind the page's name. */
  count?: keyof MenuCounts
  /** A number above zero is shown in red: something is late or waits for an answer. */
  alert?: boolean
  /** Its tab goes when the user leaves it. */
  passing?: boolean
}
export interface MenuGroup { key: string; label: string; icon: LucideIcon; pages: MenuPage[] }
export type MenuCounts = PpcCounts & { drawings: number; revisions: number; devices: number }

const DESIGN: MenuGroup = { key: 'design', label: 'Design', icon: LayoutGrid, pages: [{ to: '/designer', label: 'Designer', icon: LayoutGrid, count: 'drawings' }] }

/** PPC pages in the order a part moves through them; every page belongs to one stage. */
export const PPC_STAGES: readonly MenuGroup[] = [
  { key: 'plan', label: 'Plan', icon: ListChecks, pages: [
    { to: '/ppc', end: true, label: 'Production planning', icon: ListChecks, count: 'plan' },
    { to: '/ppc/operations', label: 'Operation planning', icon: RouteIcon, count: 'operations' },
    { to: '/ppc/machines', label: 'Machine planning', icon: UserCog, permission: 'machinists:read' },
  ] },
  { key: 'source', label: 'Source', icon: ReceiptText, pages: [
    { to: '/ppc/quotations', label: 'Get quotation', icon: ReceiptText, count: 'quotations' },
    { to: '/ppc/orders', label: 'Purchase orders', icon: PackageCheck, count: 'orders' },
  ] },
  { key: 'receive', label: 'Receive', icon: Truck, pages: [
    { to: '/ppc/receiving', label: 'Vendor - Receiving', icon: Truck, count: 'receiving', alert: true },
    { to: '/ppc/machining', label: 'In-house - Receiving', icon: Cog, count: 'machining' },
  ] },
  { key: 'quality', label: 'Quality', icon: RotateCcw, pages: [{ to: '/ppc/quality-returns', label: 'Quality returns', icon: RotateCcw, permission: 'quality.returns:write', count: 'returns' }] },
  { key: 'directory', label: 'Directory', icon: BookUser, pages: [
    { to: '/ppc/vendors', label: 'Vendors', icon: Building2 },
    { to: '/ppc/machinists', label: 'Machinists', icon: HardHat, permission: 'machinists:read' },
  ] },
]

/** The Developer panel: who may sign in where, and the security settings around it. */
const DEVELOPER: MenuGroup = { key: 'developer', label: 'Developer', icon: ShieldCheck, pages: [
  { to: '/developer/devices', label: 'Devices', icon: MonitorSmartphone, permission: 'devices:manage', count: 'devices', alert: true },
  { to: '/developer/accounts', label: 'Accounts', icon: Users, permission: 'users:read' },
  { to: '/developer/matrix', label: 'Access matrix', icon: Grid3x3, permission: 'devices:manage' },
  { to: '/developer/settings', label: 'Security settings', icon: SlidersHorizontal, permission: 'security:read' },
  { to: '/developer/log', label: 'Security log', icon: ScrollText, permission: 'security:read' },
] }

const STANDARD: MenuGroup = { key: 'standard', label: 'Standard parts', icon: Boxes, pages: [{ to: '/electrical', label: 'Electrical Head', icon: Boxes, permission: 'std:import' }] }
const PURCHASE: MenuGroup = { key: 'purchase', label: 'Purchase', icon: ShoppingCart, pages: [
  { to: '/purchase/main', label: 'Main sheet', icon: LayoutGrid },
  { to: '/purchase/quotations', label: 'Get quotation', icon: ReceiptText },
  { to: '/purchase/orders', label: 'Purchase orders', icon: PackageCheck },
  { to: '/purchase/receiving', label: 'Receiving', icon: Truck },
  { to: '/purchase/vendors', label: 'Vendors', icon: Building2, permission: 'vendors:read' },
] }
const DIRECTOR: readonly MenuGroup[] = [
  { key: 'orders', label: 'Orders', icon: Factory, pages: [
    { to: '/director', label: 'Orders', icon: Factory, permission: 'projects:read' },
    { to: '/director/std-orders', label: 'STD orders', icon: Boxes, permission: 'std:cancel' },
    { to: '/director/revisions', label: 'Revisions', icon: FilePenLine, permission: 'revisions:decide', count: 'revisions', alert: true },
  ] },
  { key: 'records', label: 'Directory', icon: BookUser, pages: [
    { to: '/director/vendors', label: 'Vendors', icon: Building2, permission: 'vendors:delete' },
    { to: '/director/employees', label: 'Employees', icon: Contact, permission: 'employees:read' },
    { to: '/director/machines', label: 'Machines', icon: Cog, permission: 'shopmachines:write' },
  ] },
]
const FLOOR: MenuGroup = { key: 'floor', label: 'Quality and assembly', icon: BadgeCheck, pages: [
  { to: '/quality', label: 'Quality', icon: BadgeCheck, permission: 'quality:read' },
  { to: '/assembly', label: 'Assembly', icon: Wrench, permission: 'assembly:read' },
] }
const MINOR: MenuGroup = { key: 'minor', label: 'Receiving', icon: PackageCheck, pages: [{ to: '/purchase-minor', label: 'Purchase Minor', icon: PackageCheck, permission: 'std:minor:receive' }] }

/** Pages that open from somewhere else than the menu. */
export const EXTRA_PAGES: readonly MenuPage[] = [{ to: '/batches', label: 'All batches', icon: Layers3, passing: true }]

/** Every page this account may open, under its heading. */
export function menuFor(has: (permission: string) => boolean, developer: boolean): MenuGroup[] {
  const groups = [
    ...(developer ? [DEVELOPER] : []),
    ...(has('parts.design:write') ? [DESIGN] : []),
    ...(has('parts.planning:write') ? PPC_STAGES : []),
    STANDARD,
    ...(has('std:purchase') ? [PURCHASE] : []),
    MINOR,
    ...DIRECTOR,
    FLOOR,
  ]
  return groups
    .map((group) => ({ ...group, pages: group.pages.filter((page) => !page.permission || has(page.permission)) }))
    .filter((group) => group.pages.length)
}

/** The page a path belongs to: a vendor profile belongs to Vendors, one order to Orders. */
export function pageOf(pages: readonly MenuPage[], pathname: string): MenuPage | undefined {
  return pages
    .filter((page) => pathname === page.to || (!page.end && pathname.startsWith(`${page.to}/`)))
    .sort((a, b) => b.to.length - a.to.length)[0]
}
