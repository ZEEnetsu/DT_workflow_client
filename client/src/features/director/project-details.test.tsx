import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { ProjectDetails } from './ProjectDetails'
import type { Project } from './api'

const project: Project = { code: '5069', name: 'Assembly machine', status: 'Active', revision: 1, codeLocked: true, estimatedBudget: '750000', expectedDeliveryDate: '2026-12-15', client: { name: 'Contact', company: 'Company', email: 'contact@example.com', phone: '+91 98765 43210', gst: '', address: '' } }
describe('saved Director project details', () => {
  it.each(['Draft', 'Active', 'Completed'] as const)('shows machine and contact details together for %s', (status) => {
    const html = renderToStaticMarkup(<ProjectDetails project={{ ...project, status }} />)
    expect(html).toContain('aria-label="Project details"')
    expect(html).toContain('Assembly machine')
    expect(html).toContain('contact@example.com')
    expect(html).toContain('7,50,000')
    expect(html).toContain('15 Dec 2026')
    expect(html).toContain(status)
    expect(html).not.toContain('Publishing checklist')
    expect(html.includes('Designer imports MFG; Electrical Head imports STD')).toBe(status === 'Active')
  })
  it('displays optional blanks as dashes without mutating stored values', () => {
    const before = structuredClone(project)
    const html = renderToStaticMarkup(<ProjectDetails project={project} />)
    expect(html.match(/>—</g)).toHaveLength(2)
    expect(project).toEqual(before)
    expect(html).toContain('Machine code locked')
  })
  it('shows an internal order without client details, and a client without a company by name only', () => {
    const internal = renderToStaticMarkup(<ProjectDetails project={{ ...project, client: { kind: 'internal', name: '', company: '', email: '', phone: '', gst: '', address: '' } }} />)
    expect(internal).toContain('Internal order')
    expect(internal).not.toContain('To be added')
    expect(internal).not.toContain('Email')
    const named = renderToStaticMarkup(<ProjectDetails project={{ ...project, client: { ...project.client!, company: '', email: '' } }} />)
    expect(named).toContain('Contact')
    expect(named).not.toContain('Company name to add')
    expect(named).not.toContain('To be added')
  })
  it('retains long contact values and the editable-code explanation', () => {
    const address = 'Long address '.repeat(40)
    const html = renderToStaticMarkup(<ProjectDetails project={{ ...project, codeLocked: false, client: { ...project.client!, address } }} />)
    expect(html).toContain(address)
    expect(html).toContain('Machine code editable')
  })
})
