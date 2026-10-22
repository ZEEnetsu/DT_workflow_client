import { describe, expect, it } from 'vitest'
import { clearDirectorDrafts, clearProjectDraft, projectDraftKey, readProjectDraft, writeProjectDraft } from './project-draft'
import { emptyProjectFields, validateProject } from './project-form'
import type { Project } from './api'
import { todayIst } from '../../domain/input-rules'

function storage() {
  const records = new Map<string, string>()
  return { get length() { return records.size }, key: (index: number) => Array.from(records.keys())[index] ?? null,
    getItem: (key: string) => records.get(key) ?? null, setItem: (key: string, value: string) => { records.set(key, value) },
    removeItem: (key: string) => { records.delete(key) } }
}
/** Two months ahead: a new delivery date must not be in the past. */
const delivery = new Date(Date.parse(`${todayIst()}T00:00:00Z`) + 60 * 86_400_000).toISOString().slice(0, 10)
const complete = () => ({ ...emptyProjectFields(), code: '5069', name: 'Assembly machine', estimatedBudget: '750000.50', expectedDeliveryDate: delivery,
  client: { name: 'Contact', company: 'Company', email: 'contact@example.com', phone: '+91 98765 43210', gst: '', address: '' } })

describe('Director progress', () => {
  it('restores every slide and preserves all values including optional blanks', () => {
    const store = storage()
    for (const step of [0, 1, 2]) {
      const fields = complete()
      expect(writeProjectDraft('key', fields, step, store)).toBe(true)
      expect(readProjectDraft('key', store)).toMatchObject({ fields, step })
    }
  })
  it('isolates progress by account, project and server revision', () => {
    const store = storage()
    const project: Project = { ...complete(), projectId: 'project-1', status: 'Draft', revision: 3, codeLocked: false }
    const key = projectDraftKey('director-a', project)
    writeProjectDraft(key, complete(), 1, store)
    expect(readProjectDraft(projectDraftKey('director-b', project), store)).toBeUndefined()
    expect(readProjectDraft(projectDraftKey('director-a', { ...project, revision: 4 }), store)).toBeUndefined()
    expect(readProjectDraft(projectDraftKey('director-a'), store)).toBeUndefined()
  })
  it('expires old progress and rejects malformed fields or slide numbers', () => {
    const store = storage()
    writeProjectDraft('key', complete(), 2, store)
    expect(readProjectDraft('key', store, Date.now() + 25 * 3600000)).toBeUndefined()
    expect(store.getItem('key')).toBeNull()
    for (const invalid of [{ step: 4, fields: complete() }, { step: 1, fields: { ...complete(), client: null } }]) {
      store.setItem('key', JSON.stringify({ ...invalid, savedAt: Date.now() }))
      expect(readProjectDraft('key', store)).toBeUndefined()
      expect(store.getItem('key')).toBeNull()
    }
    store.setItem('key', '{broken')
    expect(readProjectDraft('key', store)).toBeUndefined()
  })
  it('discards progress and clears only the signing-out account', () => {
    const store = storage()
    const key = projectDraftKey('a')
    writeProjectDraft(key, complete(), 2, store)
    clearProjectDraft(key, store)
    expect(readProjectDraft(key, store)).toBeUndefined()
    writeProjectDraft(key, complete(), 0, store)
    writeProjectDraft(projectDraftKey('ab'), complete(), 1, store)
    store.setItem('other-preference', 'keep')
    clearDirectorDrafts('a', store)
    expect(store.getItem(key)).toBeNull()
    expect(readProjectDraft(projectDraftKey('ab'), store)?.step).toBe(1)
    expect(store.getItem('other-preference')).toBe('keep')
  })
  it('tolerates blocked storage without preventing edits or sign-out', () => {
    const store = storage()
    store.setItem = () => { throw new Error('blocked') }
    store.getItem = () => { throw new Error('blocked') }
    store.removeItem = () => { throw new Error('blocked') }
    expect(writeProjectDraft('key', complete(), 1, store)).toBe(false)
    expect(readProjectDraft('key', store)).toBeUndefined()
    expect(() => clearProjectDraft('key', store)).not.toThrow()
    expect(() => clearDirectorDrafts('a', store)).not.toThrow()
  })
})

describe('Director validation', () => {
  it('keeps drafts available without inventing planning or contact values', () => {
    const fields = { ...emptyProjectFields(), code: '5069', name: 'Machine' }
    expect(validateProject(fields, false)).toEqual({})
    expect(Object.keys(validateProject(fields, true))).toEqual(['expectedDeliveryDate', 'estimatedBudget', 'clientName', 'contact'])
    expect(fields.client?.gst).toBe('')
  })
  it('publishes a client order with a name and an email or a phone, company optional, and an internal order with no client', () => {
    const client = { name: 'Contact', company: '', email: '', phone: '', gst: '', address: '' }
    const order = { ...complete(), client }
    expect(validateProject(order, true)).toEqual({ contact: 'Add an email or a phone number before publishing.' })
    expect(validateProject({ ...order, client: { ...client, phone: '+91 98765 43210' } }, true)).toEqual({})
    expect(validateProject({ ...order, client: { ...client, email: 'contact@example.com' } }, true)).toEqual({})
    // Internal: no client questions at all, not even a check of what was typed before switching; delivery and budget still count.
    const internal = { ...order, client: { ...client, kind: 'internal' as const, name: '', email: 'not an email' } }
    expect(validateProject(internal, true)).toEqual({})
    expect(Object.keys(validateProject({ ...internal, expectedDeliveryDate: '', estimatedBudget: '' }, true))).toEqual(['expectedDeliveryDate', 'estimatedBudget'])
  })
  it('keeps the internal choice in saved progress', () => {
    const store = storage()
    const fields = { ...complete(), client: { ...complete().client, kind: 'internal' as const } }
    writeProjectDraft('key', fields, 1, store)
    expect(readProjectDraft('key', store)?.fields.client).toMatchObject({ kind: 'internal' })
    writeProjectDraft('key', complete(), 1, store)
    expect(readProjectDraft('key', store)?.fields.client).not.toHaveProperty('kind')
  })
  it('requires valid codes, budgets and contacts and accepts complete project details', () => {
    expect(validateProject(complete(), true)).toEqual({})
    const fields = complete()
    fields.code = '123'; fields.estimatedBudget = '-2'; fields.client.email = 'invalid'; fields.client.phone = 'oops'
    expect(Object.keys(validateProject(fields, true))).toEqual(['code', 'estimatedBudget', 'email', 'phone'])
  })
})
