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
    expect(designer).toContain('aria-label="Edit 5069-001-001 row"')
    expect(ppc).toContain('aria-label="Open 5069-001-001 row"')
    expect(vendors).toContain('aria-label="Open vendor Apex Precision Works"')
    expect(designer).not.toContain('>Edit row</button>')
    expect(ppc).not.toContain('>Open row</button>')
  })
})
