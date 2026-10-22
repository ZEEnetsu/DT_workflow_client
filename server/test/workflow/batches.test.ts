import { afterEach, describe, expect, it } from 'vitest'
import { batchesOf, batchSummary, compareBatches } from '../../src/modules/workflow/application/batches.js'
import { normalizeState } from '../../src/modules/workflow/application/models.js'
import { emptyState, type MachineRecord, type WorkflowState } from '../../src/modules/workflow/application/state.js'
import { signIn, testApp } from '../support/harness.js'
import { workflowPool } from '../support/workflow-pool.js'

const apps: Awaited<ReturnType<typeof testApp>>['app'][] = []
afterEach(async () => { await Promise.all(apps.splice(0).map((app) => app.close())) })
const client = (company: string) => ({ name: 'Alex', company, email: 'alex@client.test', phone: '', gst: '', address: '' })
const blank = { kind: 'internal' as const, name: '', company: '', email: '', phone: '', gst: '', address: '' }
/** Model 5069 (BPM) with orders #1 (2 machines, Tata), #2 (3 machines, internal) and a draft #3; model 5070 completed. */
const world = (): WorkflowState => normalizeState({
  ...emptyState(),
  machines: [
    { code: '5069', name: 'Bolt Press Machine', status: 'Active', serials: [1, 2], client: client('Tata Motors'), createdAt: '2026-08-01T00:00:00Z', publishedAt: '2026-09-01T00:00:00Z' },
    { code: '5069-2', name: 'Bolt Press Machine', status: 'Active', serials: [3, 4, 5], client: blank, publishedAt: '2026-10-01T00:00:00Z' },
    { code: '5069-3', name: 'Bolt Press Machine', status: 'Draft', serials: [6], createdAt: '2026-10-05T00:00:00Z' },
    { code: '5070', name: 'Rotary Indexing Station', status: 'Completed', client: client('Bajaj'), publishedAt: '2026-07-01T00:00:00Z' },
  ],
})

describe('batches', () => {
  it('names a batch by its first serial, every serial, the model and the client tag, from the stored numbers', () => {
    const state = world()
    const order = (code: string) => state.machines.find((item) => item.code === code)!
    expect(batchSummary(state, order('5069-2'))).toEqual({
      code: '5069-2', name: 'Bolt Press Machine', status: 'Active', modelCode: '5069', orderNo: 2,
      firstSerial: '3-BPM5069', serialNames: ['3-BPM5069', '4-BPM5069', '5-BPM5069'], machineCount: 3, since: '2026-10-01T00:00:00Z', internal: true,
    })
    // Published orders date from publishing; a draft from its creation. Workspaces saved before serials read as machine 1.
    expect(batchSummary(state, order('5069'))).toMatchObject({ firstSerial: '1-BPM5069', since: '2026-09-01T00:00:00Z', company: 'Tata Motors' })
    expect(batchSummary(state, order('5069-3'))).toMatchObject({ firstSerial: '6-BPM5069', since: '2026-10-05T00:00:00Z' })
    expect(batchSummary(state, order('5070'))).toMatchObject({ firstSerial: '1-RIS5070', serialNames: ['1-RIS5070'], machineCount: 1 })
    expect(batchSummary(state, order('5069'))).not.toHaveProperty('internal')
  })

  it('sorts newest first, then by model code and order number, with undated batches last', () => {
    const batch = (modelCode: string, orderNo: number, since?: string) => ({ modelCode, orderNo, ...(since ? { since } : {}) })
    const sorted = [batch('5069', 1, '2026-09-01T00:00:00Z'), batch('5070', 1), batch('5069', 2, '2026-10-01T00:00:00Z'), batch('5069', 3), batch('5071', 1, '2026-10-01T00:00:00Z'), batch('5069', 4, '2026-10-01T00:00:00Z')].sort(compareBatches)
    expect(sorted.map((item) => `${item.modelCode}#${item.orderNo}`)).toEqual(['5071#1', '5069#4', '5069#2', '5069#1', '5070#1', '5069#3'])
    expect(batchesOf(world(), (order) => order.status !== 'Draft').map((item) => item.code)).toEqual(['5069-2', '5069', '5070'])
  })

  it('lists published batches for planning and active ones for Quality and Assembly, never drafts or client details', async () => {
    const database = workflowPool(world())
    const { app } = await testApp({ pool: database.pool }); apps.push(app)
    expect((await app.inject({ url: '/api/batches' })).statusCode).toBe(401)
    expect((await app.inject({ url: '/api/batches', headers: await signIn(app, 'director') })).statusCode).toBe(403)
    const codes = async (role: string) => (await app.inject({ url: '/api/batches', headers: await signIn(app, role) })).json().batches.map((item: { code: string }) => item.code)
    expect(await codes('ppc')).toEqual(['5069-2', '5069', '5070'])
    // The workspace lists the same batches and starts on the newest.
    const workspace = (await app.inject({ url: '/api/workspace', headers: await signIn(app, 'ppc') })).json()
    expect([workspace.selectedMachineCode, ...workspace.machines.map((item: { code: string }) => item.code)]).toEqual(['5069-2', '5069-2', '5069', '5070'])
    expect(await codes('designer')).toEqual(['5069-2', '5069', '5070'])
    expect(await codes('quality')).toEqual(['5069-2', '5069'])
    expect(await codes('assembly')).toEqual(['5069-2', '5069'])
    const body = (await app.inject({ url: '/api/batches', headers: await signIn(app, 'ppc') })).body
    expect(body).not.toContain('alex@client.test')
    expect(body).not.toContain('Alex')
  })

  it('relabels machines of a saved workspace without touching their stored numbers', () => {
    const saved: MachineRecord = { code: '5069', name: 'Bolt Press Machine', status: 'Active', serials: [7, 8] }
    const state = normalizeState({ ...emptyState(), machines: [saved], models: [{ code: '5069', name: 'Bolt Press Machine', serialPrefix: 'BPM2', lastSerial: 8, lastOrderNo: 1, revision: 1 }] })
    expect(state.machines[0].serials).toEqual([7, 8])
    expect(batchSummary(state, state.machines[0]).serialNames).toEqual(['7-BPM25069', '8-BPM25069'])
  })
})
