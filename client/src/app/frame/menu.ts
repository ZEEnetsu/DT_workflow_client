import { I, type IconType } from '../../shared/ui/icons'
import type { PpcCounts } from '../../domain/ppc-stages'

export interface MenuPage {
  to: string
  label: string
  icon: IconType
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
export interface MenuGroup { key: string; label: string; icon: IconType; pages: MenuPage[] }
export type MenuCounts = PpcCounts & { drawings: number; revisions: number; devices: number }

const DESIGN: MenuGroup = { key: 'design', label: 'Design', icon: I.sheet, pages: [{ to: '/designer', label: 'Designer', icon: I.sheet, count: 'drawings' }] }

/** PPC pages in the order a part moves through them; every page belongs to one stage. */
export const PPC_STAGES: readonly MenuGroup[] = [
  { key: 'plan', label: 'Plan', icon: I.plan, pages: [
    { to: '/ppc', end: true, label: 'Production planning', icon: I.plan, count: 'plan' },
    { to: '/ppc/operations', label: 'Operation planning', icon: I.flow, count: 'operations' },
    { to: '/ppc/machines', label: 'Machine planning', icon: I.cog, permission: 'machinists:read' },
  ] },
  { key: 'source', label: 'Source', icon: I.quote, pages: [
    { to: '/ppc/quotations', label: 'Get quotation', icon: I.quote, count: 'quotations' },
    { to: '/ppc/orders', label: 'Purchase orders', icon: I.cart, count: 'orders' },
    { to: '/ppc/po-register', label: 'PO register', icon: I.clipboard },
    { to: '/ppc/rfq-register', label: 'RFQ register', icon: I.mail },
  ] },
  { key: 'receive', label: 'Receive', icon: I.truck, pages: [
    { to: '/ppc/receiving', label: 'Vendor - Receiving', icon: I.truck, count: 'receiving', alert: true },
    { to: '/ppc/machining', label: 'In-house - Receiving', icon: I.part, count: 'machining' },
  ] },
  { key: 'quality', label: 'Quality', icon: I.back, pages: [{ to: '/ppc/quality-returns', label: 'Quality returns', icon: I.back, permission: 'quality.returns:write', count: 'returns' }] },
  { key: 'directory', label: 'Directory', icon: I.shop, pages: [
    { to: '/ppc/vendors', label: 'Vendors', icon: I.shop },
    { to: '/ppc/machinists', label: 'Machinists', icon: I.user, permission: 'machinists:read' },
  ] },
]

/** The Developer panel: who may sign in where, and the security settings around it. */
const DEVELOPER: MenuGroup = { key: 'developer', label: 'Developer', icon: I.shieldOk, pages: [
  { to: '/developer/devices', label: 'Devices', icon: I.device, permission: 'devices:manage', count: 'devices', alert: true },
  { to: '/developer/accounts', label: 'Accounts', icon: I.users, permission: 'users:read' },
  { to: '/developer/matrix', label: 'Access matrix', icon: I.grid, permission: 'devices:manage' },
  { to: '/developer/settings', label: 'Security settings', icon: I.cog, permission: 'security:read' },
  { to: '/developer/log', label: 'Security log', icon: I.history, permission: 'security:read' },
] }

const STANDARD: MenuGroup = { key: 'standard', label: 'Standard parts', icon: I.part, pages: [{ to: '/electrical', label: 'Electrical Head', icon: I.part, permission: 'std:import' }] }
/** Purchase Major pages in the order an STD item moves through them, headed like the PPC stages. */
const PURCHASE: readonly MenuGroup[] = [
  { key: 'purchase-overview', label: 'Overview', icon: I.sheet, pages: [
    { to: '/purchase/main', label: 'Main sheet', icon: I.sheet },
  ] },
  { key: 'purchase-source', label: 'Source', icon: I.quote, pages: [
    { to: '/purchase/quotations', label: 'Get quotation', icon: I.quote },
    { to: '/purchase/orders', label: 'Purchase orders', icon: I.cart },
    { to: '/purchase/po-register', label: 'PO register', icon: I.clipboard },
    { to: '/purchase/rfq-register', label: 'RFQ register', icon: I.mail },
  ] },
  { key: 'purchase-receive', label: 'Receive', icon: I.truck, pages: [
    { to: '/purchase/receiving', label: 'Receiving', icon: I.truck },
  ] },
  { key: 'purchase-directory', label: 'Directory', icon: I.shop, pages: [
    { to: '/purchase/vendors', label: 'Vendors', icon: I.shop, permission: 'vendors:read' },
  ] },
]
const DIRECTOR: readonly MenuGroup[] = [
  { key: 'orders', label: 'Orders', icon: I.sheet, pages: [
    { to: '/director', label: 'Orders', icon: I.sheet, permission: 'projects:read' },
    { to: '/director/po-register', label: 'PO register', icon: I.clipboard, permission: 'orders:cancel' },
    { to: '/director/rfq-register', label: 'RFQ register', icon: I.mail, permission: 'orders:cancel' },
    { to: '/director/revisions', label: 'Revisions', icon: I.turn, permission: 'revisions:decide', count: 'revisions', alert: true },
  ] },
  { key: 'records', label: 'Directory', icon: I.shop, pages: [
    { to: '/director/vendors', label: 'Vendors', icon: I.shop, permission: 'vendors:delete' },
    { to: '/director/employees', label: 'Employees', icon: I.user, permission: 'employees:read' },
    { to: '/director/machines', label: 'Machines', icon: I.cog, permission: 'shopmachines:write' },
  ] },
]
const FLOOR: MenuGroup = { key: 'floor', label: 'Quality and assembly', icon: I.check, pages: [
  { to: '/quality', label: 'Quality', icon: I.check, permission: 'quality:read' },
  { to: '/assembly', label: 'Assembly', icon: I.fit, permission: 'assembly:read' },
] }
const MINOR: MenuGroup = { key: 'minor', label: 'Receiving', icon: I.truck, pages: [{ to: '/purchase-minor', label: 'Purchase Minor', icon: I.truck, permission: 'std:minor:receive' }] }

/** Pages that open from somewhere else than the menu. */
export const EXTRA_PAGES: readonly MenuPage[] = [{ to: '/batches', label: 'All batches', icon: I.layers, passing: true }]

/** Every page this account may open, under its heading. */
export function menuFor(has: (permission: string) => boolean, developer: boolean): MenuGroup[] {
  const groups = [
    ...(developer ? [DEVELOPER] : []),
    ...(has('parts.design:write') ? [DESIGN] : []),
    ...(has('parts.planning:write') ? PPC_STAGES : []),
    STANDARD,
    ...(has('std:purchase') ? PURCHASE : []),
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
