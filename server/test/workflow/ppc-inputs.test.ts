import { randomUUID } from 'node:crypto'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AuthContext } from '../../src/modules/identity/application/identity-service.js'
import { emptyState, saveParts, validatePlanning, type MachineRecord, type PartRecord, type WorkflowState } from '../../src/modules/workflow/application/state.js'
import { todayIst } from '../../src/shared/domain/input-rules.js'
import { signIn, testApp } from '../support/harness.js'
import { workflowPool } from '../support/workflow-pool.js'

vi.mock('../../src/modules/workflow/infrastructure/private-files.js', () => ({ getPrivate: async () => Buffer.from('%PDF-1.4 test drawing') }))

/** India days relative to today, so the rules about past dates hold whenever the suite runs. */
const day = (offset: number) => new Date(Date.parse(`${todayIst()}T00:00:00Z`) + offset * 86_400_000).toISOString().slice(0, 10)
const flow = (extra: Record<string, unknown> = {}) => ({ selectedVendorCodes: ['VEN-001'], rfqSubject: 'Quotation request · {partNo} · {partName}', rfqBody: 'Please quote for this part.', quotes: [], orderDate: '', deliveryStatus: 'Not ordered', ...extra })
const part = (id: string, machineCode: string, vendor: Record<string, unknown>, n = 1): PartRecord => ({
  id, machineCode, kind: 'MFG', partNo: `${machineCode.slice(0, 4)}-001-00${n}`, partName: `Plate ${n}`, assemblyName: 'Frame', priority: 'Normal', quantity: 2, material: 'EN8', hardening: '', surfaceTreatment: '', drawnBy: 'Designer',
  drawing: { id: `pdf-${id}`, name: `${id}.pdf`, type: 'PDF', attachedAt: '2026-10-01T00:00:00Z' }, ppc: { route: 'Vendor', vendor }, revision: 1,
})
const rfqSent = { 'VEN-001': '2026-10-01T00:00:00Z' }
/** A part ready for its purchase order: a priced quotation from the RFQ recipient, due in ten days. */
const ready = (id: string, machineCode: string, n = 1) => part(id, machineCode, flow({ rfqSentTo: rfqSent, rfqSentAt: rfqSent['VEN-001'], quotes: [{ vendorCode: 'VEN-001', price: '500', expectedDate: day(10) }], winningVendorCode: 'VEN-001' }), n)
const machines: MachineRecord[] = [
  { code: '5069', name: 'Bolt Press', status: 'Active' },
  { code: '5071', name: 'Conveyor', status: 'Completed' },
  { code: '5072', name: 'Vision cell', status: 'Draft' },
]
const world = (parts: PartRecord[]): WorkflowState => ({ ...emptyState(), machines, parts, vendors: emptyState().vendors.map((vendor, index) => ({ ...vendor, email: `vendor-${index + 1}@supplier.test` })) })

const apps: Awaited<ReturnType<typeof testApp>>['app'][] = []
afterEach(async () => { await Promise.all(apps.splice(0).map((app) => app.close())) })
async function setup(parts: PartRecord[]) {
  const database = workflowPool(world(parts))
  const test = await testApp({ pool: database.pool }); apps.push(test.app)
  const ppc = await signIn(test.app, 'ppc')
  /** Saves `change`d copies of the parts as the browser does: from the workspace, with their revisions. */
  const save = async (ids: string[], change: (item: Record<string, any>) => void, options: { sheet?: 'PPC' | 'Quotation'; reason?: string } = {}) => {
    const workspace = (await test.app.inject({ url: '/api/workspace', headers: ppc })).json()
    const items = ids.map((id) => database.getState().parts.find((item) => item.id === id) ?? workspace.parts.find((item: PartRecord) => item.id === id))
    const edited = items.map((item) => { const copy = structuredClone(item); change(copy); return copy })
    return test.app.inject({ method: 'POST', url: '/api/parts/batch', headers: ppc, payload: { sheet: options.sheet ?? 'Quotation', parts: edited, reason: options.reason ?? '' } })
  }
  const send = (kind: 'rfq' | 'order', partId: string) => test.app.inject({ method: 'POST', url: `/api/mail/${kind}`, headers: ppc, payload: { partId } })
  const batch = (kind: 'rfq' | 'order', machineCode: string, onlyPartIds?: string[]) => test.app.inject({ method: 'POST', url: `/api/mail/${kind}/batch`, headers: ppc, payload: { machineCode, requestId: randomUUID(), excludedPartIds: [], ...(onlyPartIds ? { onlyPartIds } : {}) } })
  return { ...test, database, ppc, save, send, batch }
}

describe('the order active guard', () => {
  it('refuses PPC saves, RFQ and PO sends (single and combined) and direct orders on Draft and Completed orders', async () => {
    const test = await setup([ready('a', '5069'), ready('c', '5071'), ready('d', '5072'), part('r', '5071', flow(), 2)])
    for (const [id, code, words] of [['c', '5071', 'Order 5071 · #1 is completed'], ['d', '5072', 'Order 5072 · #1 is not published yet']] as const) {
      // A planning save and a quotation save.
      for (const sheet of ['PPC', 'Quotation'] as const) {
        const saved = await test.save([id], (item) => { item.ppc.vendor.quotes[0].price = '450' }, { sheet, reason: 'Vendor lowered the price' })
        expect([saved.statusCode, saved.json().error], `${sheet} save on ${code}`).toEqual([409, expect.stringContaining(words)])
      }
      // Single sends, combined sends and a direct order (save, then a PO for just those parts).
      expect((await test.send('order', id)).json().error).toContain(words)
      expect((await test.batch('order', code)).json().error).toContain(words)
      expect((await test.batch('order', code, [id])).json().error).toContain(words)
      expect((await test.batch('rfq', code)).json().error).toContain(words)
    }
    expect((await test.send('rfq', 'r')).statusCode).toBe(409)
    const direct = await test.save(['r'], (item) => { item.ppc.vendor = { ...item.ppc.vendor, sourcing: 'Direct', quotes: [{ vendorCode: 'VEN-001', price: '', expectedDate: day(5) }] } })
    expect(direct.statusCode).toBe(409)
    expect(test.mailer.sent).toHaveLength(0)
    expect(test.database.getDispatches()).toHaveLength(0)
    // The active order is unaffected.
    expect((await test.send('order', 'a')).json().results).toMatchObject([{ ok: true, status: 'sent' }])
  })
})

describe('PPC quotation and planning inputs', () => {
  it('takes a delivery date from today to three years ahead, as a real day, when it is new or changed', async () => {
    const test = await setup([part('a', '5069', flow({ sourcing: 'Direct', quotes: [] }))])
    const dated = (date: string) => test.save(['a'], (item) => { item.ppc.vendor.quotes = [{ vendorCode: 'VEN-001', price: '', expectedDate: date }] })
    expect((await dated(day(-1))).json().error).toBe('5069-001-001: Delivery date cannot be in the past.')
    expect((await dated(day(3 * 366 + 1))).json().error).toBe('5069-001-001: Delivery date is more than three years ahead.')
    expect((await dated('2026-02-30')).json().error).toBe('5069-001-001: Delivery date must be a real date.')
    expect((await dated('2026-13-01')).json().error).toBe('5069-001-001: Delivery date must be a real date.')
    expect((await dated(day(0))).statusCode).toBe(200)
  })

  it('keeps a delivery date stored earlier, even a past one, so the part stays saveable', async () => {
    const legacy = part('a', '5069', flow({ rfqSentTo: rfqSent, rfqSentAt: rfqSent['VEN-001'], quotes: [{ vendorCode: 'VEN-001', price: '0', expectedDate: '2025-01-15' }] }))
    const test = await setup([legacy])
    const saved = await test.save(['a'], (item) => { item.ppc.vendor.selectedVendorCodes = ['VEN-001', 'VEN-002'] })
    expect(saved.statusCode, saved.body).toBe(200)
    expect(test.database.getState().parts[0].ppc.vendor).toMatchObject({ selectedVendorCodes: ['VEN-001', 'VEN-002'], quotes: [{ vendorCode: 'VEN-001', price: '0', expectedDate: '2025-01-15' }] })
    // Changing it is a new date and follows the rule.
    expect((await test.save(['a'], (item) => { item.ppc.vendor.quotes[0].expectedDate = '2025-01-16' }, { reason: 'Vendor moved the date' })).json().error).toBe('5069-001-001: Delivery date cannot be in the past.')
  })

  it('takes a unit price as rupees above zero with at most two decimals, and stores it trimmed', async () => {
    const test = await setup([part('a', '5069', flow({ rfqSentTo: rfqSent, rfqSentAt: rfqSent['VEN-001'] }))])
    const priced = (price: string) => test.save(['a'], (item) => { item.ppc.vendor.quotes = [{ vendorCode: 'VEN-001', price, expectedDate: '' }] })
    expect((await priced('abc')).json().error).toBe('5069-001-001: Enter the unit price as a number with up to two decimals, like 1250.50.')
    expect((await priced('12.345')).json().error).toBe('5069-001-001: Enter the unit price as a number with up to two decimals, like 1250.50.')
    expect((await priced('0')).json().error).toBe('5069-001-001: Unit price must be more than zero.')
    expect((await priced('2000000000')).json().error).toBe('5069-001-001: Unit price is too large.')
    expect((await priced(' 1250.50 ')).statusCode).toBe(200)
    expect(test.database.getState().parts[0].ppc.vendor).toMatchObject({ quotes: [{ vendorCode: 'VEN-001', price: '1250.50', expectedDate: '' }] })
  })

  it('takes an optional quotation ref of up to 60 characters, stored cleaned, and drops an empty one', async () => {
    const test = await setup([part('a', '5069', flow({ rfqSentTo: rfqSent, rfqSentAt: rfqSent['VEN-001'] }))])
    const referenced = (reference: string, reason = '') => test.save(['a'], (item) => { item.ppc.vendor.quotes = [{ vendorCode: 'VEN-001', price: '500', expectedDate: '', reference }] }, { reason })
    expect((await referenced('x'.repeat(61))).statusCode).toBe(400)
    expect((await referenced('  PMW/Q/412,   18 Dec 2026 ')).statusCode).toBe(200)
    expect(test.database.getState().parts[0].ppc.vendor?.quotes[0].reference).toBe('PMW/Q/412, 18 Dec 2026')
    // Like a price, a recorded ref is corrected only with a reason.
    expect((await referenced('')).json().error).toContain('Enter a reason before correcting')
    expect((await referenced('', 'Vendor withdrew the quotation number')).statusCode).toBe(200)
    expect(test.database.getState().parts[0].ppc.vendor?.quotes[0]).not.toHaveProperty('reference')
  })

  it('refuses fields the sheet does not have, and a second quotation from one vendor', async () => {
    const test = await setup([part('a', '5069', flow({ rfqSentTo: rfqSent, rfqSentAt: rfqSent['VEN-001'] }))])
    expect((await test.save(['a'], (item) => { item.ppc.vendor.discount = '5%' })).json().error).toBe('5069-001-001: "discount" is not a field of the PPC sheet.')
    expect((await test.save(['a'], (item) => { item.ppc.vendor.quotes = [{ vendorCode: 'VEN-001', price: '10', expectedDate: '', note: 'cash' }] })).json().error).toBe('5069-001-001: "note" is not a field of the PPC sheet.')
    expect((await test.save(['a'], (item) => { item.ppc.extra = true })).json().error).toBe('5069-001-001: "extra" is not a field of the PPC sheet.')
    expect((await test.save(['a'], (item) => { item.ppc.vendor.quotes = [{ vendorCode: 'VEN-001', price: '10', expectedDate: '' }, { vendorCode: 'VEN-001', price: '9', expectedDate: '' }] })).json().error).toBe('5069-001-001: a vendor has one quotation.')
  })

  it('takes a revised date only for a sent order, not in the past and not before the order date', async () => {
    const sent = ready('a', '5069'); Object.assign(sent.ppc.vendor as object, { orderSentAt: '2026-10-02T00:00:00Z', orderDate: day(2), poNumber: 'PO-26-00001', deliveryStatus: 'Ordered' })
    const test = await setup([sent])
    const revise = (date: string) => test.save(['a'], (item) => { item.ppc.vendor.revisedDate = date }, { sheet: 'PPC' })
    expect((await revise(day(-1))).json().error).toBe('5069-001-001: Revised date cannot be in the past.')
    expect((await revise(day(1))).json().error).toBe(`5069-001-001: Revised date cannot be before the order date (${day(2)}).`)
    expect((await revise('2026-11-31')).json().error).toBe('5069-001-001: Revised date must be a real date.')
    expect((await revise(day(20))).statusCode).toBe(200)
  })

  it('checks raw material as typed: supplier cleaned, price as money, real days, expected not before ordered', async () => {
    const material = { supplier: '', price: '', orderDate: '', expectedDate: '', status: 'Needed', assignedMachinist: '' }
    const test = await setup([{ ...part('a', '5069', flow()), ppc: { route: 'In-house', material } }])
    const plan = (change: Record<string, string>) => test.save(['a'], (item) => { item.ppc.material = { ...item.ppc.material, ...change } }, { sheet: 'PPC' })
    expect((await plan({ supplier: 'Steel​ Co' })).json().error).toBe('5069-001-001: Material supplier contains hidden characters. Retype it.')
    expect((await plan({ price: '-5' })).json().error).toBe('5069-001-001: Enter the material price as a number with up to two decimals, like 1250.50.')
    expect((await plan({ orderDate: '2026-02-30' })).json().error).toBe('5069-001-001: Material order date must be a real date.')
    expect((await plan({ orderDate: day(5), expectedDate: day(3) })).json().error).toBe('5069-001-001: Material expected date cannot be before the order date.')
    expect((await plan({ supplier: '  Steel   Co ', price: '1200', orderDate: day(-2), expectedDate: day(4) })).statusCode).toBe(200)
    expect(test.database.getState().parts[0].ppc.material).toMatchObject({ supplier: 'Steel Co', price: '1200', orderDate: day(-2), expectedDate: day(4) })
  })

  it('asks for a reason in words whenever one is given, and stores it cleaned', async () => {
    const test = await setup([ready('a', '5069')])
    expect((await test.save(['a'], (item) => { item.ppc.vendor.quotes[0].price = '450' }, { reason: 'x' })).json().error).toBe('Write a short reason in words (at least 4 characters).')
    expect((await test.save(['a'], (item) => { item.ppc.vendor.quotes[0].price = '450' })).json().error).toMatch(/Enter a reason before correcting/)
    expect((await test.save(['a'], (item) => { item.ppc.vendor.quotes[0].price = '450' }, { reason: '  Vendor   lowered the price ' })).statusCode).toBe(200)
    expect(test.database.getState().audit[0]).toMatchObject({ role: 'PPC', reason: 'Vendor lowered the price' })
  })
})

describe('quotation permissions', () => {
  const auth = (permissions: string[]): AuthContext => ({ userId: 'u1', loginId: 'planner', displayName: 'Planner', roles: ['ppc'], permissions: permissions as AuthContext['permissions'], sessionId: 's1' })
  const vendors = world([]).vendors

  it('needs quotations:write for the Quotation sheet and for vendors, prices and the winner on any sheet', async () => {
    const database = workflowPool(world([part('a', '5069', flow({ rfqSentTo: rfqSent, rfqSentAt: rfqSent['VEN-001'] })), { ...part('b', '5069', flow(), 2), ppc: { route: 'Unassigned' } }]))
    const state = () => database.getState()
    const priced = () => { const item = structuredClone(state().parts[0]); (item.ppc.vendor as { quotes: unknown[] }).quotes = [{ vendorCode: 'VEN-001', price: '900', expectedDate: '' }]; return item }
    const planner = auth(['parts.planning:write'])
    await expect(saveParts(database.pool, planner, { sheet: 'Quotation', parts: [priced()], reason: '' })).rejects.toThrow('Missing permission: quotations:write.')
    await expect(saveParts(database.pool, planner, { sheet: 'PPC', parts: [priced()], reason: '' })).rejects.toThrow('Missing permission: quotations:write.')
    // Planning fields need planning, whichever sheet saves them.
    const routed = () => { const item = structuredClone(state().parts[1]); item.ppc = { route: 'In-house', material: { supplier: '', price: '', orderDate: '', expectedDate: '', status: 'Needed', assignedMachinist: '' } }; return item }
    await expect(saveParts(database.pool, auth(['quotations:write']), { sheet: 'Quotation', parts: [routed()], reason: '' })).rejects.toThrow('Missing permission: parts.planning:write.')
    await expect(saveParts(database.pool, planner, { sheet: 'PPC', parts: [routed()], reason: '' })).resolves.toBeTruthy()
    await expect(saveParts(database.pool, auth(['quotations:write']), { sheet: 'Quotation', parts: [priced()], reason: '' })).resolves.toBeTruthy()
  })

  it('validates planning with the same rules when called directly', () => {
    const before = part('a', '5069', flow({ sourcing: 'Direct' }))
    const proposed = { ...before, ppc: { route: 'Vendor' as const, vendor: flow({ sourcing: 'Direct', quotes: [{ vendorCode: 'VEN-001', price: '10.5', expectedDate: day(-3) }] }) } }
    expect(() => validatePlanning(before, proposed, vendors)).toThrow('5069-001-001: Delivery date cannot be in the past.')
  })
})
