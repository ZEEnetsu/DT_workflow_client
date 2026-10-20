import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { ProjectReview } from './ProjectReview'
import { emptyProjectFields } from './project-form'

describe('Director review', () => {
  it('identifies unfinished details and offers navigation to both editing steps', () => {
    const html = renderToStaticMarkup(<ProjectReview fields={emptyProjectFields()} onEdit={() => {}} />)
    expect(html).toContain('A few details to finish')
    expect(html).toContain('Edit model &amp; order')
    expect(html).toContain('Edit client')
    expect(html).toContain('save a draft')
  })
  it('summarizes a complete project and keeps optional blanks distinct from missing required details', () => {
    const html = renderToStaticMarkup(<ProjectReview fields={{ ...emptyProjectFields(), code: '5069', name: 'Assembly machine', estimatedBudget: '750000', expectedDeliveryDate: '2026-12-15', client: { name: 'Contact', company: 'Company', email: 'contact@example.com', phone: '+91 98765 43210', gst: '', address: '' }, machineCount: 3 }} machines="BPM001–BPM003" onEdit={() => {}} />)
    expect(html).toContain('Ready to publish')
    expect(html).toContain('MODEL 5069 · 3 MACHINES')
    expect(html).toContain('BPM001–BPM003')
    expect(html).toContain('7,50,000')
    expect(html).toContain('15 Dec 2026')
    expect(html).toContain('contact@example.com')
    expect(html).toContain('Not provided · optional')
    expect(html).not.toContain('A few details to finish')
  })
  it('keeps editor-only publishing controls out of project details', () => {
    const html = renderToStaticMarkup(<ProjectReview fields={emptyProjectFields()} />)
    expect(html).not.toContain('Publishing checklist')
    expect(html).not.toContain('Edit model')
    expect(html).toContain('Client &amp; contact')
  })
})
