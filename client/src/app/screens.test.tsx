import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router'
import { describe, expect, it } from 'vitest'
import { App } from './App'
import { DemoProvider } from '../state/store'

function renderRoute(path: string) {
  return renderToStaticMarkup(
    <MemoryRouter initialEntries={[path]}>
      <DemoProvider><App /></DemoProvider>
    </MemoryRouter>,
  )
}

describe('role routes and visible controls', () => {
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
    expect(ppc).toContain('Vendor price')
    expect(ppc).toContain('Delivery status')
    expect(ppc).not.toContain('Upload MFG list')
    expect(ppc).not.toContain('STEP file</th>')
    expect(ppc).not.toContain('Hardening</th>')
  })

  it('routes to the vendor directory and detail screens', () => {
    expect(renderRoute('/ppc/vendors')).toContain('VEN-007')
    expect(renderRoute('/ppc/vendors/VEN-001')).toContain('VEN-001')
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

  it('lists locked winners on the Order page with a send action', () => {
    const page = renderRoute('/ppc/orders')
    expect(page).toContain('href="/ppc/orders"')
    expect(page).toContain('Winning quotations')
    // Seeded 5069-003-002 has winner Meridian Toolcraft with a price and delivery date.
    expect(page).toContain('5069-003-002')
    expect(page).toContain('Meridian Toolcraft')
    expect(page).toContain('aria-label="Send order for 5069-003-002"')
  })
})
