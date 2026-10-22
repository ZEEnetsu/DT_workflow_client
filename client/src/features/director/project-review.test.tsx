import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { ProjectReview } from './ProjectReview'
import { emptyProjectFields, formatDelivery } from './project-form'
import { todayIst } from '../../domain/input-rules'

/** Two months ahead: a new delivery date must not be in the past. */
const delivery = new Date(Date.parse(`${todayIst()}T00:00:00Z`) + 60 * 86_400_000).toISOString().slice(0, 10)

describe('Director review', () => {
  it('identifies unfinished details and offers navigation to both editing steps', () => {
    const html = renderToStaticMarkup(<ProjectReview fields={emptyProjectFields()} onEdit={() => {}} />)
    expect(html).toContain('A few details to finish')
    expect(html).toContain('Edit model &amp; order')
    expect(html).toContain('Edit client')
    expect(html).toContain('save a draft')
  })
  it('summarizes a complete project and keeps optional blanks distinct from missing required details', () => {
    const html = renderToStaticMarkup(<ProjectReview fields={{ ...emptyProjectFields(), code: '5069', name: 'Assembly machine', estimatedBudget: '750000', expectedDeliveryDate: delivery, client: { name: 'Contact', company: 'Company', email: 'contact@example.com', phone: '+91 98765 43210', gst: '', address: '' }, machineCount: 3 }} machines="1-BPM5069 – 3-BPM5069" onEdit={() => {}} />)
    expect(html).toContain('Ready to publish')
    expect(html).toContain('MODEL 5069 · 3 MACHINES')
    expect(html).toContain('1-BPM5069 – 3-BPM5069')
    expect(html).toContain('7,50,000')
    expect(html).toContain(formatDelivery(delivery))
    expect(html).toContain('contact@example.com')
    expect(html).toContain('Not provided · optional')
    expect(html).not.toContain('A few details to finish')
  })
  it('reviews an internal order without client questions, and a client reached by phone only', () => {
    const planned = { ...emptyProjectFields(), code: '5069', name: 'Test rig', estimatedBudget: '750000', expectedDeliveryDate: delivery }
    const internal = renderToStaticMarkup(<ProjectReview fields={{ ...planned, client: { kind: 'internal', name: '', company: '', email: '', phone: '', gst: '', address: '' } }} onEdit={() => {}} />)
    expect(internal).toContain('Ready to publish')
    expect(internal).toContain('Internal order')
    expect(internal).toContain('Internal order · no client details')
    expect(internal).not.toContain('to add')
    const phoneOnly = renderToStaticMarkup(<ProjectReview fields={{ ...planned, client: { name: 'Contact', company: '', email: '', phone: '+91 98765 43210', gst: '', address: '' } }} onEdit={() => {}} />)
    expect(phoneOnly).toContain('Ready to publish')
    expect(phoneOnly).not.toContain('Company name to add')
    expect(phoneOnly).not.toContain('Email or phone to add')
    const unreachable = renderToStaticMarkup(<ProjectReview fields={{ ...planned, client: { name: 'Contact', company: 'Acme', email: '', phone: '', gst: '', address: '' } }} onEdit={() => {}} />)
    expect(unreachable).toContain('Email or phone to add')
    expect(unreachable).toContain('A few details to finish')
  })
  it('reviews an order whose saved delivery date has passed as ready, since that date is not being changed', () => {
    const existing = { code: '5069', name: 'Test rig', status: 'Draft' as const, revision: 2, codeLocked: false, expectedDeliveryDate: '2025-01-15' }
    const fields = { ...emptyProjectFields(), code: '5069', name: 'Test rig', estimatedBudget: '750000', expectedDeliveryDate: '2025-01-15', client: { name: 'Contact', company: '', email: 'contact@example.com', phone: '', gst: '', address: '' } }
    expect(renderToStaticMarkup(<ProjectReview fields={fields} existing={existing} onEdit={() => {}} />)).toContain('Ready to publish')
    expect(renderToStaticMarkup(<ProjectReview fields={fields} onEdit={() => {}} />)).toContain('A few details to finish')
  })
  it('keeps editor-only publishing controls out of project details', () => {
    const html = renderToStaticMarkup(<ProjectReview fields={emptyProjectFields()} />)
    expect(html).not.toContain('Publishing checklist')
    expect(html).not.toContain('Edit model')
    expect(html).toContain('Client &amp; contact')
  })
})
