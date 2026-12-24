/**
 * Roles, permissions and the role → permission matrix. This is the single source of truth for
 * RBAC: routes check permissions, never role names, so a role's reach changes here only.
 */

export const ROLES = ['developer', 'director', 'designer', 'ppc', 'mechanist', 'quality', 'assembly', 'electrical', 'purchase', 'purchase_minor', 'shopfloor'] as const
export type Role = (typeof ROLES)[number]

export const ROLE_LABELS: Record<Role, string> = {
  developer: 'Developer',
  director: 'Director',
  designer: 'Designer',
  ppc: 'PPC',
  mechanist: 'Mechanist',
  quality: 'Quality',
  assembly: 'Assembly',
  electrical: 'Electrical Head',
  purchase: 'Purchase Major',
  purchase_minor: 'Purchase Minor',
  shopfloor: 'Job floor',
}

/** Permission catalog, grouped by bounded context: `resource:action`. */
export const PERMISSIONS = {
  // identity
  'users:read': 'View user accounts and roles',
  'users:manage': 'Create, rename and delete users, change roles, set passwords, enable or disable accounts',
  'devices:manage': 'Approve, rename and revoke devices and choose which accounts each device may sign in',
  'security:read': 'View security settings and the security log',
  'security:manage': 'Change security settings and account sign-in rules, and force sign-outs',
  'projects:read': 'View project details and client records',
  'projects:write': 'Create and edit projects',
  'projects:publish': 'Publish and complete projects, and put them on hold and resume them',
  'projects:delete': 'Delete projects and restore deleted ones',
  'employees:read': 'View the employee directory',
  'employees:write': 'Add, edit, hold, delete and restore employees, and move older machinists into the directory',
  // engineering (Designer)
  'machines:read': 'View machines and assemblies',
  'parts:read': 'View part lists',
  'parts.design:write': 'Edit design fields of parts (number, name, assembly, material, treatment)',
  'parts:import': 'Import MFG lists',
  'parts:create': 'Add a single part to a published project',
  'drawings:read': 'Open PDF drawings and STEP files',
  'drawings:download': 'Download original PDF drawings',
  'drawings:upload': 'Upload or replace PDF drawings and STEP files',
  'revisions:decide': 'Approve or reject drawing revisions and choose whether parts are reordered',
  'sheet-history:read': 'View sheet and part change history',
  // planning (PPC)
  'parts.planning:write': 'Set routes, raw material, machine settings (machinist, setup, availability) and delivery status',
  'machinists:read': 'View the machinists (employees with the role Machinist)',
  'machinists:write': 'Set what each machinist can run (skills)',
  'shopmachines:write': 'Add physical machines and edit their code, type and setup time',
  'shopfloor:read': 'View every machine\'s work on the shop-floor screen',
  'shopfloor:write': 'Take a quick job or mark running machine work done on the shared Job Floor screen',
  // procurement (PPC)
  'vendors:read': 'View the vendor directory',
  'vendors:create': 'Create vendor records',
  'vendors:write': 'Edit vendor details',
  'vendors:delete': 'Delete vendors that are not on open parts',
  'quotations:write': 'Choose vendors, record prices and pick the winning quotation',
  'rfq:send': 'Email requests for quotation',
  'orders:send': 'Email purchase orders',
  'orders:cancel': 'Cancel vendor purchase orders, chosen vendors and RFQs, and email the vendor',
  'quality.returns:write': 'Confirm Quality returns, track rework at the vendor and start re-orders',
  // standard parts
  'std:read': 'View standard parts for the assigned workspace',
  'std:import': 'Import standard parts for a machine order',
  'std:approve': 'Approve standard-part shortages and correct stock before ordering',
  'std:assign': 'Assign standard parts to Purchase accounts',
  'std:purchase': 'Source and order assigned standard parts',
  'std:receive': 'Record receipts of assigned standard parts',
  'std:minor:receive': 'Receive assigned minor standard parts directly',
  'std:cancel': 'Cancel standard-part purchase orders and withdraw RFQs, and email the vendor',
  // quality
  'quality:read': 'View the Quality inspection board and finding photos',
  'quality:inspect': 'Record OK, Rework and Reject verdicts on received parts',
  // assembly
  'assembly:read': 'View the Assembly board',
  'assembly:write': 'Start and complete builds and raise part issues',
} as const
export type Permission = keyof typeof PERMISSIONS
export const ALL_PERMISSIONS = Object.keys(PERMISSIONS) as Permission[]

/**
 * What each role may do. The Developer runs the Developer panel only and never sees business data (a Developer
 * account can't hold another role). Machinists use the shared Job Floor screen.
 * Quality, Assembly and the Director
 * view drawings and previews through the page viewer only (no drawings:download) and never read the part sheets.
 */
export const ROLE_PERMISSIONS: Record<Role, readonly Permission[]> = {
  developer: ['users:read', 'users:manage', 'devices:manage', 'security:read', 'security:manage'],
  designer: ['machines:read', 'parts:read', 'parts.design:write', 'parts:import', 'parts:create', 'drawings:read', 'drawings:download', 'drawings:upload', 'sheet-history:read'],
  ppc: ['machines:read', 'parts:read', 'drawings:read', 'parts.planning:write', 'machinists:read', 'machinists:write', 'vendors:read', 'quotations:write', 'rfq:send', 'orders:send', 'sheet-history:read', 'quality.returns:write'],
  director: ['projects:read', 'projects:write', 'projects:publish', 'projects:delete', 'parts:create', 'drawings:read', 'vendors:read', 'vendors:create', 'vendors:write', 'vendors:delete', 'orders:cancel', 'revisions:decide', 'shopmachines:write', 'employees:read', 'employees:write'],
  mechanist: ['shopfloor:read', 'shopfloor:write', 'drawings:read'],
  quality: ['quality:read', 'quality:inspect', 'drawings:read'],
  assembly: ['assembly:read', 'assembly:write', 'drawings:read'],
  electrical: ['std:read', 'std:import', 'std:approve', 'std:assign'],
  purchase: ['std:read', 'std:purchase', 'std:receive', 'std:cancel', 'vendors:read', 'vendors:create', 'vendors:write'],
  purchase_minor: ['std:read', 'std:minor:receive'],
  // The shared Job Floor account can take quick jobs and mark running work done; drawings open in the page viewer only.
  shopfloor: ['shopfloor:read', 'shopfloor:write', 'drawings:read'],
}

export function permissionsFor(roles: readonly Role[]): Permission[] {
  const granted = new Set(roles.flatMap((role) => ROLE_PERMISSIONS[role]))
  return ALL_PERMISSIONS.filter((permission) => granted.has(permission))
}

export interface Workspace {
  key: string
  label: string
  /** Client route of the dashboard. */
  path: string
  role: Role
}

/** Dashboards a signed-in user can open, derived from permissions so the app can route each role. */
export const WORKSPACES: readonly Workspace[] = [
  { key: 'designer', label: 'Designer', path: '/designer', role: 'designer' },
  { key: 'ppc', label: 'PPC', path: '/ppc', role: 'ppc' },
  { key: 'developer', label: 'Developer', path: '/developer', role: 'developer' },
  { key: 'director', label: 'Director', path: '/director', role: 'director' },
  { key: 'mechanist', label: 'Job floor', path: '/floor', role: 'mechanist' },
  { key: 'quality', label: 'Quality', path: '/quality', role: 'quality' },
  { key: 'assembly', label: 'Assembly', path: '/assembly', role: 'assembly' },
  { key: 'electrical', label: 'Electrical Head', path: '/electrical', role: 'electrical' },
  { key: 'purchase', label: 'Purchase Major', path: '/purchase', role: 'purchase' },
  { key: 'purchase_minor', label: 'Purchase Minor', path: '/purchase-minor', role: 'purchase_minor' },
  { key: 'shopfloor', label: 'Job floor', path: '/floor', role: 'shopfloor' },
]

export function workspacesFor(roles: readonly Role[]) {
  return WORKSPACES.filter((workspace) => roles.includes(workspace.role)).map(({ key, label, path }) => ({ key, label, path }))
}

/** The user's roles whose dashboards are not built yet. */
export function comingSoonFor(roles: readonly Role[]) {
  return roles.filter((role) => ROLE_PERMISSIONS[role].length === 0).map((role) => ({ role, label: ROLE_LABELS[role] }))
}

export const isRole = (value: string): value is Role => (ROLES as readonly string[]).includes(value)
