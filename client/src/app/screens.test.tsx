import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router'
import { describe, expect, it } from 'vitest'
import { App } from './App'
import { DemoProvider } from '../state/store'
import { AuthProvider, type Profile } from '../state/auth'
import { createSeedState } from '../data/demo'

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

  it('renders one empty component for unfinished role routes', () => {
    const director: Profile = { ...profile, user: { ...profile.user, roles: ['admin'] }, permissions: [], workspaces: [{ key: 'admin', label: 'Admin', path: '/admin' }] }
    const page = renderRoute('/admin', director)
    expect(page).toContain('aria-label="Empty workspace"')
    expect(page).not.toContain('Design control')
  })
  it('opens the Quality board for Quality without the workspace gate or machine picker, and keeps Assembly an empty page', () => {
    const quality: Profile = { user: { ...profile.user, roles: ['quality'] }, permissions: ['quality:read', 'quality:inspect', 'drawings:read'], workspaces: [{ key: 'quality', label: 'Quality', path: '/quality' }], comingSoon: [] }
    const page = renderRoute('/quality', quality, { ...createSeedState(), parts: [] })
    expect(page).toContain('href="/quality"')
    expect(page).toContain('Quality inspection')
    expect(page).toContain('aria-label="Loading quality board"')
    expect(page).not.toContain('Loading workspace')
    expect(page).not.toContain('Select machine')
    expect(page).not.toContain('href="/designer"')
    expect(renderRoute('/quality', profile)).toContain('Access denied')
    const assembly: Profile = { ...quality, user: { ...quality.user, roles: ['assembly'] }, permissions: [], workspaces: [{ key: 'assembly', label: 'Assembly', path: '/assembly' }] }
    const blank = renderRoute('/assembly', assembly)
    expect(blank).toContain('aria-label="Empty workspace"')
    expect(blank).toContain('href="/assembly"')
    expect(blank).not.toContain('href="/quality"')
  })

  it('shows Designer upload and file columns only in the Designer panel', () => {
    const designer = renderRoute('/designer')
    const ppc = renderRoute('/ppc')
    expect(designer).toContain('Upload MFG list')
    expect(designer).toContain('Drawing PDF')
    expect(designer).toContain('STEP file')
    expect(designer).toContain('Upload PDF for 5069-001-003')
    expect(designer).toContain('Upload STEP for 5069-001-001')
    expect(designer).toContain('5069-001')
    expect(designer).toContain('Select machine')
    expect(ppc).toContain('View PDF')
    expect(ppc).toContain('Vendor unit price')
    expect(ppc).toContain('Delivery status')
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
    expect(ppc).toContain('aria-label="Open 5069-001-001 row"')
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
    expect(ppc).toContain('data-cell="mfg-01::material.supplier"')
    expect(ppc).toContain('Sheet history')
    // Mechanist stays locked until raw material is Received (mfg-01 material is Ordered).
    expect(ppc).toContain('Available after raw material is marked Received.')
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

  it('lists locked winners on the Order page with a send action', () => {
    const page = renderRoute('/ppc/orders')
    expect(page).toContain('href="/ppc/orders"')
    expect(page).toContain('Purchase orders')
    // Seeded 5069-003-002 has winner Meridian Toolcraft with a price and delivery date.
    expect(page).toContain('5069-003-002')
    expect(page).toContain('Meridian Toolcraft')
    expect(page).toContain('aria-label="Send order for 5069-003-002"')
  })

})
