import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router'
import { describe, expect, it } from 'vitest'
import { App } from './App'
import { DemoProvider } from '../state/store'
import { AuthProvider, type Profile } from '../state/auth'
import { createSeedState, defaultVendorFlow } from '../data/demo'
import type { AppState, InspectionLot, PartQuality } from '../domain/types'

const profile: Profile = {
  user: { id: 'test', loginId: 'tester', displayName: 'Test User', roles: ['designer', 'ppc'] },
  permissions: ['parts:read', 'parts.design:write', 'parts.planning:write'],
  workspaces: [{ key: 'designer', label: 'Designer', path: '/designer' }, { key: 'ppc', label: 'PPC', path: '/ppc' }],
  comingSoon: [],
}

function renderRoute(path: string, authProfile: Profile | null = profile, state = createSeedState()) {
  return renderToStaticMarkup(
    <MemoryRouter initialEntries={[path]}>
      <AuthProvider initialProfile={authProfile}><DemoProvider initialState={state} initialReady><App /></DemoProvider></AuthProvider>
    </MemoryRouter>,
  )
}

describe('role routes and visible controls', () => {
  it('shows Electrical Head the global STD order picker', () => {
    const electrical: Profile = { ...profile, user: { ...profile.user, roles: ['electrical'] }, permissions: ['std:read', 'std:import', 'std:approve', 'std:assign'], workspaces: [{ key: 'electrical', label: 'Electrical Head', path: '/electrical' }] }
    const page = renderRoute('/electrical', electrical)
    expect(page).toContain('Machine order: none. Change order')
    expect(page).toContain('Standard parts')
    expect(page).not.toContain('Select model')
  })
  it('gives Purchase Minor a single sheet shell without a sidebar or machine picker', () => {
    const minor: Profile = { ...profile, user: { ...profile.user, roles: ['purchase_minor'] }, permissions: ['std:read', 'std:minor:receive'], workspaces: [{ key: 'purchase_minor', label: 'Purchase Minor', path: '/purchase-minor' }] }
    const page = renderRoute('/purchase-minor', minor)
    expect(page).toContain('Minor parts')
    expect(page).toContain('aria-label="Account options"')
    expect(page).toContain('aria-label="Dark mode"')
    expect(page).not.toContain('<aside')
    expect(page).not.toContain('Machine order:')
    expect(page).not.toContain('Purchase orders')
    expect(renderRoute('/purchase/quotations', minor)).toContain('Access denied')
    expect(renderRoute('/purchase/main', minor)).toContain('Access denied')
  })
  it('guides Designer and PPC when no project has been published', () => {
    const state = { ...createSeedState(), machines: [], parts: [], selectedMachineCode: '' }
    for (const route of ['/designer', '/ppc', '/ppc/quotations', '/ppc/orders']) {
      const page = renderRoute(route, profile, state)
      expect(page).toContain('Waiting for a published project')
      expect(page).not.toContain('Send all pending')
    }
  })
  it('shows the shared login and protects a direct workspace URL', () => {
    expect(renderRoute('/login', null)).toContain('Every part has a history.')
    expect(renderRoute('/login?switch=1', null)).toContain('Switch account.')
    expect(renderRoute('/designer', null)).not.toContain('Design control')
    const ppcOnly: Profile = { ...profile, user: { ...profile.user, roles: ['ppc'] }, permissions: ['parts:read', 'parts.planning:write'], workspaces: [{ key: 'ppc', label: 'PPC', path: '/ppc' }] }
    expect(renderRoute('/designer', ppcOnly)).toContain('Access denied')
    expect(renderRoute('/ppc', ppcOnly)).toContain('Production planning')
  })

  it('shows the Machinists page link only to accounts that manage the roster', () => {
    expect(renderRoute('/ppc')).not.toContain('href="/ppc/machinists"')
    const ppc: Profile = { ...profile, permissions: [...profile.permissions, 'machinists:read', 'machinists:write'] }
    expect(renderRoute('/ppc', ppc)).toContain('href="/ppc/machinists"')
  })

  it('shows an operation sheet edited in its cells only to PPC', () => {
    const page = renderRoute('/ppc/operations')
    expect(page).toContain('Operation planning')
    expect(page).toContain('Operation route sheet')
    expect(page).toContain('Part no. / part name')
    expect(page).toContain('>OP1</th>')
    expect(page).toContain('>OP5</th>')
    expect(page).toContain('Add operation')
    expect(renderRoute('/ppc/operations', { ...profile, permissions: ['parts:read'] })).toContain('Access denied')
  })

  it('lists machine planning under Plan for PPC with the machinist directory, and nowhere else', () => {
    const ppc: Profile = { ...profile, permissions: [...profile.permissions, 'machinists:read', 'machinists:write'] }
    const page = renderRoute('/ppc/machines', ppc)
    expect(page).toContain('href="/ppc/machines"')
    expect(page).toContain('Machine planning')
    expect(renderRoute('/ppc', profile)).not.toContain('href="/ppc/machinist-plan"')
    expect(renderRoute('/ppc/machines', { ...profile, permissions: ['parts:read'] })).toContain('Access denied')
  })

  it('links the login to public Privacy Policy and Terms of Service pages', () => {
    const login = renderRoute('/login', null)
    expect(login).toContain('href="/terms"')
    expect(login).toContain('href="/privacy"')
    expect(renderRoute('/privacy', null)).toContain('Back to sign in')
    expect(renderRoute('/terms', null)).toContain('Terms of Service')
    expect(renderRoute('/privacy')).toContain('Back to workspace')
  })

  it('shows account actions and machine-specific sample downloads only in Designer', () => {
    const designer = renderRoute('/designer')
    const ppc = renderRoute('/ppc')
    expect(designer).toContain('aria-label="Account options"')
    expect(designer).toContain('Sample workbooks')
    expect(designer).toContain('href="/api/imports/samples/5069/MFG"')
    expect(designer).toContain('href="/api/imports/samples/5070/MFG"')
    expect(ppc).not.toContain('Sample workbooks')
  })

  it('opens the machinist work page only with machine-work permission', () => {
    const mechanist: Profile = { ...profile, user: { ...profile.user, roles: ['mechanist'] }, permissions: ['machine.work:read', 'machine.work:write'], workspaces: [{ key: 'mechanist', label: 'Mechanist', path: '/mechanist' }] }
    const page = renderRoute('/mechanist', mechanist)
    expect(page).toContain('My machine work')
    expect(page).not.toContain('Design control')
    expect(renderRoute('/mechanist', { ...mechanist, permissions: [] })).toContain('Access denied')
  })
  it('opens the Developer panel for a Developer and keeps everyone else out of it', () => {
    const developer: Profile = { user: { ...profile.user, roles: ['developer'] }, permissions: ['users:read', 'users:manage', 'devices:manage', 'security:read', 'security:manage'], workspaces: [{ key: 'developer', label: 'Developer', path: '/developer' }], comingSoon: [] }
    const page = renderRoute('/developer/devices', developer)
    for (const link of ['/developer/devices', '/developer/accounts', '/developer/matrix', '/developer/settings', '/developer/log']) expect(page).toContain(`href="${link}"`)
    expect(page).toContain('Loading devices')
    expect(page).not.toContain('href="/designer"')
    expect(renderRoute('/developer/settings', profile)).toContain('Access denied')
  })
  it('asks for a new password before any workspace opens', () => {
    const page = renderRoute('/ppc', { ...profile, permissions: [], workspaces: [], mustChangePassword: true })
    expect(page).toContain('Choose a new password')
    expect(page).not.toContain('Production planning')
  })
  it('opens the Quality board for Quality without the workspace gate or machine picker', () => {
    const quality: Profile = { user: { ...profile.user, roles: ['quality'] }, permissions: ['quality:read', 'quality:inspect', 'drawings:read'], workspaces: [{ key: 'quality', label: 'Quality', path: '/quality' }], comingSoon: [] }
    const page = renderRoute('/quality', quality, { ...createSeedState(), parts: [] })
    expect(page).toContain('href="/quality"')
    expect(page).toContain('Quality inspection')
    expect(page).toContain('aria-label="Loading quality board"')
    expect(page).not.toContain('Loading workspace')
    expect(page).not.toContain('Change batch')
    expect(page).not.toContain('href="/designer"')
    expect(renderRoute('/quality', profile)).toContain('Access denied')
    expect(page).not.toContain('title="Assembly"')
  })
  it('opens the Assembly board on assembly:read, without the workspace gate or machine picker', () => {
    const assembly: Profile = { user: { ...profile.user, roles: ['assembly'] }, permissions: ['assembly:read', 'assembly:write', 'drawings:read'], workspaces: [{ key: 'assembly', label: 'Assembly', path: '/assembly' }], comingSoon: [] }
    const page = renderRoute('/assembly', assembly, { ...createSeedState(), parts: [] })
    expect(page).toMatch(/<a title="Assembly" aria-current="page"[^>]*href="\/assembly"/)
    expect(page).toContain('Assembly board')
    expect(page).toContain('<strong aria-current="page">Assembly</strong>')
    expect(page).toContain('aria-label="Loading assembly board"')
    expect(page).not.toContain('aria-label="Empty workspace"')
    expect(page).not.toContain('Loading workspace')
    expect(page).not.toContain('Change batch')
    expect(page).not.toContain('href="/quality"')
    expect(page).not.toContain('href="/designer"')
    // The role alone opens nothing: the page and its link follow the permission.
    const roleOnly: Profile = { ...assembly, permissions: [] }
    expect(renderRoute('/assembly', roleOnly)).toContain('Access denied')
    expect(renderRoute('/assembly', roleOnly)).not.toContain('title="Assembly"')
    expect(renderRoute('/assembly', profile)).toContain('Access denied')
  })

  it('shows Designer upload and file columns only in the Designer panel', () => {
    const designer = renderRoute('/designer')
    const ppc = renderRoute('/ppc')
    expect(designer).toContain('Upload MFG list')
    expect(designer).toContain('Drawing PDF')
    expect(designer).toContain('Other files')
    expect(designer).toContain('Upload PDF for 5069-001-003')
    expect(designer).toContain('Upload STEP for 5069-001-001')
    expect(designer).toContain('Upload DXF for 5069-001-001')
    expect(designer).toContain('5069-001')
    expect(designer).toContain('Change batch')
    expect(ppc).toContain('View PDF')
    // Planning routes parts; receiving vendor orders is on Receiving.
    expect(ppc).toContain('>Next step</th>')
    expect(ppc).not.toContain('Vendor unit price')
    expect(renderRoute('/ppc/receiving')).toContain('>Receiving date</th>')
    expect(ppc).not.toContain('Upload MFG list')
    expect(ppc).not.toContain('STEP file</th>')
    expect(ppc).not.toContain('Hardening</th>')
  })

  it('shows a Preview column right after Part no. on every part sheet', () => {
    const designer = renderRoute('/designer')
    expect(designer).toContain('title="Select every Preview cell"')
    expect(designer).toContain('Upload PNG for 5069-001-001')
    expect(designer.indexOf('Select every Part no. cell')).toBeLessThan(designer.indexOf('Select every Preview cell'))
    for (const route of ['/ppc', '/ppc/quotations', '/ppc/orders']) {
      const page = renderRoute(route)
      expect(page).toMatch(/Part no\.<\/th><th[^>]*>Preview<\/th>/)
    }
  })

  it('tells PPC how many imported parts still wait for a drawing', () => {
    // A PPC-only account receives no parts without drawings, only a count per machine.
    const seed = createSeedState()
    const page = renderRoute('/ppc', profile, { ...seed, parts: seed.parts.filter((part) => part.machineCode !== seed.selectedMachineCode), awaitingDrawings: { [seed.selectedMachineCode]: 4 } })
    expect(page).toContain('4 waiting for a Designer PDF')
    expect(page).toContain('No drawing-ready parts yet · 4 waiting for a Designer PDF')
  })

  it('gives the Director the Employees and Machines pages, and nobody else', () => {
    const director: Profile = { ...profile, user: { ...profile.user, roles: ['director'] }, permissions: ['projects:read', 'shopmachines:write', 'employees:read', 'employees:write'], workspaces: [{ key: 'director', label: 'Director', path: '/director' }] }
    const page = renderRoute('/director/employees', director)
    expect(page).toContain('href="/director/employees"')
    expect(page).toContain('href="/director/machines"')
    expect(page).toContain('Employee records')
    expect(renderRoute('/ppc')).not.toContain('href="/director/employees"')
    expect(renderRoute('/ppc')).not.toContain('href="/director/machines"')
    expect(renderRoute('/director/employees')).toContain('Access denied')
    expect(renderRoute('/director/machines')).toContain('Access denied')
  })

  it('routes to the vendor directory and detail screens', () => {
    expect(renderRoute('/ppc/vendors')).toContain('VEN-007')
    // The profile loads its own data (VendorProfile.test.tsx covers its content).
    expect(renderRoute('/ppc/vendors/VEN-001')).toContain('aria-label="Loading vendor"')
  })

  it('keeps icon-only row actions accessible on each table', () => {
    const designer = renderRoute('/designer')
    const ppc = renderRoute('/ppc')
    const vendors = renderRoute('/ppc/vendors')
    expect(designer).toContain('aria-label="Open 5069-001-001 row"')
    expect(ppc).toContain('aria-label="Open 5069-001-001 details"')
    expect(vendors).toContain('aria-label="Open vendor Apex Precision Works"')
    expect(designer).not.toContain('>Edit row</button>')
    expect(ppc).not.toContain('>Open row</button>')
  })

  it('renders both registers as editable sheets with a sheet history control', () => {
    const designer = renderRoute('/designer')
    const ppc = renderRoute('/ppc')
    expect(designer).toContain('data-cell="mfg-01::partName"')
    expect(designer).toContain('data-cell="mfg-01::priority"')
    expect(designer).toContain('title="Select every Priority cell"')
    expect(designer).toContain('Sheet history')
    // Cell selection replaced row checkboxes, and dropdowns are no longer native selects in cells.
    expect(designer).not.toContain('type="checkbox"')
    expect(designer).not.toContain('<select class="absolute')
    expect(ppc).toContain('data-cell="mfg-01::route"')
    expect(ppc).not.toContain('data-cell="mfg-01::material.supplier"')
    expect(ppc).toContain('Sheet history')
    // Raw material cells live on inhouse - receiving, on the same PPC sheet.
    const machining = renderRoute('/ppc/machining')
    expect(machining).toContain('data-cell="mfg-01::material.supplier"')
    expect(machining).toContain('Sheet history')
    expect(machining).not.toContain('data-cell="mfg-01::material.assignedMachinist"')
  })

  it('groups PPC pages by stage: flat for a PPC-only account, inside a PPC menu for an account with other workspaces', () => {
    const ppcOnly: Profile = { ...profile, user: { ...profile.user, roles: ['ppc'] }, permissions: ['parts:read', 'parts.planning:write', 'quality.returns:write', 'machinists:read'], workspaces: [{ key: 'ppc', label: 'PPC', path: '/ppc' }] }
    const flat = renderRoute('/ppc/quotations', ppcOnly)
    expect(flat).not.toContain('aria-controls="ppc-nav"')
    expect(flat).not.toContain('>WORKSPACES<')
    expect([...flat.matchAll(/role="group" aria-label="([^"]+)"/g)].map((match) => match[1])).toEqual(['Plan', 'Source', 'Receive', 'Quality', 'Directory'])
    const order = ['/ppc"', '/ppc/quotations"', '/ppc/orders"', '/ppc/receiving"', '/ppc/machining"', '/ppc/quality-returns"', '/ppc/vendors"', '/ppc/machinists"'].map((href) => flat.indexOf(`href="${href}`))
    expect(order.every((at, index) => at > 0 && (index === 0 || at > order[index - 1]))).toBe(true)
    // Breadcrumb: Workspace › PPC › Source › Get quotation.
    expect(flat).toMatch(/<span[^>]*>PPC<\/span>.*<span[^>]*>Source<\/span>.*<strong aria-current="page">Get quotation<\/strong>/)
    // Inhouse receiving counts what PPC must do: 5069-001 material is late, 5069-006 still needs ordering.
    const machiningLink = flat.slice(flat.indexOf('href="/ppc/machining"'), flat.indexOf('</a>', flat.indexOf('href="/ppc/machining"')))
    expect(machiningLink).toMatch(/inhouse - receiving<\/span><span class="[^"]*">2<\/span>$/)
    // An account with other workspaces keeps one PPC menu with the same stages inside.
    const grouped = renderRoute('/ppc/quotations')
    expect(grouped).toContain('aria-controls="ppc-nav"')
    expect(grouped).toContain('>WORKSPACES<')
    expect([...grouped.matchAll(/role="group" aria-label="([^"]+)"/g)].map((match) => match[1])).toEqual(['Plan', 'Source', 'Receive', 'Directory'])
  })

  it('tracks sent purchase orders on Receiving, grouped by PO, and flags delayed ones in the menu', () => {
    const seed = createSeedState()
    const sent = (id: string, expectedDate: string, deliveryStatus: 'Ordered' | 'Received') => (part: AppState['parts'][number]) => part.id === id
      ? { ...part, ppc: { route: 'Vendor' as const, vendor: { ...defaultVendorFlow(), sourcing: 'Direct' as const, selectedVendorCodes: ['VEN-002'], quotes: [{ vendorCode: 'VEN-002', price: '5200', expectedDate }], winningVendorCode: 'VEN-002', orderSentAt: '2026-10-01T05:00:00.000Z', poNumber: 'PO-26-00011', orderDate: '2026-10-01', deliveryStatus } } }
      : part
    const state = { ...seed, parts: seed.parts.map(sent('mfg-05', '2026-10-05', 'Ordered')).map(sent('mfg-04', '2099-01-20', 'Ordered')) }
    const page = renderRoute('/ppc/receiving?part=mfg-05', profile, state)
    expect(page).toContain('PPC / Receive / 5069')
    expect(page).toContain('PO-26-00011')
    expect(page).toContain('Meridian Toolcraft')
    expect(page).toContain('0 of 10 pcs received')
    expect(page).toMatch(/d late</)
    // Order Date, Due Date, Status, quantity progress and Receiving Date are visible on the sheet.
    expect(page).toMatch(/>Order date<\/th>.*>Due date<\/th>.*>Status<\/th>.*>Received \/ PO<\/th>.*>Receiving date<\/th>/)
    expect(page).toContain('1 Oct')
    expect(page).not.toContain('data-cell="mfg-05::vendor.orderDate"')
    expect(page).toContain('data-cell="mfg-05::vendor.revisedDate"')
    expect(page).toContain('data-cell="mfg-05::vendor.deliveryStatus"')
    // Past its due day and not received: Delayed.
    expect(page).toMatch(/>Delayed<\/span>/)
    // The linked part is highlighted.
    expect(page).toMatch(/data-selected="true" data-part-row="mfg-05"/)
    // One part is past its due day: the Vendor - Receiving count is red.
    const link = page.slice(page.indexOf('href="/ppc/receiving"'), page.indexOf('</a>', page.indexOf('href="/ppc/receiving"')))
    expect(link).toMatch(/Vendor - Receiving<\/span><span class="[^"]*bg-\[#d9445a\][^"]*">1<\/span>$/)
    expect(renderRoute('/ppc/receiving')).toContain('No purchase orders sent on this machine yet.')
  })

  it('groups PPC pages under one sidebar menu and adds the quotation sheet', () => {
    const page = renderRoute('/ppc/quotations')
    expect(page).toContain('aria-controls="ppc-nav"')
    expect(page).toContain('href="/ppc/quotations"')
    expect(page).toContain('href="/ppc/vendors"')
    expect(page).toContain('Get quotation')
    for (const slot of [1, 2, 3, 4, 5]) expect(page).toContain(`>Vendor ${slot}</th>`)
    // Seeded vendor-route parts: 5069-003-001 has vendors chosen, 5069-002-002 already has an RFQ out.
    expect(page).toContain('data-cell="mfg-03::vendor.0"')
    // 5069-003-001 has two chosen vendors with no RFQ yet; 5069-002-002 already emailed both of its vendors.
    expect(page).toContain('aria-label="Send RFQ for 5069-003-001"')
    expect(page).toContain('Send RFQ (2)')
    expect(page).toContain('Send the RFQ to this vendor first. Prices are recorded from vendor replies.')
    expect(page).toContain('RFQ sent to this vendor on')
    expect(page).toContain('data-cell="mfg-05::winner"')
    expect(page).toContain('data-cell="mfg-05::winner.date"')
    expect(page).toContain('role="switch"')
  })

  it('wraps the sidebar nav with scroll fades and explains disabled send buttons', () => {
    const page = renderRoute('/ppc/quotations')
    expect(page).toMatch(/data-start="false" data-end="false"><nav/)
    expect(page.match(/class="pointer-events-none absolute z-10 opacity-0[^"]*" aria-hidden="true"/g)).toHaveLength(2)
    // Before the mail server answers, the send buttons are disabled with a reason.
    expect(page).toContain('title="Checking the mail server…"')
  })

  it('lists locked winners on the Purchase orders page with a send action', () => {
    const page = renderRoute('/ppc/orders')
    expect(page).toContain('href="/ppc/orders"')
    expect(page).toContain('<strong aria-current="page">Purchase orders</strong>')
    // Seeded 5069-003-002 has winner Meridian Toolcraft with a price and delivery date.
    expect(page).toContain('5069-003-002')
    expect(page).toContain('Meridian Toolcraft')
    expect(page).toContain('aria-label="Send order for 5069-003-002"')
  })

})

describe('PPC quality returns', () => {
  const at = '2026-10-14T06:30:00.000Z'
  const ledger = { required: 2, ok: 1, awaiting: 0, reworkToConfirm: 0, rejectToConfirm: 1, atVendor: 0, reordered: 0, originalPending: 0, shortfall: 0 }
  const lot = (id: string, extra: Partial<InspectionLot> = {}): InspectionLot => ({ id, round: 1, source: 'Delivery', qty: 2, deliveredAt: at, deliveredBy: 'Rahul Mehta', verdict: { counts: { ok: 1, rework: 0, reject: 1 }, findings: { reject: { defects: ['Dimension'], remark: 'Oversize', photos: [] } }, at, by: 'Quality Lead', byId: 'q' }, ...extra })
  const quality = (lots: InspectionLot[], extra: Partial<PartQuality> = {}): PartQuality => ({ revision: 1, lots, reworks: [], issues: [], ledger, ...extra })
  const delivered = { ...defaultVendorFlow(), sourcing: 'Direct' as const, selectedVendorCodes: ['VEN-001'], quotes: [{ vendorCode: 'VEN-001', price: '500', expectedDate: '2026-10-10' }], winningVendorCode: 'VEN-001', orderSentAt: at, poNumber: 'PO-26-00002', orderDate: '2026-10-14', deliveryStatus: 'Received' as const }
  // 5069-003-002 waits for PPC, 5070's part has a re-order PPC can start, 5069-003-001 is being re-ordered (1 of 2),
  // and the completed project's return does not count.
  const withReturns = (): AppState => {
    const state = createSeedState()
    return { ...state, parts: state.parts.map((part) => part.id === 'mfg-05' ? { ...part, quality: quality([lot('l1')]) }
      : part.id === 'mfg-5070-01' ? { ...part, ppc: { route: 'Vendor', vendor: delivered }, quality: quality([lot('l2', { finalizedAt: at })], { reorderBacklog: { qty: 1, lotIds: ['l2'] }, ledger: { ...ledger, rejectToConfirm: 0, reordered: 1 } }) }
      : part.id === 'mfg-03' ? { ...part, ppc: { ...part.ppc, vendor: { ...part.ppc.vendor!, orderQty: 1, reorder: { lotIds: ['l0'], startedAt: at, startedBy: 'Rahul Mehta' } }, vendorHistory: [{ flow: delivered, archivedAt: at, archivedBy: 'Rahul Mehta', reason: 'Quality reject' }] } }
      : part.id === 'mfg-5071-01' ? { ...part, quality: quality([lot('l3')]) }
      : part) }
  }
  const ppc: Profile = { ...profile, user: { ...profile.user, roles: ['ppc'] }, permissions: ['parts:read', 'parts.planning:write', 'quality.returns:write'], workspaces: [{ key: 'ppc', label: 'PPC', path: '/ppc' }] }
  const navLink = (page: string) => page.slice(page.indexOf('href="/ppc/quality-returns"'), page.indexOf('</a>', page.indexOf('href="/ppc/quality-returns"')))

  it('adds Quality returns to the PPC menu, counting verdicts to confirm and startable re-orders on every active machine', () => {
    const page = renderRoute('/ppc/quality-returns', ppc, withReturns())
    expect(navLink(page)).toContain('Quality returns')
    expect(navLink(page)).toMatch(/>2<\/span>$/)
    expect(page).toContain('<strong aria-current="page">Quality returns</strong>')
    // The page covers every active machine, so the machine picker is not shown there.
    expect(page).not.toContain('Change batch"')
    expect(renderRoute('/ppc', ppc, withReturns())).toContain('Change batch"')
    // Without the permission there is no link and the page is closed.
    expect(renderRoute('/ppc', profile, withReturns())).not.toContain('href="/ppc/quality-returns"')
    expect(renderRoute('/ppc/quality-returns', profile, withReturns())).toContain('Access denied')
  })

  it('shows the order quantity and a Re-order badge on Get quotation, and the Quality chips on Production planning', () => {
    const quotations = renderRoute('/ppc/quotations', ppc, withReturns())
    expect(quotations).toContain('title="Replaces 1 of 2 required"')
    expect(quotations).toContain('Re-order · 1 pc')
    const planning = renderRoute('/ppc', ppc, withReturns())
    expect(planning).toContain('>Quality</th>')
    expect(planning).toContain('OK 1/2')
    expect(planning).toContain('To confirm 1')
    // Inspected pieces or a re-ordered order fix the route; the cell says why.
    expect(planning.match(/title="Quality has inspection records for this part, so the route can no longer change\."/g)).toHaveLength(1)
    expect(planning.match(/title="An earlier order of this part was re-ordered, so the route can no longer change\."/g)).toHaveLength(1)
  })

  it('shows a confirmed rework on Production planning: status, next step and Quality chip follow the return', () => {
    const state = createSeedState()
    const confirmed = lot('l1', { finalizedAt: at, verdict: { counts: { ok: 1, rework: 1, reject: 0 }, findings: { rework: { defects: ['Dimension'], remark: 'Burr', photos: [] } }, at, by: 'Quality Lead', byId: 'q' } })
    const late = { ...state, parts: state.parts.map((part) => part.id === 'mfg-05' ? { ...part, ppc: { route: 'Vendor' as const, vendor: delivered },
      quality: quality([confirmed], { reworks: [{ id: 'r1', lotId: 'l1', qty: 1, status: 'At vendor', statusAt: at, expectedDate: '2026-01-05', confirmedAt: at, confirmedBy: 'Rahul Mehta' }], ledger: { ...ledger, rejectToConfirm: 0, atVendor: 1 } }) } : part) }
    const planning = renderRoute('/ppc', ppc, late)
    const row = planning.slice(planning.indexOf('5069-003-002'), planning.indexOf('</tr>', planning.indexOf('5069-003-002')))
    // The order itself was received, but the part is not done: one piece is back at the vendor, past the day it was due back.
    expect(row).toContain('Rework · Delayed</span>')
    expect(row).toContain('href="/ppc/quality-returns?tab=rework&amp;q=5069-003-002"')
    expect(row).toContain('Rework 1 · Delayed')
    expect(row).not.toContain('>Received</span>')
  })

  it('folds each PPC stage, opening the stage of the current page and summing what waits in a folded one', () => {
    const page = renderRoute('/ppc/quality-returns', ppc, withReturns())
    const toggle = (label: string) => page.match(new RegExp(`<button type="button" class="[^"]*" aria-expanded="(true|false)" aria-controls="ppc-stage-${label}">(.*?)</button>`))
    expect(toggle('quality')?.[1]).toBe('true')
    expect(toggle('plan')?.[1]).toBe('false')
    // Plan is folded: its badge sums the parts to route. Every link is still in the page, the folded ones inert.
    expect(toggle('plan')?.[2]).toMatch(/aria-label="\d+ waiting"/)
    expect(page).toMatch(/id="ppc-stage-plan" class="[^"]*" data-open="false" inert=""/)
    expect(page).toMatch(/id="ppc-stage-quality" class="[^"]*" data-open="true"/)
    for (const href of ['/ppc', '/ppc/quotations', '/ppc/orders', '/ppc/receiving', '/ppc/machining', '/ppc/quality-returns', '/ppc/vendors']) expect(page).toContain(`href="${href}"`)
  })

  it('sums up inspection and earlier orders in the Production planning part drawer', () => {
    const inspected = renderRoute('/ppc?part=mfg-05', ppc, withReturns())
    expect(inspected).toContain('<h3>Quality</h3>')
    expect(inspected).toContain('1 pc returned by Quality to confirm')
    expect(inspected).toContain('Inspected by <b>Quality Lead</b>')
    expect(inspected).toContain('href="/ppc/quality-returns?tab=confirm&amp;q=5069-003-002"')
    const reordered = renderRoute('/ppc?part=mfg-03', ppc, withReturns())
    // Earlier orders open first when the part has them.
    expect(reordered).toMatch(/aria-selected="true"[^>]*>Earlier orders</)
    expect(reordered).toContain('PO-26-00002')
    expect(reordered).toContain('Quality reject')
    expect(reordered).toContain('Re-order · 1 pc')
  })

  it('links the row panel to the Quality returns tab that lists the part, and shows a withdrawn delivery as no inspection', () => {
    const panel = (record: PartQuality) => {
      const state = createSeedState()
      return renderRoute('/ppc?part=mfg-04', ppc, { ...state, parts: state.parts.map((part) => part.id === 'mfg-04' ? { ...part, quality: record } : part) })
    }
    // Pieces waiting for their first inspection are on no returns tab, so there is no link.
    const first = panel(quality([lot('l9', { verdict: undefined })], { ledger: { ...ledger, ok: 0, rejectToConfirm: 0, awaiting: 2 } }))
    expect(first).toContain('2 pcs waiting for inspection')
    expect(first).not.toContain('href="/ppc/quality-returns?')
    // A received rework return stays on the Rework tab until Quality inspects it.
    const reworked = lot('l8', { finalizedAt: at, verdict: { counts: { ok: 1, rework: 1, reject: 0 }, findings: { rework: { defects: ['Surface finish'], remark: 'Burr', photos: [] } }, at, by: 'Quality Lead', byId: 'q' } })
    const back = panel(quality([reworked, lot('l9', { round: 2, source: 'Rework return', qty: 1, verdict: undefined })], {
      reworks: [{ id: 'r1', lotId: 'l8', qty: 1, status: 'Received', statusAt: at, receivedDate: at.slice(0, 10), returnLotId: 'l9', confirmedAt: at, confirmedBy: 'Rahul Mehta' }],
      ledger: { ...ledger, rejectToConfirm: 0, awaiting: 1 },
    }))
    expect(back).toContain('1 pc waiting for inspection')
    expect(back).toContain('href="/ppc/quality-returns?tab=rework&amp;q=5069-002-002"')
    // PPC withdrew the only delivery before inspection: the server sends no ledger, so there is nothing to sum up.
    const withdrawn = panel({ revision: 2, lots: [lot('l9', { verdict: undefined, voidedAt: at, voidedBy: 'Rahul Mehta' })], reworks: [], issues: [] })
    expect(withdrawn).toContain('aria-label="PPC row 5069-002-002"')
    expect(withdrawn).toContain('Not with Quality yet')
  })
})

describe('models and their orders', () => {
  /** Seed 5069 as a model with orders #1 and #2; the model's parts list is marked so it can be told apart. */
  const withModels = (selectedModelCode = '5069'): AppState => {
    const seed = createSeedState()
    const copies = seed.parts.filter((part) => part.machineCode === '5069')
    return {
      ...seed,
      machines: [...seed.machines, { code: '5069-2', name: 'Bolt Press Machine', status: 'Active' }],
      parts: [...seed.parts, ...copies.map((part) => ({ ...part, id: `${part.id}-2`, machineCode: '5069-2', designId: part.id }))],
      models: [
        { code: '5069', name: 'Bolt Press Machine', serialPrefix: 'BPM', status: 'Active', openOrders: ['5069', '5069-2'] },
        { code: '5071', name: 'Conveyor Transfer Unit', serialPrefix: 'CTU', status: 'Completed', openOrders: [] },
      ],
      designParts: copies.map((part) => ({ ...part, partName: `${part.partName} (model list)` })),
      selectedModelCode,
    }
  }

  it('gives the Designer the model and its one parts list, and PPC the order and its copies', () => {
    const designer = renderRoute('/designer', profile, withModels())
    expect(designer).toContain('aria-label="Select model"')
    expect(designer).toContain('MODEL 5069')
    expect(designer).toContain('(model list)')
    expect(designer).not.toContain('No open orders on this model')
    const ppc = renderRoute('/ppc', profile, withModels())
    // PPC picks a batch: one line of first serial │ model │ name ×machines, on the picker and in the sidebar.
    expect(ppc).toContain('aria-label="Batch: 1-BPM5069 │ 5069 │ Bolt Press Machine ×1. Change batch"')
    expect(ppc).toContain('<span>BATCH</span><strong title="1-BPM5069 │ 5069 │ Bolt Press Machine ×1">1-BPM5069 │ 5069 │ Bolt Press Machine ×1</strong>')
    expect(ppc).not.toContain('(model list)')
  })

  it('opens "View all batches" for planning, Quality and Assembly accounts, without the picker', () => {
    const ppc = renderRoute('/batches?back=%2Fppc%2Forders')
    expect(ppc).toContain('All batches')
    expect(ppc).toContain('<strong aria-current="page">Batches</strong>')
    expect(ppc).toContain('href="/ppc/orders"')
    expect(ppc).not.toContain('Change batch"')
    const quality: Profile = { user: { ...profile.user, roles: ['quality'] }, permissions: ['quality:read', 'quality:inspect', 'drawings:read'], workspaces: [{ key: 'quality', label: 'Quality', path: '/quality' }], comingSoon: [] }
    const page = renderRoute('/batches?back=https%3A%2F%2Fevil.example', quality, { ...createSeedState(), parts: [] })
    expect(page).toContain('All batches')
    // Only an in-app path is a way back.
    expect(page).not.toContain('evil.example')
    expect(page).toContain('href="/quality"')
    const director: Profile = { ...quality, permissions: ['projects:read'], workspaces: [{ key: 'director', label: 'Director', path: '/director' }] }
    expect(renderRoute('/batches', director)).toContain('Access denied')
  })

  it('tells the Designer that changes to a model without open orders reach future orders only', () => {
    expect(renderRoute('/designer', profile, withModels('5071'))).toContain('No open orders on this model: changes apply to future orders only.')
  })
})
