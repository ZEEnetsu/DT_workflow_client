import { randomUUID } from 'node:crypto'
import type { FastifyPluginAsync } from 'fastify'
import type pg from 'pg'
import * as XLSX from 'xlsx'
import { z } from 'zod'
import { DomainError } from '../../../shared/domain/errors.js'
import { cleanLine, moneyIssue, quotationRefIssue } from '../../../shared/domain/input-rules.js'
import { readAttachment } from '../../../shared/http/attachment-upload.js'
import type { AuthContext, IdentityService } from '../../identity/application/identity-service.js'
import { requireAuth, requirePermission } from '../../identity/http/auth-plugin.js'
import { commitStdImport, locateStdIssues, MAX_STD_WORKBOOK_BYTES, parseStdWorkbook, prepareStdImport, STD_HEADERS, type PreparedStdRow } from '../application/std-import.js'
import { assertOrderActive, readState, withLockedState, type StdOrderLine, type WorkflowState } from '../application/state.js'
import { putPrivate } from '../infrastructure/private-files.js'
import { stdMailRoutes } from './std-mail.routes.js'
import { dispatchHasLine } from '../application/std-dispatch.js'
import { canPurchaseStdLine, canReceiveMinorStdLine } from '../application/std-access.js'
import type { PurchaseMailDeps } from '../../procurement/application/send-mail.js'
import { leadDay, MAX_DISPATCH_DAYS, MAX_TRANSIT_DAYS, poDates, quoteHasLead, shippedQty, withTransit } from '../application/std-lead.js'
import type { StdQuote } from '../application/state.js'
import { MAX_STD_PO_QTY, stdSplit, withPlacedLines, withPoQty } from '../application/std-split.js'

const revision = z.number().int().nonnegative()
const lineAction = z.object({ revision }).strict()
const stockAction = z.object({ revision, inStock: z.number().int().min(0).max(100_000_000), reason: z.string().trim().max(1000).default('') }).strict()
const purchaseRoute = z.enum(['major', 'minor'])
const assignAction = z.object({ revision, purchaseUserId: z.uuid(), purchaseRoute: purchaseRoute.default('major') }).strict()
/** The vendor's quoted dispatch, in days after our PO, and our transit allowance from its dispatch to arrival here. */
const dispatchDays = z.number().int('Dispatch days must be a whole number.').min(0, 'Dispatch days cannot be negative.').max(MAX_DISPATCH_DAYS, `Dispatch days can be at most ${MAX_DISPATCH_DAYS}.`)
const transitDays = z.number().int('Transit days must be a whole number.').min(0, 'Transit days cannot be negative.').max(MAX_TRANSIT_DAYS, `Transit days can be at most ${MAX_TRANSIT_DAYS}.`)
// `reference`: the vendor's own quotation number and date, printed on the purchase order. Blank is dropped.
// `expectedAt` is an older quote's delivery day; a quote with dispatch days leaves it blank.
const quote = z.object({ vendorCode: z.string().min(1), price: z.string().trim().max(30), expectedAt: z.string().max(30).default(''), dispatchDays: dispatchDays.optional(), transitDays: transitDays.optional(), reference: z.string().trim().superRefine((value, context) => { const issue = value ? quotationRefIssue(value) : undefined; if (issue) context.addIssue({ code: 'custom', message: issue }) }).transform((value) => value ? cleanLine(value) : undefined).optional() })
// `poQty`: pieces for the next PO (partial ordering); null orders all of the line, absent keeps what is set.
const poQty = z.number().int('Order a whole number of pieces.').min(1, 'Order at least one piece.').max(MAX_STD_PO_QTY, `Order at most ${MAX_STD_PO_QTY.toLocaleString('en-IN')} pieces.`)
const sourcingAction = z.object({ revision, sourcing: z.enum(['RFQ', 'Direct']), rfqVendorCodes: z.array(z.string().min(1)).max(5).default([]), quotes: z.array(quote).max(5).default([]), chosenVendorCode: z.string().optional(), poQty: poQty.nullable().optional() }).strict()
// One vendor for every part: one transit allowance (the profile's when left out); each part its own dispatch days.
const directBatchAction = z.object({ vendorCode: z.string().min(1), requestId: z.uuid().optional(), transitDays: transitDays.optional(), rows: z.array(z.object({ id: z.string().min(1), revision, price: z.string().trim().max(30), dispatchDays, quantity: poQty.optional() }).strict()).min(1).max(500) }).strict()
const externalVendorFields = { name: z.string().trim().min(1).max(250), email: z.email().or(z.literal('')).default(''), phone: z.string().trim().max(80).default(''), note: z.string().trim().max(1000).default(''), transitDays: transitDays.optional() }
const externalVendorAction = z.object(externalVendorFields).strict()
const externalVendorEdit = z.object({ revision, ...externalVendorFields }).strict()
const manualVendorFields = { vendorCode: z.string().min(1).optional(), vendor: externalVendorAction.optional() }
const manualRows = z.array(z.object({ id: z.string().min(1), revision }).strict()).min(1).max(500)
const manualRfqAction = z.object({ ...manualVendorFields, requestedDate: z.string(), rows: manualRows }).strict()
const manualPoAction = z.object({ ...manualVendorFields, placedDate: z.string(), dispatchDays, transitDays: transitDays.optional(), reference: z.string().trim().max(100).default(''), rows: z.array(z.object({ id: z.string().min(1), revision, price: z.string().trim().max(30).default(''), quantity: poQty.optional() }).strict()).min(1).max(500) }).strict()
const manualRfqEdit = z.object({ revision, ...manualVendorFields, requestedDate: z.string() }).strict()
const manualPoEdit = z.object({ revision, ...manualVendorFields, placedDate: z.string(), dispatchDays, transitDays: transitDays.optional(), reference: z.string().trim().max(100), price: z.string().trim().max(30) }).strict()
const offlineRfqSlot = z.object({ vendorCode: z.string().optional(), name: z.string().trim().min(1).max(250), requestedDate: z.string(), price: z.string().trim().max(30).default(''), dispatchDays: dispatchDays.optional(), transitDays: transitDays.optional() }).strict()
const offlineRfqRow = z.object({ id: z.string().min(1), revision, slots: z.array(offlineRfqSlot).min(1).max(5), winnerSlot: z.number().int().min(0).max(4).optional(), winnerCode: z.string().optional() }).strict()
/**
 * The quotation sheet's save: each part's vendors, winner and quotes (the emailed vendors' prices and dates come from
 * the part's details), and, when its details changed them, its off-system RFQs. One reason covers the save.
 */
const sourcingBatchAction = z.object({ rows: z.array(z.object({ id: z.string().min(1), ...sourcingAction.shape, offSystem: z.array(offlineRfqSlot).max(5).optional() }).strict()).min(1).max(500), reason: z.string().trim().max(1000).default('') }).strict()
const offlineRfqBatch = z.object({ rows: z.array(offlineRfqRow).min(1).max(500), reason: z.string().trim().max(1000).default('') }).strict()
/** One part's quotations from its details: emailed vendors' prices and dates, then its off-system RFQs. */
const lineQuotationsAction = z.object({ revision, quotes: z.array(quote).max(5).default([]), offSystem: z.array(offlineRfqSlot).max(5).optional(), reason: z.string().trim().max(1000).default('') }).strict()
// Dispatch days may be left out only when correcting an older off-system PO that has a delivery day and no days.
const offlinePoBatch = z.object({ rows: z.array(z.object({ id: z.string().min(1), revision, vendorCode: z.string().optional(), vendorName: z.string().trim().min(1).max(250), placedDate: z.string(), dispatchDays: dispatchDays.optional(), transitDays: transitDays.optional(), price: z.string().trim().max(30).default(''), reference: z.string().trim().max(100).default(''), quantity: poQty.optional() }).strict()).min(1).max(500), reason: z.string().trim().max(1000).default('') }).strict()
const shipmentAction = z.object({ revision, quantity: z.number().int().positive(), dispatchedAt: z.string(), reference: z.string().trim().max(100).default('') }).strict()
const shipmentRemoval = z.object({ revision, reason: z.string().trim().min(1).max(1000) }).strict()
const directPriceAction = z.object({ revision, price: z.string().trim().min(1).max(30) }).strict()
const expectedAction = z.object({ revision, revisedExpectedAt: z.string(), reason: z.string().trim().min(1).max(1000) }).strict()
const expectedBatchAction = z.object({ rows: z.array(z.object({ id: z.string().min(1), revision, revisedExpectedAt: z.string() }).strict()).min(1).max(500), reason: z.string().trim().min(1).max(1000) }).strict()
const receiptAction = z.object({ revision, quantity: z.number().int().positive(), receivedAt: z.string(), reason: z.string().trim().max(1000).default('') }).strict()
const partFields = {
  category: z.enum(['MECH', 'ELEC', 'PNEU']),
  description: z.string().trim().max(500),
  modelNo: z.string().trim().min(1).max(250),
  make: z.string().trim().min(1).max(250),
  shortForm: z.string().default(''),
  remarks: z.string().default(''),
  reqQtyPerMachine: z.number().int().min(0).max(1_000_000),
  inStock: z.number().int().min(0).max(100_000_000),
}
const addPartAction = z.object({ assemblyName: z.string().trim().min(1).max(250), ...partFields }).strict()
const updateFields = z.object({
  category: partFields.category.optional(), description: partFields.description.optional(),
  modelNo: partFields.modelNo.optional(), make: partFields.make.optional(),
  shortForm: z.string().optional(), remarks: z.string().optional(),
  reqQtyPerMachine: partFields.reqQtyPerMachine.optional(), inStock: partFields.inStock.optional(),
  purchaseUserId: z.uuid().optional(),
  purchaseRoute: purchaseRoute.optional(),
}).strict()
const batchAction = z.object({ rows: z.array(z.object({ id: z.string().min(1), revision, changes: updateFields }).strict()).min(1).max(500), reason: z.string().trim().max(1000).default('') }).strict()
const approveBatchAction = z.object({ rows: z.array(z.object({ id: z.string().min(1), revision }).strict()).min(1).max(500) }).strict()
const archiveAction = z.object({ revision, reason: z.string().trim().min(1).max(1000) }).strict()
const partKey = (part: { assemblyName: string; category: string; description: string; modelNo: string; make: string }) =>
  [part.assemblyName, part.category, part.description, part.modelNo, part.make].map((value) => cleanLine(value).toLocaleUpperCase('en')).join('\u0000')
const resetApproval = (line: StdOrderLine): StdOrderLine => ({
  ...line, approvedBy: undefined, approvedById: undefined, approvedAt: undefined, approvalSource: undefined,
  rfqSentTo: undefined, rfqSource: undefined, chosenVendorCode: undefined, quotes: undefined,
})
const rowOf = (state: WorkflowState, id: string) => {
  const line = (state.stdLines ?? []).find((item) => item.id === id)
  if (!line || line.archivedAt) throw new DomainError('not_found', 'STD part not found.')
  return line
}
const purchaseLine = (line: StdOrderLine, auth: AuthContext) => {
  if (!canPurchaseStdLine(auth, line.assigneeId, line.purchaseRoute)) throw new DomainError('forbidden', 'This STD part is assigned to another Purchase account.')
}
const minorReceived = (line: StdOrderLine) => line.purchaseRoute === 'minor' && !!line.receipts?.length
const current = (line: StdOrderLine, expected: number) => {
  if (line.revision !== expected) throw new DomainError('conflict', 'STD part changed. Refresh before saving.')
}
const mailPending = (state: WorkflowState, lineId: string) => {
  if ((state.stdDispatches ?? []).some((item) => dispatchHasLine(item, lineId) && (item.status === 'sending' || item.status === 'uncertain'))) throw new DomainError('conflict', 'Settle the pending vendor email before changing this part.')
}
const orderFor = (state: WorkflowState, code: string) => {
  const order = state.machines.find((item) => item.code === code)
  if (!order || order.status === 'Draft' || order.status === 'Deleted') throw new DomainError('not_found', 'Published machine order not found.')
  return order
}
const isoAt = (value: string) => {
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    const date = new Date(`${value}T00:00:00Z`)
    if (!Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value) return value
    throw new DomainError('invalid', 'Enter a real India date.')
  }
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) throw new DomainError('invalid', 'Enter an India date and time.')
  const date = new Date(`${value}:00+05:30`)
  if (Number.isNaN(date.getTime())) throw new DomainError('invalid', 'Enter a real India date and time.')
  const local = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(date).replace(' ', 'T')
  if (local !== value) throw new DomainError('invalid', 'Enter a real India date and time.')
  return date.toISOString()
}
const actualDay = (value: string) => {
  const day = isoAt(value)
  if (day !== value) throw new DomainError('invalid', 'Enter an actual calendar date.')
  const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date())
  if (day > today) throw new DomainError('invalid', 'An off-system event cannot be dated in the future.')
  return day
}
const distinctRows = (rows: { id: string }[]) => {
  if (new Set(rows.map((row) => row.id)).size !== rows.length) throw new DomainError('invalid', 'Choose each STD part once.')
}
const event = async (client: pg.PoolClient, state: WorkflowState, auth: AuthContext, partId: string | null, reason: string, field: string, before: unknown, after: unknown) => {
  const role = auth.permissions.includes('std:import') ? 'Electrical Head' : partId && state.stdLines?.find((line) => line.id === partId)?.purchaseRoute === 'minor' ? 'Purchase Minor' : 'Purchase Major'
  const record = { id: randomUUID(), partId, actor: auth.displayName, actorId: auth.userId, role, at: new Date().toISOString(), reason, changes: [{ field, before, after }], std: true }
  await client.query('insert into workflow_events(id,part_id,actor_id,actor_name,role,reason,changes,created_at) values($1,$2,$3,$4,$5,$6,$7,$8)', [record.id, partId, auth.userId, auth.displayName, role, reason, JSON.stringify(record.changes), record.at])
  return { ...state, audit: [record, ...state.audit] }
}
const activeVendor = (state: WorkflowState, code: string) => {
  const vendor = state.vendors.find((item) => item.code === code) ?? state.stdExternalVendors?.find((item) => item.code === code)
  if (!vendor || 'deletedAt' in vendor && vendor.deletedAt) throw new DomainError('invalid', `Choose an active vendor for ${code}.`)
  return vendor
}
/** A directory vendor whose type includes Hardware. */
const isHardware = (vendor: Record<string, unknown>) => Array.isArray(vendor.categories) && vendor.categories.includes('Hardware')
/** The vendors a part already has: its RFQ vendors and its chosen vendor. */
const vendorsOn = (line: StdOrderLine) => [...line.rfqVendorCodes ?? [], ...line.chosenVendorCode ? [line.chosenVendorCode] : []]
/**
 * STD parts are bought from Hardware vendors: a directory vendor of another type can't be newly chosen. One the part
 * already has (`kept`) stays, and this order's external vendors are always allowed.
 */
const hardwareOnly = (vendor: ReturnType<typeof activeVendor>, kept: (code: string) => boolean) => {
  if ('orderCode' in vendor || isHardware(vendor) || kept(String(vendor.code))) return
  throw new DomainError('invalid', `Only Hardware vendors can be chosen for STD parts. ${String(vendor.name)} is not marked Hardware.`)
}
const manualVendor = (state: WorkflowState, orderCode: string, input: { vendorCode?: string; vendor?: z.infer<typeof externalVendorAction> }, kept: (code: string) => boolean) => {
  if (!!input.vendorCode === !!input.vendor) throw new DomainError('invalid', 'Choose a listed vendor or enter a new vendor name.')
  if (input.vendorCode) {
    const vendor = activeVendor(state, input.vendorCode)
    if ('orderCode' in vendor && vendor.orderCode !== orderCode) throw new DomainError('invalid', 'External vendor belongs to another order.')
    hardwareOnly(vendor, kept)
    return { vendor, vendorCode: input.vendorCode, newVendor: undefined }
  }
  const newVendor = { ...input.vendor!, code: `external:${randomUUID()}`, orderCode, revision: 1 }
  return { vendor: newVendor, vendorCode: newVendor.code, newVendor }
}
/** A vendor counts as kept for several parts only when every one of them already has it. */
const onEvery = (state: WorkflowState, rows: readonly { id: string }[]) => (code: string) => rows.every((row) => {
  const line = state.stdLines?.find((item) => item.id === row.id)
  return !!line && vendorsOn(line).includes(code)
})
const offlineVendor = (state: WorkflowState, orderCode: string, name: string, currentCode: string | undefined, created: NonNullable<WorkflowState['stdExternalVendors']>) => {
  const current = currentCode ? state.vendors.find((item) => item.code === currentCode) ?? state.stdExternalVendors?.find((item) => item.code === currentCode) : undefined
  if (current && current.name === name && (!('orderCode' in current) || current.orderCode === orderCode)) return currentCode!
  const existing = [...state.stdExternalVendors ?? [], ...created].find((item) => item.orderCode === orderCode && item.name.toLocaleLowerCase('en') === name.toLocaleLowerCase('en'))
  if (existing) return existing.code
  const vendor = { code: `external:${randomUUID()}`, orderCode, name, email: '', phone: '', note: '', revision: 1 }
  created.push(vendor)
  return vendor.code
}
const validPrice = (price: string) => !price || !moneyIssue(price, { label: 'Unit price' })
/** A purchase order, emailed or recorded off-system, carries a unit price for every part. */
const poPrice = (price: string) => {
  if (!price || moneyIssue(price, { label: 'Unit price' })) throw new DomainError('invalid', 'Every part on a PO needs a unit price.')
}
const sourcedLine = (state: WorkflowState, line: StdOrderLine, input: z.infer<typeof sourcingAction>): StdOrderLine => {
  if (!line.approvedAt || !line.orderQty || line.poSentAt) throw new DomainError('conflict', 'This STD part is not ready for sourcing.')
  if (input.sourcing === 'RFQ' && (!input.rfqVendorCodes.length || new Set(input.rfqVendorCodes).size !== input.rfqVendorCodes.length)) throw new DomainError('invalid', 'Choose one to five distinct RFQ vendors.')
  if (input.sourcing === 'Direct' && (!input.chosenVendorCode || input.rfqVendorCodes.length)) throw new DomainError('invalid', 'Direct order uses one chosen vendor.')
  const codes = input.sourcing === 'RFQ' ? input.rfqVendorCodes : [input.chosenVendorCode!]
  const kept = vendorsOn(line)
  codes.forEach((code) => {
    const vendor = activeVendor(state, code)
    if ('orderCode' in vendor && vendor.orderCode !== line.orderCode) throw new DomainError('invalid', 'External vendor belongs to another order.')
    hardwareOnly(vendor, (item) => kept.includes(item))
  })
  if (new Set(input.quotes.map((item) => item.vendorCode)).size !== input.quotes.length) throw new DomainError('invalid', 'Each vendor may have one quotation per STD part.')
  if (input.quotes.some((item) => !codes.includes(item.vendorCode) || !validPrice(item.price))) throw new DomainError('invalid', 'Check vendor prices and lead times.')
  // Dispatch days replace an older quote's delivery day; a quote without its own transit takes the vendor profile's.
  const quotes = input.quotes.map((item) => withTransit(state, { ...item, expectedAt: item.dispatchDays !== undefined || !item.expectedAt ? '' : isoAt(item.expectedAt), ...(item.dispatchDays === undefined ? { transitDays: undefined } : {}) }))
  if (input.chosenVendorCode && !codes.includes(input.chosenVendorCode)) throw new DomainError('invalid', 'The chosen vendor must be in the RFQ list.')
  if (input.sourcing === 'RFQ' && input.chosenVendorCode && !line.rfqSentTo?.[input.chosenVendorCode]) throw new DomainError('invalid', 'Send the RFQ before choosing its quotation.')
  if (input.chosenVendorCode) {
    const chosen = quotes.find((item) => item.vendorCode === input.chosenVendorCode)
    if (!chosen || input.sourcing === 'RFQ' && !chosen.price || input.sourcing === 'Direct' && !quoteHasLead(chosen)) throw new DomainError('invalid', input.sourcing === 'RFQ' ? 'The winning vendor needs an agreed price.' : 'A direct order needs the vendor\'s dispatch days.')
  }
  return withPoQty({ ...line, revision: line.revision + 1, sourcing: input.sourcing, rfqVendorCodes: input.sourcing === 'RFQ' ? codes : [], quotes, chosenVendorCode: input.chosenVendorCode, rfqSentTo: line.rfqSentTo }, input.poQty)
}
/**
 * A part's off-system RFQs as recorded or corrected: the vendors (new names become this order's external vendors),
 * request dates, prices and expected dates. Emailed vendors' quotes stay as they are on `line`.
 */
const offSystemLine = (state: WorkflowState, code: string, line: StdOrderLine, row: z.infer<typeof offlineRfqRow>, reason: string, created: NonNullable<WorkflowState['stdExternalVendors']>): StdOrderLine => {
  if (line.orderCode !== code || !line.approvedAt || !line.orderQty || line.cancelledAt || line.poSentAt && line.poSource !== 'manual') throw new DomainError('conflict', 'This STD part cannot save an off-system RFQ.')
  const systemCodes = (line.rfqVendorCodes ?? []).filter((vendorCode) => !line.rfqSource?.[vendorCode])
  const manualCodes = (line.rfqVendorCodes ?? []).filter((vendorCode) => line.rfqSource?.[vendorCode] === 'manual')
  if (row.slots.length + systemCodes.length > 5) throw new DomainError('invalid', 'Choose no more than five RFQ vendors.')
  if (line.poSentAt && row.slots.length !== manualCodes.length) throw new DomainError('conflict', 'A placed PO allows corrections to existing RFQs only.')
  if (manualCodes.some((vendorCode) => !row.slots.some((slot) => slot.vendorCode === vendorCode))) throw new DomainError('conflict', 'Recorded RFQs cannot be removed from the sheet.')
  const rfqSentTo = { ...line.rfqSentTo }, rfqSource = { ...line.rfqSource }
  const codes: string[] = [], remapped = new Map<string, string>(), quotes = (line.quotes ?? []).filter((quote) => systemCodes.includes(quote.vendorCode))
  for (const slot of row.slots) {
    if (slot.vendorCode && !manualCodes.includes(slot.vendorCode)) throw new DomainError('conflict', 'Only off-system RFQ vendors can be corrected here.')
    const requestedDate = actualDay(slot.requestedDate)
    if (!validPrice(slot.price)) throw new DomainError('invalid', 'Check the unit prices.')
    const vendorCode = offlineVendor(state, code, slot.name, slot.vendorCode, created)
    if (codes.includes(vendorCode) || systemCodes.includes(vendorCode)) throw new DomainError('invalid', 'Choose distinct RFQ vendors for this part.')
    codes.push(vendorCode)
    if (slot.vendorCode) remapped.set(slot.vendorCode, vendorCode)
    if (slot.vendorCode && slot.vendorCode !== vendorCode) { delete rfqSentTo[slot.vendorCode]; delete rfqSource[slot.vendorCode] }
    rfqSentTo[vendorCode] = requestedDate; rfqSource[vendorCode] = 'manual'
    // Without dispatch days an older quote keeps its delivery day.
    const stored = slot.vendorCode ? line.quotes?.find((item) => item.vendorCode === slot.vendorCode) : undefined
    quotes.push(withTransit(state, slot.dispatchDays === undefined
      ? { vendorCode, price: slot.price, expectedAt: stored?.dispatchDays === undefined ? stored?.expectedAt ?? '' : '' }
      : { vendorCode, price: slot.price, expectedAt: '', dispatchDays: slot.dispatchDays, ...(slot.transitDays !== undefined ? { transitDays: slot.transitDays } : {}) }))
  }
  if (row.winnerSlot !== undefined && row.winnerCode) throw new DomainError('invalid', 'Choose one winning vendor.')
  if (row.winnerCode && !systemCodes.includes(row.winnerCode)) throw new DomainError('invalid', 'The system winner must be an existing RFQ vendor.')
  const winner = row.winnerSlot !== undefined ? codes[row.winnerSlot] : row.winnerCode ?? line.chosenVendorCode
  if (row.winnerSlot !== undefined && (!winner || !row.slots[row.winnerSlot].price)) throw new DomainError('invalid', 'A winning RFQ vendor needs a unit price.')
  if (row.winnerCode && !quotes.find((quote) => quote.vendorCode === row.winnerCode)?.price) throw new DomainError('invalid', 'A winning RFQ vendor needs a unit price.')
  if (row.winnerCode && !line.rfqSentTo?.[row.winnerCode]) throw new DomainError('invalid', 'Send the RFQ before choosing its quotation.')
  if (line.poSentAt && (row.winnerSlot !== undefined || row.winnerCode) && winner !== remapped.get(line.chosenVendorCode ?? '') && winner !== line.chosenVendorCode) throw new DomainError('conflict', 'A placed PO keeps its existing winner.')
  const chosenVendorCode = row.winnerSlot !== undefined || row.winnerCode ? winner : remapped.get(line.chosenVendorCode ?? '') ?? line.chosenVendorCode
  // An off-system PO's dates follow its winner's lead time; they move only when that lead time is corrected.
  const won = line.poSource === 'manual' && chosenVendorCode && codes.includes(chosenVendorCode) ? quotes.find((quote) => quote.vendorCode === chosenVendorCode) : undefined
  if (line.poSource === 'manual' && chosenVendorCode && codes.includes(chosenVendorCode) && !quoteHasLead(won)) throw new DomainError('invalid', 'A placed PO needs its winner\'s dispatch days.')
  const before = line.quotes?.find((quote) => quote.vendorCode === line.chosenVendorCode)
  const leadMoved = !!won && (won.dispatchDays !== before?.dispatchDays || won.transitDays !== before?.transitDays || (won.dispatchDays === undefined && won.expectedAt.slice(0, 10) !== (before?.expectedAt ?? '').slice(0, 10)))
  const dates = leadMoved ? poDates(won!, leadDay(line.poSentAt)!) : undefined
  const oldDue = leadDay(line.revisedExpectedAt ?? line.expectedAt)
  if (dates?.expectedAt && dates.expectedAt !== oldDue && !reason) throw new DomainError('invalid', 'Enter one reason for the delivery-date correction.')
  const moved = dates?.expectedAt ? { dispatchDueAt: dates.dispatchDueAt, transitDays: dates.transitDays, revisedExpectedAt: dates.expectedAt !== leadDay(line.expectedAt) ? dates.expectedAt : undefined } : {}
  return { ...line, revision: line.revision + 1, sourcing: chosenVendorCode && [...systemCodes, ...codes].includes(chosenVendorCode) ? 'RFQ' : line.sourcing ?? 'RFQ', rfqVendorCodes: [...systemCodes, ...codes], rfqSentTo, rfqSource, quotes, chosenVendorCode, ...moved }
}
/** A quote's price and day as saved, to tell an edit from what is stored. */
const quoteKey = (quotes: readonly Pick<StdQuote, 'vendorCode' | 'price' | 'expectedAt' | 'dispatchDays' | 'transitDays' | 'reference'>[] = []) => JSON.stringify(quotes.map((quote) => [quote.vendorCode, quote.price.trim(), (quote.expectedAt ?? '').slice(0, 10), quote.dispatchDays ?? null, quote.transitDays ?? null, quote.reference ?? '']).sort())
/** A quote's lead time as typed against the stored one: its dispatch and transit days, or an older delivery day. */
const leadEdited = (now: Pick<StdQuote, 'expectedAt' | 'dispatchDays' | 'transitDays'>, before?: Pick<StdQuote, 'expectedAt' | 'dispatchDays' | 'transitDays'>) =>
  (now.dispatchDays ?? null) !== (before?.dispatchDays ?? null) || (now.dispatchDays !== undefined && (now.transitDays ?? null) !== (before?.transitDays ?? null)) || (now.expectedAt ?? '').slice(0, 10) !== (before?.expectedAt ?? '').slice(0, 10)
/**
 * One part from the quotation sheet's save: its vendors, winner and emailed vendors' quotes (sheet and details), then
 * its off-system RFQs when the details changed them. The rules of each part's own save apply: a price only after the
 * RFQ went out, recorded RFQs stay, a placed off-system PO keeps its winner, and a winner needs a price.
 */
const quotationSheetLine = (state: WorkflowState, code: string, line: StdOrderLine, sheet: z.infer<typeof sourcingAction>, offSystem: z.infer<typeof offlineRfqSlot>[] | undefined, reason: string, created: NonNullable<WorkflowState['stdExternalVendors']>): StdOrderLine => {
  const stored = line.quotes ?? []
  const sheetChanged = sheet.sourcing !== (line.sourcing ?? 'RFQ') || JSON.stringify(sheet.rfqVendorCodes) !== JSON.stringify(line.rfqVendorCodes ?? []) || (sheet.chosenVendorCode ?? '') !== (line.chosenVendorCode ?? '') || quoteKey(sheet.quotes) !== quoteKey(stored)
    || sheet.poQty !== undefined && (sheet.poQty ?? undefined) !== line.poQty
  let next = line
  if (sheetChanged) {
    if (sheet.sourcing === 'RFQ') for (const quote of sheet.quotes) {
      const before = stored.find((item) => item.vendorCode === quote.vendorCode)
      const edited = quote.price.trim() !== (before?.price ?? '').trim() || leadEdited(quote, before) || (quote.reference ?? '') !== (before?.reference ?? '')
      if (edited && (quote.price.trim() || quoteHasLead(quote)) && !line.rfqSentTo?.[quote.vendorCode]) throw new DomainError('invalid', 'Send the RFQ before recording its quotation.')
    }
    next = { ...sourcedLine(state, line, sheet), rfqSource: line.rfqSource }
  }
  if (offSystem !== undefined) {
    const manual = (line.rfqVendorCodes ?? []).filter((vendorCode) => line.rfqSource?.[vendorCode] === 'manual')
    if (offSystem.length || manual.length) next = offSystemLine(state, code, { ...next, revision: line.revision }, { id: line.id, revision: line.revision, slots: offSystem }, reason, created)
  }
  const won = next.chosenVendorCode ? next.quotes?.find((quote) => quote.vendorCode === next.chosenVendorCode) : undefined
  if (next.chosenVendorCode && next.sourcing === 'RFQ' && !next.poSentAt && !won?.price) throw new DomainError('invalid', 'The winning vendor needs an agreed price.')
  return { ...next, revision: line.revision + 1 }
}
const view = (state: WorkflowState, auth: AuthContext, code: string) => {
  const order = orderFor(state, code)
  const catalog = new Map((state.stdCatalog ?? []).map((item) => [item.id, item]))
  const lines = (state.stdLines ?? []).filter((line) => !line.archivedAt && line.orderCode === code && (auth.permissions.includes('std:import') || canPurchaseStdLine(auth, line.assigneeId, line.purchaseRoute)))
    .map((line) => ({ ...line, part: catalog.get(line.catalogId), receivedQty: (line.receipts ?? []).reduce((sum, receipt) => sum + receipt.quantity, 0) }))
    .filter((line) => !!line.part)
    .sort((a, b) => a.part!.partNo.localeCompare(b.part!.partNo))
  const ids = new Set(lines.map((line) => line.id))
  if (!auth.permissions.includes('std:import') && !auth.permissions.includes('std:purchase') && !ids.size) throw new DomainError('not_found', 'No assigned STD parts on this order.')
  return { order: { code: order.code, name: order.name, status: order.status, machineCount: order.serials?.length ?? 1, imported: !!state.stdImportedOrders?.includes(code) }, lines, vendors: auth.permissions.includes('std:purchase') ? [...state.vendors.filter((item) => !item.deletedAt).map((item) => ({ code: item.code, name: item.name, email: item.email, hardware: isHardware(item), ...(typeof item.transitDays === 'number' ? { transitDays: item.transitDays } : {}) })), ...(state.stdExternalVendors ?? []).filter((item) => item.orderCode === code).map((item) => ({ ...item, external: true }))] : [], dispatches: (state.stdDispatches ?? []).filter((item) => [...ids].some((id) => dispatchHasLine(item, id))), events: state.audit.filter((item) => item.std && ids.has(String(item.partId))).slice(0, 500) }
}

export const stdRoutes: FastifyPluginAsync<{ pool: pg.Pool; identity: IdentityService; deps: PurchaseMailDeps }> = async (app, { pool, identity, deps }) => {
  await app.register(stdMailRoutes, { pool, deps })
  app.post('/std/orders/:code/external-vendors', { preHandler: requirePermission('std:purchase') }, async (request) => {
    const auth = requireAuth(request), code = (request.params as { code: string }).code, input = externalVendorAction.parse(request.body)
    return withLockedState(pool, async (state, _, client) => {
      assertOrderActive(state, code)
      if (!(state.stdLines ?? []).some((line) => line.orderCode === code && canPurchaseStdLine(auth, line.assigneeId, line.purchaseRoute))) throw new DomainError('forbidden', 'No STD parts on this order are assigned to this Purchase account.')
      const vendor = { ...input, code: `external:${randomUUID()}`, orderCode: code, revision: 1 }
      const changed = { ...state, stdExternalVendors: [...state.stdExternalVendors ?? [], vendor] }
      return { state: await event(client, changed, auth, null, 'Added external vendor', 'External vendor', null, vendor.name), result: { vendor } }
    })
  })
  app.patch('/std/orders/:code/external-vendors/:vendorCode', { preHandler: requirePermission('std:purchase') }, async (request) => {
    const auth = requireAuth(request), { code, vendorCode } = request.params as { code: string; vendorCode: string }, input = externalVendorEdit.parse(request.body)
    return withLockedState(pool, async (state, _, client) => {
      assertOrderActive(state, code)
      if (!(state.stdLines ?? []).some((line) => line.orderCode === code && canPurchaseStdLine(auth, line.assigneeId, line.purchaseRoute))) throw new DomainError('forbidden', 'No STD parts on this order are assigned to this Purchase account.')
      const vendor = state.stdExternalVendors?.find((item) => item.code === vendorCode && item.orderCode === code)
      if (!vendor) throw new DomainError('not_found', 'External vendor not found.')
      if (vendor.revision !== input.revision) throw new DomainError('conflict', 'Vendor details changed. Refresh before saving.')
      const lines = (state.stdLines ?? []).filter((line) => line.orderCode === code && (line.rfqVendorCodes?.includes(vendorCode) || line.chosenVendorCode === vendorCode))
      if (lines.some((line) => !canPurchaseStdLine(auth, line.assigneeId, line.purchaseRoute))) throw new DomainError('forbidden', 'This vendor is used by a part assigned to another Purchase account.')
      lines.forEach((line) => mailPending(state, line.id))
      // A blank transit clears the vendor's own allowance.
      const next = { ...vendor, ...input, transitDays: input.transitDays, revision: vendor.revision + 1 }
      let changed: WorkflowState = { ...state, stdExternalVendors: state.stdExternalVendors!.map((item) => item.code === vendorCode ? next : item) }
      for (const line of lines) changed = await event(client, changed, auth, line.id, 'Corrected external vendor', 'External vendor', vendor, next)
      if (!lines.length) changed = await event(client, changed, auth, null, 'Corrected external vendor', 'External vendor', vendor, next)
      return { state: changed, result: { vendor: next } }
    })
  })
  app.post('/std/orders/:code/rfqs/record', { preHandler: requirePermission('std:purchase') }, async (request) => {
    const auth = requireAuth(request), code = (request.params as { code: string }).code, input = manualRfqAction.parse(request.body)
    distinctRows(input.rows); const day = actualDay(input.requestedDate)
    return withLockedState(pool, async (state, _, client) => {
      assertOrderActive(state, code)
      const { vendor, vendorCode, newVendor } = manualVendor(state, code, input, onEvery(state, input.rows))
      const updates = new Map<string, StdOrderLine>()
      for (const row of input.rows) {
        const line = rowOf(state, row.id); purchaseLine(line, auth); current(line, row.revision); mailPending(state, line.id)
        if (line.orderCode !== code || !line.approvedAt || !line.orderQty || line.poSentAt || line.cancelledAt) throw new DomainError('conflict', 'This STD part cannot record an RFQ.')
        if (line.rfqSentTo?.[vendorCode]) throw new DomainError('conflict', 'This RFQ is already recorded.')
        const codes = [...new Set([...(line.rfqVendorCodes ?? []), vendorCode])]
        if (codes.length > 5) throw new DomainError('invalid', 'Choose no more than five RFQ vendors.')
        const quotes = (line.quotes ?? []).filter((quote) => codes.includes(quote.vendorCode))
        updates.set(line.id, { ...line, revision: line.revision + 1, sourcing: 'RFQ', rfqVendorCodes: codes, chosenVendorCode: line.sourcing === 'Direct' ? undefined : line.chosenVendorCode, rfqSentTo: { ...line.rfqSentTo, [vendorCode]: day }, rfqSource: { ...line.rfqSource, [vendorCode]: 'manual' }, quotes: quotes.some((quote) => quote.vendorCode === vendorCode) ? quotes : [...quotes, { vendorCode, price: '', expectedAt: '' }] })
      }
      let changed: WorkflowState = { ...state, stdLines: state.stdLines!.map((line) => updates.get(line.id) ?? line), ...(newVendor ? { stdExternalVendors: [...state.stdExternalVendors ?? [], newVendor] } : {}) }
      if (newVendor) changed = await event(client, changed, auth, null, 'Added vendor for off-system RFQ', 'External vendor', null, newVendor.name)
      for (const row of input.rows) changed = await event(client, changed, auth, row.id, 'Recorded off-system RFQ', 'RFQ', null, { vendor: vendor.name, requestedDate: day })
      return { state: changed, result: { updated: updates.size } }
    })
  })
  app.post('/std/orders/:code/orders/record', { preHandler: requirePermission('std:purchase') }, async (request) => {
    const auth = requireAuth(request), code = (request.params as { code: string }).code, input = manualPoAction.parse(request.body)
    distinctRows(input.rows); const placed = actualDay(input.placedDate)
    input.rows.forEach((row) => poPrice(row.price))
    return withLockedState(pool, async (state, _, client) => {
      assertOrderActive(state, code)
      const { vendor, vendorCode, newVendor } = manualVendor(state, code, input, onEvery(state, input.rows))
      const lead = withTransit({ ...state, stdExternalVendors: [...state.stdExternalVendors ?? [], ...newVendor ? [newVendor] : []] }, { vendorCode, price: '', expectedAt: '', dispatchDays: input.dispatchDays, ...(input.transitDays !== undefined ? { transitDays: input.transitDays } : {}) })
      const dates = poDates(lead, placed)
      const groupId = randomUUID(), updates = new Map<string, StdOrderLine>()
      for (const row of input.rows) {
        const line = rowOf(state, row.id); purchaseLine(line, auth); current(line, row.revision); mailPending(state, line.id)
        if (line.orderCode !== code || !line.approvedAt || !line.orderQty || line.poSentAt || line.cancelledAt) throw new DomainError('conflict', 'This STD part cannot record a PO.')
        const quoted = !!line.rfqSentTo?.[vendorCode]
        const quotes = (quoted ? line.quotes ?? [] : []).filter((quote) => quote.vendorCode !== vendorCode).concat({ ...lead, price: row.price })
        updates.set(line.id, { ...withPoQty(line, row.quantity), revision: line.revision + 1, sourcing: quoted ? 'RFQ' : 'Direct', rfqVendorCodes: quoted ? line.rfqVendorCodes : [], quotes, chosenVendorCode: vendorCode, poNumber: input.reference || undefined, poSentAt: placed, poSource: 'manual', manualPoId: groupId, ...dates, cancelledAt: undefined, cancelledBy: undefined })
      }
      // A PO for part of a line leaves the rest on a new line of the part (partial ordering).
      let changed: WorkflowState = { ...state, stdLines: withPlacedLines(state.stdLines!, updates), ...(newVendor ? { stdExternalVendors: [...state.stdExternalVendors ?? [], newVendor] } : {}) }
      if (newVendor) changed = await event(client, changed, auth, null, 'Added vendor for off-system PO', 'External vendor', null, newVendor.name)
      for (const row of input.rows) changed = await event(client, changed, auth, row.id, 'Recorded off-system PO', 'PO', null, { vendor: vendor.name, placedDate: placed, dispatchDate: dates.dispatchDueAt, deliveryDate: dates.expectedAt, reference: input.reference, price: row.price })
      return { state: changed, result: { updated: updates.size } }
    })
  })
  app.patch('/std/lines/:id/manual-rfq/:vendorCode', { preHandler: requirePermission('std:purchase') }, async (request) => {
    const auth = requireAuth(request), { id, vendorCode } = request.params as { id: string; vendorCode: string }, input = manualRfqEdit.parse(request.body), day = actualDay(input.requestedDate)
    return withLockedState(pool, async (state, _, client) => {
      const line = rowOf(state, id); purchaseLine(line, auth); current(line, input.revision); assertOrderActive(state, line.orderCode); mailPending(state, id)
      if (line.poSentAt || line.rfqSource?.[vendorCode] !== 'manual') throw new DomainError('conflict', 'Only an open off-system RFQ can be corrected.')
      const { vendorCode: nextVendorCode, newVendor } = manualVendor(state, line.orderCode, input, (item) => vendorsOn(line).includes(item))
      if (nextVendorCode !== vendorCode && line.rfqVendorCodes?.includes(nextVendorCode)) throw new DomainError('invalid', 'This vendor already has an RFQ for the part.')
      const rfqSentTo = { ...line.rfqSentTo }, rfqSource = { ...line.rfqSource }
      delete rfqSentTo[vendorCode]; delete rfqSource[vendorCode]
      rfqSentTo[nextVendorCode] = day; rfqSource[nextVendorCode] = 'manual'
      const next = { ...line, revision: line.revision + 1, rfqVendorCodes: line.rfqVendorCodes!.map((code) => code === vendorCode ? nextVendorCode : code), rfqSentTo, rfqSource, quotes: (line.quotes ?? []).map((quote) => quote.vendorCode === vendorCode ? { ...quote, vendorCode: nextVendorCode } : quote), chosenVendorCode: line.chosenVendorCode === vendorCode ? nextVendorCode : line.chosenVendorCode }
      let changed: WorkflowState = { ...state, stdLines: state.stdLines!.map((item) => item.id === id ? next : item), ...(newVendor ? { stdExternalVendors: [...state.stdExternalVendors ?? [], newVendor] } : {}) }
      if (newVendor) changed = await event(client, changed, auth, null, 'Added vendor for off-system RFQ correction', 'External vendor', null, newVendor.name)
      return { state: await event(client, changed, auth, id, 'Corrected off-system RFQ', 'RFQ', { vendorCode, requestedDate: line.rfqSentTo?.[vendorCode] }, { vendorCode: nextVendorCode, requestedDate: day }), result: { line: next } }
    })
  })
  app.patch('/std/lines/:id/manual-order', { preHandler: requirePermission('std:purchase') }, async (request) => {
    const auth = requireAuth(request), id = (request.params as { id: string }).id, input = manualPoEdit.parse(request.body), placed = actualDay(input.placedDate)
    poPrice(input.price)
    return withLockedState(pool, async (state, _, client) => {
      const line = rowOf(state, id); purchaseLine(line, auth); current(line, input.revision); assertOrderActive(state, line.orderCode); mailPending(state, id)
      if (line.poSource !== 'manual' || !line.poSentAt || (line.receipts ?? []).length) throw new DomainError('conflict', 'Only an unreceived off-system PO can be corrected.')
      const { vendorCode, newVendor } = manualVendor(state, line.orderCode, input, (item) => vendorsOn(line).includes(item))
      const quoted = !!line.rfqSentTo?.[vendorCode]
      const lead = withTransit({ ...state, stdExternalVendors: [...state.stdExternalVendors ?? [], ...newVendor ? [newVendor] : []] }, { vendorCode, price: input.price, expectedAt: '', dispatchDays: input.dispatchDays, ...(input.transitDays !== undefined ? { transitDays: input.transitDays } : {}) })
      const dates = poDates(lead, placed)
      const quotes = (line.quotes ?? []).filter((quote) => quote.vendorCode !== vendorCode).concat(lead)
      const next: StdOrderLine = { ...line, revision: line.revision + 1, sourcing: quoted ? 'RFQ' : 'Direct', chosenVendorCode: vendorCode, quotes, poSentAt: placed, poNumber: input.reference || undefined, ...dates, revisedExpectedAt: undefined }
      let changed: WorkflowState = { ...state, stdLines: state.stdLines!.map((item) => item.id === id ? next : item), ...(newVendor ? { stdExternalVendors: [...state.stdExternalVendors ?? [], newVendor] } : {}) }
      if (newVendor) changed = await event(client, changed, auth, null, 'Added vendor for off-system PO correction', 'External vendor', null, newVendor.name)
      return { state: await event(client, changed, auth, id, 'Corrected off-system PO', 'PO', { vendorCode: line.chosenVendorCode, placedDate: line.poSentAt, dispatchDate: line.dispatchDueAt, deliveryDate: line.expectedAt, reference: line.poNumber }, { vendorCode, placedDate: placed, dispatchDate: dates.dispatchDueAt, deliveryDate: dates.expectedAt, reference: input.reference, price: input.price }), result: { line: next } }
    })
  })
  app.post('/std/orders/:code/off-system/rfqs/save', { preHandler: requirePermission('std:purchase') }, async (request) => {
    const auth = requireAuth(request), code = (request.params as { code: string }).code, input = offlineRfqBatch.parse(request.body)
    distinctRows(input.rows)
    return withLockedState(pool, async (state, _, client) => {
      assertOrderActive(state, code)
      const created: NonNullable<WorkflowState['stdExternalVendors']> = [], updates = new Map<string, StdOrderLine>()
      for (const row of input.rows) {
        const line = rowOf(state, row.id); purchaseLine(line, auth); current(line, row.revision); mailPending(state, line.id)
        updates.set(line.id, offSystemLine(state, code, line, row, input.reason, created))
      }
      let changed: WorkflowState = { ...state, stdLines: state.stdLines!.map((line) => updates.get(line.id) ?? line), stdExternalVendors: [...state.stdExternalVendors ?? [], ...created] }
      for (const vendor of created) changed = await event(client, changed, auth, null, 'Added off-system RFQ vendor', 'External vendor', null, vendor.name)
      for (const row of input.rows) changed = await event(client, changed, auth, row.id, input.reason || 'Saved off-system RFQ sheet', 'Off-system RFQ', state.stdLines!.find((line) => line.id === row.id), updates.get(row.id))
      return { state: changed, result: { updated: updates.size } }
    })
  })
  // One part's quotations from its details: the emailed vendors' prices and dates, then its off-system RFQs, in one
  // save with every rule of the sheet and of the off-system records.
  app.put('/std/orders/:code/lines/:id/quotations', { preHandler: requirePermission('std:purchase') }, async (request) => {
    const auth = requireAuth(request), params = request.params as { code: string; id: string }, input = lineQuotationsAction.parse(request.body)
    return withLockedState(pool, async (state, _, client) => {
      assertOrderActive(state, params.code)
      const before = rowOf(state, params.id); purchaseLine(before, auth); current(before, input.revision); mailPending(state, before.id)
      if (before.orderCode !== params.code) throw new DomainError('invalid', 'This STD part belongs to another machine order.')
      const emailed = (before.rfqVendorCodes ?? []).filter((vendorCode) => before.rfqSource?.[vendorCode] !== 'manual')
      const manual = (before.rfqVendorCodes ?? []).filter((vendorCode) => before.rfqSource?.[vendorCode] === 'manual')
      const day = (value: string) => value ? value.slice(0, 10) : ''
      const sameQuote = (a?: StdQuote, b?: StdQuote) => (a?.price ?? '').trim() === (b?.price ?? '').trim() && !leadEdited(a ?? { expectedAt: '' }, b) && (a?.reference ?? '') === (b?.reference ?? '')
      if (input.quotes.some((item) => !emailed.includes(item.vendorCode))) throw new DomainError('invalid', 'A quotation needs a vendor who received the RFQ.')
      if (new Set(input.quotes.map((item) => item.vendorCode)).size !== input.quotes.length) throw new DomainError('invalid', 'Each vendor may have one quotation per STD part.')
      const stored = (code: string) => before.quotes?.find((item) => item.vendorCode === code)
      const quotesChanged = emailed.some((code) => !sameQuote(input.quotes.find((item) => item.vendorCode === code), stored(code)))
      let line = before
      if (quotesChanged) {
        if (before.sourcing === 'Direct') throw new DomainError('conflict', 'A direct order has no quotations to record.')
        if (input.quotes.some((item) => (item.price || quoteHasLead(item)) && !before.rfqSentTo?.[item.vendorCode])) throw new DomainError('invalid', 'Send the RFQ before recording its quotation.')
        const kept = (before.quotes ?? []).filter((item) => !emailed.includes(item.vendorCode)).map((item) => ({ ...item, expectedAt: day(item.expectedAt) }))
        const next = sourcedLine(state, before, { revision: before.revision, sourcing: 'RFQ', rfqVendorCodes: before.rfqVendorCodes ?? [], quotes: [...emailed.flatMap((code) => {
          const sent = input.quotes.find((item) => item.vendorCode === code)
          return sent ? [{ ...sent, expectedAt: day(sent.expectedAt) }] : stored(code) ? [{ ...stored(code)!, expectedAt: day(stored(code)!.expectedAt) }] : []
        }), ...kept], chosenVendorCode: before.chosenVendorCode })
        // A recorded RFQ keeps its source; the sheet's save keeps the rest.
        line = { ...next, rfqSource: before.rfqSource }
      }
      const created: NonNullable<WorkflowState['stdExternalVendors']> = []
      const offChanged = input.offSystem !== undefined && (input.offSystem.length > 0 || manual.length > 0)
      if (offChanged) line = offSystemLine(state, params.code, { ...line, revision: before.revision }, { id: before.id, revision: before.revision, slots: input.offSystem! }, input.reason, created)
      if (!quotesChanged && !offChanged) return { state, result: { updated: 0, revision: before.revision } }
      line = { ...line, revision: before.revision + 1 }
      let changed: WorkflowState = { ...state, stdLines: state.stdLines!.map((item) => item.id === before.id ? line : item), stdExternalVendors: [...state.stdExternalVendors ?? [], ...created] }
      for (const vendor of created) changed = await event(client, changed, auth, null, 'Added off-system RFQ vendor', 'External vendor', null, vendor.name)
      if (quotesChanged) changed = await event(client, changed, auth, before.id, 'Saved STD quotation sheet', 'Quotation', { sourcing: before.sourcing, vendor: before.chosenVendorCode, quotes: before.quotes }, { sourcing: line.sourcing, vendor: line.chosenVendorCode, quotes: line.quotes })
      if (offChanged) changed = await event(client, changed, auth, before.id, input.reason || 'Saved off-system RFQ sheet', 'Off-system RFQ', before, line)
      return { state: changed, result: { updated: 1, revision: line.revision } }
    })
  })
  app.post('/std/orders/:code/off-system/pos/save', { preHandler: requirePermission('std:purchase') }, async (request) => {
    const auth = requireAuth(request), code = (request.params as { code: string }).code, input = offlinePoBatch.parse(request.body)
    distinctRows(input.rows)
    return withLockedState(pool, async (state, _, client) => {
      assertOrderActive(state, code)
      const created: NonNullable<WorkflowState['stdExternalVendors']> = [], updates = new Map<string, StdOrderLine>()
      for (const row of input.rows) {
        const line = rowOf(state, row.id); purchaseLine(line, auth); current(line, row.revision); mailPending(state, line.id)
        if (line.orderCode !== code || !line.approvedAt || !line.orderQty || line.cancelledAt || line.poSentAt && line.poSource !== 'manual') throw new DomainError('conflict', 'This STD part cannot save an off-system PO.')
        const placedDate = actualDay(row.placedDate)
        poPrice(row.price)
        const manual = line.poSource === 'manual'
        const vendorCode = offlineVendor(state, code, row.vendorName, row.vendorCode ?? line.chosenVendorCode, created)
        const quote = (line.quotes ?? []).find((item) => item.vendorCode === vendorCode)
        // The lead time typed, or (correcting an older record that has a delivery day and no days) the one recorded.
        if (row.dispatchDays === undefined && !(manual && quote && quote.dispatchDays === undefined && line.expectedAt)) throw new DomainError('invalid', 'Enter the dispatch days the vendor quoted.')
        const lead: StdQuote = row.dispatchDays === undefined ? { ...quote!, price: row.price }
          : withTransit({ ...state, stdExternalVendors: [...state.stdExternalVendors ?? [], ...created] }, { vendorCode, price: row.price, expectedAt: '', dispatchDays: row.dispatchDays, ...(row.transitDays !== undefined ? { transitDays: row.transitDays } : {}) })
        const quotes = (line.quotes ?? []).filter((item) => item.vendorCode !== vendorCode).concat(lead)
        // A recorded PO keeps its dates, revised ones too, unless its placed day or lead time is corrected.
        const leadMoved = !manual || placedDate !== leadDay(line.poSentAt) || lead.dispatchDays !== quote?.dispatchDays || lead.transitDays !== quote?.transitDays
        const dates = leadMoved && lead.dispatchDays !== undefined ? poDates(lead, placedDate) : undefined
        if (manual && dates && dates.expectedAt !== leadDay(line.revisedExpectedAt ?? line.expectedAt) && !input.reason) throw new DomainError('invalid', 'Enter one reason for the delivery-date correction.')
        const placedDates = !dates ? {} : manual
          ? { dispatchDueAt: dates.dispatchDueAt, transitDays: dates.transitDays, revisedExpectedAt: dates.expectedAt !== leadDay(line.expectedAt) ? dates.expectedAt : undefined }
          : { ...dates, revisedExpectedAt: undefined }
        // A new off-system PO may be for part of the line; a recorded one keeps its quantity.
        if (manual && row.quantity !== undefined && row.quantity !== line.orderQty) throw new DomainError('forbidden', 'The sent purchase order is final.')
        updates.set(line.id, { ...(manual ? line : withPoQty(line, row.quantity)), revision: line.revision + 1, sourcing: line.rfqSentTo?.[vendorCode] ? 'RFQ' : 'Direct', chosenVendorCode: vendorCode, quotes, rfqVendorCodes: line.rfqSentTo?.[vendorCode] ? line.rfqVendorCodes : [], poSentAt: placedDate, poSource: 'manual', manualPoId: line.manualPoId ?? randomUUID(), poNumber: row.reference || undefined, ...placedDates, cancelledAt: undefined, cancelledBy: undefined })
      }
      const placedNow = new Map([...updates].filter(([id]) => rowOf(state, id).poSource !== 'manual'))
      const corrected = new Map([...updates].filter(([id]) => !placedNow.has(id)))
      let changed: WorkflowState = { ...state, stdLines: withPlacedLines(state.stdLines!.map((line) => corrected.get(line.id) ?? line), placedNow), stdExternalVendors: [...state.stdExternalVendors ?? [], ...created] }
      for (const vendor of created) changed = await event(client, changed, auth, null, 'Added off-system PO vendor', 'External vendor', null, vendor.name)
      for (const row of input.rows) changed = await event(client, changed, auth, row.id, input.reason || 'Saved off-system PO sheet', 'Off-system PO', state.stdLines!.find((line) => line.id === row.id), updates.get(row.id))
      return { state: changed, result: { updated: updates.size } }
    })
  })
  app.get('/std/orders', { preHandler: requirePermission('std:read') }, async (request) => {
    const auth = requireAuth(request), { state } = await readState(pool)
    return { orders: state.machines.filter((order) => order.status !== 'Draft' && order.status !== 'Deleted' && (auth.permissions.includes('std:import') || (state.stdLines ?? []).some((line) => !line.archivedAt && line.orderCode === order.code && (auth.permissions.includes('std:purchase') || canReceiveMinorStdLine(auth, line.assigneeId, line.purchaseRoute))))).map((order) => ({ code: order.code, name: order.name, status: order.status, machineCount: order.serials?.length ?? 1, serials: order.serials ?? [] })) }
  })
  app.get('/std/orders/:code', { preHandler: requirePermission('std:read') }, async (request) => view((await readState(pool)).state, requireAuth(request), (request.params as { code: string }).code))
  app.get('/std/orders/:code/major-overview', { preHandler: requirePermission('std:purchase') }, async (request) => {
    const auth = requireAuth(request), { state } = await readState(pool)
    const order = orderFor(state, (request.params as { code: string }).code)
    if (order.status === 'Draft' || order.status === 'Deleted') throw new DomainError('not_found', 'Order not found.')
    const catalog = new Map((state.stdCatalog ?? []).map((part) => [part.id, part]))
    const vendors = new Map([...state.vendors.map((vendor) => [String(vendor.code), String(vendor.name)]), ...(state.stdExternalVendors ?? []).filter((vendor) => vendor.orderCode === order.code).map((vendor) => [vendor.code, vendor.name])] as [string, string][])
    const lines = (state.stdLines ?? []).filter((line) => !line.archivedAt && line.orderCode === order.code).flatMap((line) => {
      const part = catalog.get(line.catalogId)
      if (!part) return []
      // A PO needs the chosen vendor's unit price and lead time; an RFQ winner must also have had the RFQ.
      const chosen = line.chosenVendorCode ? line.quotes?.find((quote) => quote.vendorCode === line.chosenVendorCode) : undefined
      const needs = !line.chosenVendorCode || line.poSentAt ? undefined : !quoteHasLead(chosen) ? 'lead' as const : !chosen?.price?.trim() ? 'price' as const : undefined
      return [{
        id: line.id, part, reqQtyPerMachine: line.reqQtyPerMachine, inStock: line.inStock, orderQty: line.orderQty,
        ...(line.poQty !== undefined ? { poQty: line.poQty } : {}), ...(line.splitOf ? { splitOf: line.splitOf } : {}),
        approvedBy: line.approvedBy, approvedAt: line.approvedAt, assigneeId: line.assigneeId, assigneeName: line.assigneeName,
        purchaseRoute: line.purchaseRoute, chosenVendorCode: line.chosenVendorCode,
        readyForPo: !!chosen && quoteHasLead(chosen) && !!chosen.price?.trim() && (line.sourcing === 'Direct' || !!line.rfqSentTo?.[chosen.vendorCode]), needs,
        vendorName: line.chosenVendorCode ? vendors.get(line.chosenVendorCode) ?? line.chosenVendorCode : undefined,
        poSentAt: line.poSentAt, poNumber: line.poNumber, poSource: line.poSource, dispatchDueAt: line.dispatchDueAt, transitDays: line.transitDays, expectedAt: line.expectedAt, revisedExpectedAt: line.revisedExpectedAt,
        shipments: (line.shipments ?? []).map((shipment) => ({ quantity: shipment.quantity, dispatchedAt: shipment.dispatchedAt })),
        receipts: (line.receipts ?? []).map((receipt) => ({ quantity: receipt.quantity, receivedAt: receipt.receivedAt })),
        receivedQty: (line.receipts ?? []).reduce((sum, receipt) => sum + receipt.quantity, 0),
        canAct: canPurchaseStdLine(auth, line.assigneeId, line.purchaseRoute),
      }]
    }).sort((a, b) => a.part.partNo.localeCompare(b.part.partNo))
    return { order: { code: order.code, name: order.name, status: order.status, machineCount: order.serials?.length ?? 1 }, lines }
  })
  app.get('/std/purchase-accounts', { preHandler: requirePermission('std:assign') }, async () => ({ accounts: (await identity.listUsers()).filter((user) => user.status === 'active').flatMap((user) => (['purchase', 'purchase_minor'] as const).filter((role) => user.roles.includes(role)).map((role) => ({ id: user.id, name: user.displayName, loginId: user.loginId, purchaseRoute: role === 'purchase' ? 'major' as const : 'minor' as const }))).sort((a, b) => a.purchaseRoute.localeCompare(b.purchaseRoute) || a.name.localeCompare(b.name) || a.loginId.localeCompare(b.loginId)) }))
  app.get('/std/minor/lines', { preHandler: requirePermission('std:minor:receive') }, async (request) => {
    const auth = requireAuth(request), { state } = await readState(pool)
    const catalog = new Map((state.stdCatalog ?? []).map((part) => [part.id, part]))
    const orders = new Map(state.machines.filter((order) => order.status !== 'Draft' && order.status !== 'Deleted').map((order) => [order.code, order]))
    return { lines: (state.stdLines ?? []).filter((line) => !line.archivedAt && canReceiveMinorStdLine(auth, line.assigneeId, line.purchaseRoute) && orders.has(line.orderCode)).flatMap((line) => {
      const part = catalog.get(line.catalogId)
      if (!part) return []
      return [{ id: line.id, orderCode: line.orderCode, machineName: orders.get(line.orderCode)!.name, orderStatus: orders.get(line.orderCode)!.status, orderQty: line.orderQty, receivedQty: (line.receipts ?? []).reduce((sum, receipt) => sum + receipt.quantity, 0), revision: line.revision, approvedAt: line.approvedAt, poSentAt: line.poSentAt, routedAt: line.routedAt, part: { partNo: part.partNo, description: part.description, modelNo: part.modelNo, make: part.make } }]
    }).sort((a, b) => (b.routedAt ?? '').localeCompare(a.routedAt ?? '') || b.orderCode.localeCompare(a.orderCode) || a.id.localeCompare(b.id)) }
  })
  app.get('/std/orders/:code/template', { preHandler: requirePermission('std:import') }, async (request, reply) => {
    const code = (request.params as { code: string }).code
    const { state } = await readState(pool)
    const { lines } = view(state, requireAuth(request), code)
    const sheet = XLSX.utils.aoa_to_sheet([[...STD_HEADERS, 'APPROVED BY'], ...lines.map((line) => [line.part!.assemblyName, line.part!.remarks ?? '', line.part!.category, line.part!.partNo, line.part!.shortForm ?? '', line.part!.description, line.part!.modelNo, line.part!.make, line.reqQtyPerMachine, line.inStock, line.approvedBy ?? ''])])
    const book = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(book, sheet, 'STD')
    reply.header('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
    reply.header('Content-Disposition', `attachment; filename="${code}-STD.xlsx"`)
    return reply.send(XLSX.write(book, { type: 'buffer', bookType: 'xlsx' }) as Buffer)
  })
  app.post('/std/orders/:code/lines', { preHandler: requirePermission('std:import') }, async (request) => {
    const auth = requireAuth(request), code = (request.params as { code: string }).code, input = addPartAction.parse(request.body)
    return withLockedState(pool, async (state, _, client) => {
      assertOrderActive(state, code)
      const prepared = prepareStdImport(state, code, [{ ...input, partNo: '', row: 1 }])
      if (prepared.issues.length || !prepared.rows.length) throw new DomainError('invalid', prepared.issues[0]?.message ?? 'Check the STD part details.')
      const row = prepared.rows[0]
      const existing = (state.stdLines ?? []).find((line) => line.id === row.lineId)
      if (existing && !existing.archivedAt) throw new DomainError('conflict', 'This STD part is already on the selected order.')
      const next = commitStdImport(state, code, prepared.rows)
      next.stdImportedOrders = state.stdImportedOrders ?? []
      const line = next.stdLines!.find((item) => item.id === row.lineId)!
      return { state: await event(client, next, auth, line.id, existing ? 'Restored STD part' : 'Added STD part', 'STD part', null, row.partNo), result: { line, part: next.stdCatalog!.find((part) => part.id === line.catalogId) } }
    })
  })
  app.post('/std/orders/:code/lines/batch', { preHandler: requirePermission('std:import') }, async (request) => {
    const auth = requireAuth(request), code = (request.params as { code: string }).code, input = batchAction.parse(request.body)
    if (new Set(input.rows.map((row) => row.id)).size !== input.rows.length) throw new DomainError('invalid', 'A STD part may appear only once in a save.')
    const users = await identity.listUsers()
    const people = new Map(users.filter((user) => user.status === 'active' && (user.roles.includes('purchase') || user.roles.includes('purchase_minor'))).map((user) => [user.id, user]))
    return withLockedState(pool, async (state, _, client) => {
      assertOrderActive(state, code)
      const catalog = [...state.stdCatalog ?? []], lines = [...state.stdLines ?? []]
      const beforeLines = new Map(lines.map((line) => [line.id, line]))
      const beforeCatalog = new Map(catalog.map((part) => [part.id, part]))
      const touched = new Set<string>()
      let reasonRequired = false
      for (const row of input.rows) {
        const original = rowOf(state, row.id); current(original, row.revision)
        if (row.changes.purchaseRoute && !row.changes.purchaseUserId) throw new DomainError('invalid', `${row.id}: choose a Purchase Person with the route.`)
        if (minorReceived(original) && Object.keys(row.changes).some((key) => !['shortForm', 'remarks'].includes(key))) throw new DomainError('conflict', `${row.id}: a received Minor part cannot be changed or rerouted.`)
        if (original.orderCode !== code) throw new DomainError('invalid', 'All STD rows must belong to the selected order.')
        const labelOnly = Object.keys(row.changes).length > 0 && Object.keys(row.changes).every((key) => key === 'shortForm' || key === 'remarks')
        if (original.poSentAt && !labelOnly && (Object.keys(row.changes).some((key) => key !== 'purchaseUserId' && key !== 'purchaseRoute') || users.some((user) => user.id === original.assigneeId && user.status === 'active') || row.changes.purchaseRoute === 'minor')) throw new DomainError('conflict', `${row.id}: cancel the sent PO before editing.`)
        if (!labelOnly) mailPending(state, original.id)
        const index = lines.findIndex((line) => line.id === row.id)
        const partIndex = catalog.findIndex((part) => part.id === original.catalogId)
        if (partIndex < 0) throw new DomainError('conflict', 'STD catalogue item is missing.')
        const part = catalog[partIndex]
        const updatedPart = { ...part, ...Object.fromEntries((['category', 'description', 'modelNo', 'make', 'shortForm', 'remarks'] as const).filter((key) => row.changes[key] !== undefined).map((key) => [key, row.changes[key]])) }
        const detailsChanged = partKey(updatedPart) !== partKey(part)
        const labelsChanged = updatedPart.shortForm !== part.shortForm || updatedPart.remarks !== part.remarks
        if (detailsChanged) {
          if (catalog.some((item) => item.id !== part.id && item.modelCode === part.modelCode && partKey(item) === partKey(updatedPart))) throw new DomainError('conflict', `${part.partNo}: these details duplicate another STD item.`)
          for (let n = 0; n < lines.length; n++) {
            if (lines[n].catalogId !== part.id || lines[n].archivedAt) continue
            if (lines[n].poSentAt || minorReceived(lines[n])) throw new DomainError('conflict', `${part.partNo}: a sent PO or Minor receipt locks shared details.`)
            mailPending(state, lines[n].id)
            lines[n] = { ...resetApproval(lines[n]), revision: lines[n].revision + 1 }
            touched.add(lines[n].id)
          }
          catalog[partIndex] = updatedPart
          reasonRequired = true
        } else if (labelsChanged) {
          for (let n = 0; n < lines.length; n++) {
            if (lines[n].catalogId !== part.id || lines[n].archivedAt) continue
            lines[n] = { ...lines[n], revision: lines[n].revision + 1 }
            touched.add(lines[n].id)
          }
          catalog[partIndex] = updatedPart
        }
        let line = lines[index]
        const qty = row.changes.reqQtyPerMachine ?? line.reqQtyPerMachine
        const stock = row.changes.inStock ?? line.inStock
        const quantityChanged = qty !== line.reqQtyPerMachine
        if (qty !== line.reqQtyPerMachine || stock !== line.inStock) {
          if (stdSplit(lines, line)) throw new DomainError('conflict', `${part.partNo}: part of the quantity is on order, so its quantity per machine and stock are locked.`)
          line = { ...resetApproval(line), reqQtyPerMachine: qty, inStock: stock, orderQty: Math.max(qty * (orderFor(state, code).serials?.length ?? 1) - stock, 0), revision: line.revision + 1 }
          if (quantityChanged) reasonRequired = true
          touched.add(line.id)
        }
        if (row.changes.purchaseUserId && (row.changes.purchaseUserId !== line.assigneeId || (row.changes.purchaseRoute ?? 'major') !== (line.purchaseRoute ?? 'major'))) {
          const person = people.get(row.changes.purchaseUserId)
          const route = row.changes.purchaseRoute ?? 'major'
          if (!person?.roles.includes(route === 'minor' ? 'purchase_minor' : 'purchase')) throw new DomainError('invalid', `${part.partNo}: choose an active Purchase ${route} account.`)
          if (line.orderQty === 0) throw new DomainError('invalid', `${part.partNo}: no quantity needs purchasing.`)
          if (!line.approvedAt && !line.poSentAt) throw new DomainError('invalid', `${part.partNo}: approve its calculated quantity before routing.`)
          line = { ...line, assigneeId: person.id, assigneeName: person.displayName, purchaseRoute: route, routedAt: new Date().toISOString(), revision: line.revision + 1 }
          touched.add(line.id)
        }
        lines[index] = line
      }
      if (!touched.size) throw new DomainError('invalid', 'No STD changes to save.')
      if (reasonRequired && !input.reason) throw new DomainError('invalid', 'Enter one reason for these STD corrections.')
      let next: WorkflowState = { ...state, stdCatalog: catalog, stdLines: lines }
      for (const id of touched) {
        const before = beforeLines.get(id)!, after = lines.find((line) => line.id === id)!
        const oldPart = beforeCatalog.get(before.catalogId), newPart = catalog.find((part) => part.id === after.catalogId)
        const labelsChanged = oldPart?.shortForm !== newPart?.shortForm || oldPart?.remarks !== newPart?.remarks
        const label = input.reason || (before.inStock !== after.inStock ? 'Stock corrected' : labelsChanged ? 'STD labels updated' : 'Routed STD part to Purchase')
        next = await event(client, next, auth, id, label, 'STD sheet', { part: oldPart, line: before }, { part: newPart, line: after })
      }
      return { state: next, result: { updated: touched.size } }
    })
  })
  app.post('/std/orders/:code/lines/approve-batch', { preHandler: requirePermission('std:approve') }, async (request) => {
    const auth = requireAuth(request), code = (request.params as { code: string }).code, input = approveBatchAction.parse(request.body)
    if (new Set(input.rows.map((row) => row.id)).size !== input.rows.length) throw new DomainError('invalid', 'A STD part may be approved only once in a batch.')
    return withLockedState(pool, async (state, _, client) => {
      assertOrderActive(state, code)
      const lines = [...state.stdLines ?? []]
      let next: WorkflowState = state
      for (const row of input.rows) {
        const line = rowOf(state, row.id); current(line, row.revision)
        if (line.orderCode !== code || line.poSentAt || minorReceived(line)) throw new DomainError('conflict', 'This STD part cannot be approved on the selected order.')
        mailPending(state, line.id)
        const approved: StdOrderLine = { ...line, approvedById: auth.userId, approvedBy: auth.displayName, approvedAt: new Date().toISOString(), approvalSource: 'electrical', cancelledAt: undefined, cancelledBy: undefined, revision: line.revision + 1 }
        lines[lines.findIndex((item) => item.id === line.id)] = approved
        next = await event(client, next, auth, line.id, 'Verified calculated order quantity', 'APPROVED BY', line.approvedBy ?? null, auth.displayName)
      }
      return { state: { ...next, stdLines: lines }, result: { approved: input.rows.length } }
    })
  })
  app.delete('/std/lines/:id', { preHandler: requirePermission('std:import') }, async (request) => {
    const auth = requireAuth(request), input = archiveAction.parse(request.body)
    return withLockedState(pool, async (state, _, client) => {
      const line = rowOf(state, (request.params as { id: string }).id); current(line, input.revision); assertOrderActive(state, line.orderCode); mailPending(state, line.id)
      if (line.poSentAt || minorReceived(line)) throw new DomainError('conflict', 'A sent PO or Minor receipt locks this STD part.')
      const archived = { ...line, archivedAt: new Date().toISOString(), archivedBy: auth.displayName, revision: line.revision + 1 }
      const changed = { ...state, stdLines: state.stdLines!.map((item) => item.id === line.id ? archived : item) }
      return { state: await event(client, changed, auth, line.id, input.reason, 'STD part archived', line.orderCode, null), result: { id: line.id } }
    })
  })
  app.post('/std/orders/:code/imports/preview', { preHandler: requirePermission('std:import') }, async (request) => {
    const auth = requireAuth(request), code = (request.params as { code: string }).code
    const { state, version } = await readState(pool)
    assertOrderActive(state, code)
    const upload = await request.file({ limits: { fileSize: MAX_STD_WORKBOOK_BYTES, files: 1 } })
    if (!upload) throw new DomainError('invalid', 'Choose an STD list workbook.')
    const buffer = await readAttachment(upload, MAX_STD_WORKBOOK_BYTES)
    const parsed = parseStdWorkbook(buffer, upload.filename)
    // Row problems from reading and from numbering are reported together, so one upload shows every cell to fix.
    const sheetProblem = parsed.issues.some((issue) => issue.kind !== 'row')
    const prepared = sheetProblem ? { rows: [] as PreparedStdRow[], issues: [] } : prepareStdImport(state, code, parsed.rows)
    const wholeList = prepared.issues.some((issue) => issue.kind === 'sheet')
    const issues = locateStdIssues(wholeList ? prepared.issues : [...parsed.issues, ...prepared.issues], parsed)
    if (issues.length) return { id: null, issues, rows: [], layout: parsed.layout }
    const sourceKey = await putPrivate(buffer, 'imports', 'xlsx')
    const id = randomUUID()
    await pool.query('insert into workflow_imports(id,machine_code,kind,actor_id,filename,sha256,source_key,rows,preview,state_version,status,created_at,expires_at) values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,now(),now()+interval \'30 minutes\')', [id, code, 'STD_BOP', auth.userId, upload.filename, parsed.sha256, sourceKey, JSON.stringify(prepared.rows), JSON.stringify({ count: prepared.rows.length }), version, 'preview'])
    return { id, issues: [], rows: prepared.rows }
  })
  app.post('/std/imports/:id/commit', { preHandler: requirePermission('std:import') }, async (request) => {
    const auth = requireAuth(request), id = (request.params as { id: string }).id
    return withLockedState(pool, async (state, version, client) => {
      const batch = (await client.query<{ machine_code: string; actor_id: string; rows: PreparedStdRow[]; state_version: number; status: string; expires_at: Date; filename: string }>('select * from workflow_imports where id=$1 and kind=$2 for update', [id, 'STD_BOP'])).rows[0]
      if (!batch) throw new DomainError('not_found', 'STD import preview not found.')
      if (batch.actor_id !== auth.userId) throw new DomainError('forbidden', 'Only the previewing Electrical Head may commit this import.')
      if (batch.status !== 'preview' || batch.expires_at < new Date() || batch.state_version !== version) throw new DomainError('conflict', 'Import preview is stale. Upload the workbook again.')
      assertOrderActive(state, batch.machine_code)
      let next = commitStdImport(state, batch.machine_code, batch.rows)
      for (const row of batch.rows) {
        const before = (state.stdLines ?? []).find((line) => line.id === row.lineId)
        const after = next.stdLines?.find((line) => line.id === row.lineId)
        if (before && after?.approvalSource === 'workbook' && before.approvedBy !== after.approvedBy) {
          next = await event(client, next, auth, row.lineId, `Imported approval from ${batch.filename}`, 'APPROVED BY', before.approvedBy ?? null, after.approvedBy)
        }
      }
      next.stdImportedOrders = [...new Set([...(state.stdImportedOrders ?? []), batch.machine_code])]
      await client.query('update workflow_imports set status=$2 where id=$1', [id, 'committed'])
      return { state: await event(client, next, auth, null, `Imported ${batch.filename}`, 'STD BOP import', null, `${batch.rows.length} rows`), result: { count: batch.rows.length } }
    })
  })
  app.patch('/std/lines/:id/stock', { preHandler: requirePermission('std:approve') }, async (request) => {
    const auth = requireAuth(request), { revision: expected, inStock, reason } = stockAction.parse(request.body)
    return withLockedState(pool, async (state, _, client) => {
      const line = rowOf(state, (request.params as { id: string }).id); current(line, expected); assertOrderActive(state, line.orderCode); mailPending(state, line.id)
      if (line.poSentAt || minorReceived(line)) throw new DomainError('conflict', 'A sent PO or Minor receipt locks stock.')
      if (stdSplit(state.stdLines, line)) throw new DomainError('conflict', 'Part of the quantity is on order, so its stock is locked.')
      const machineCount = orderFor(state, line.orderCode).serials?.length ?? 1
      const next = { ...line, inStock, orderQty: Math.max(line.reqQtyPerMachine * machineCount - inStock, 0), revision: line.revision + 1, approvedBy: undefined, approvedById: undefined, approvedAt: undefined, approvalSource: undefined, rfqSentTo: undefined, chosenVendorCode: undefined, quotes: undefined }
      const changed = { ...state, stdLines: state.stdLines!.map((item) => item.id === line.id ? next : item) }
      return { state: await event(client, changed, auth, line.id, reason, 'IN STOCK', line.inStock, inStock), result: { line: next } }
    })
  })
  app.post('/std/lines/:id/approve', { preHandler: requirePermission('std:approve') }, async (request) => {
    const auth = requireAuth(request), { revision: expected } = lineAction.parse(request.body)
    return withLockedState(pool, async (state, _, client) => {
      const line = rowOf(state, (request.params as { id: string }).id); current(line, expected); assertOrderActive(state, line.orderCode); mailPending(state, line.id)
      if (line.poSentAt || minorReceived(line)) throw new DomainError('conflict', 'A sent PO or Minor receipt locks approval.')
      const next = { ...line, revision: line.revision + 1, approvedById: auth.userId, approvedBy: auth.displayName, approvedAt: new Date().toISOString(), approvalSource: 'electrical' as const, cancelledAt: undefined, cancelledBy: undefined }
      const changed = { ...state, stdLines: state.stdLines!.map((item) => item.id === line.id ? next : item) }
      return { state: await event(client, changed, auth, line.id, 'Verified calculated order quantity', 'APPROVED BY', line.approvedBy ?? null, auth.displayName), result: { line: next } }
    })
  })
  app.post('/std/lines/:id/assign', { preHandler: requirePermission('std:assign') }, async (request) => {
    const auth = requireAuth(request), { revision: expected, purchaseUserId, purchaseRoute: route } = assignAction.parse(request.body)
    const users = await identity.listUsers()
    const account = users.find((user) => user.id === purchaseUserId && user.status === 'active' && user.roles.includes(route === 'minor' ? 'purchase_minor' : 'purchase'))
    if (!account) throw new DomainError('invalid', 'Choose an active Purchase account.')
    return withLockedState(pool, async (state, _, client) => {
      const line = rowOf(state, (request.params as { id: string }).id); current(line, expected); assertOrderActive(state, line.orderCode); mailPending(state, line.id)
      if (line.assigneeId === account.id && (line.purchaseRoute ?? 'major') === route) throw new DomainError('conflict', 'This Purchase account is already responsible for the part.')
      if (minorReceived(line)) throw new DomainError('conflict', 'A received Minor part cannot be rerouted.')
      if (line.orderQty === 0) throw new DomainError('invalid', 'No quantity needs purchasing.')
      if (!line.approvedAt && !line.poSentAt) throw new DomainError('invalid', 'Approve the order quantity before assigning Purchase.')
      if (line.poSentAt && users.some((user) => user.id === line.assigneeId && user.status === 'active')) throw new DomainError('conflict', 'A sent PO may be reassigned only if its Purchase account is disabled.')
      if (line.poSentAt && route === 'minor') throw new DomainError('conflict', 'A sent PO must remain with Purchase Major.')
      const next = { ...line, revision: line.revision + 1, assigneeId: account.id, assigneeName: account.displayName, purchaseRoute: route, routedAt: new Date().toISOString() }
      const changed = { ...state, stdLines: state.stdLines!.map((item) => item.id === line.id ? next : item) }
      return { state: await event(client, changed, auth, line.id, 'Routed to Purchase', 'Purchase Person', line.assigneeName ?? null, account.displayName), result: { line: next } }
    })
  })
  app.put('/std/lines/:id/sourcing', { preHandler: requirePermission('std:purchase') }, async (request) => {
    const auth = requireAuth(request), input = sourcingAction.parse(request.body)
    return withLockedState(pool, async (state, _, client) => {
      const line = rowOf(state, (request.params as { id: string }).id); purchaseLine(line, auth); current(line, input.revision); assertOrderActive(state, line.orderCode); mailPending(state, line.id)
      const next = sourcedLine(state, line, input)
      const changed = { ...state, stdLines: state.stdLines!.map((item) => item.id === line.id ? next : item) }
      return { state: await event(client, changed, auth, line.id, 'Saved STD sourcing', 'Quotation', line.chosenVendorCode ?? null, input.chosenVendorCode ?? null), result: { line: next } }
    })
  })
  app.put('/std/orders/:code/sourcing/batch', { preHandler: requirePermission('std:purchase') }, async (request) => {
    const auth = requireAuth(request), input = sourcingBatchAction.parse(request.body), code = (request.params as { code: string }).code
    if (new Set(input.rows.map((row) => row.id)).size !== input.rows.length) throw new DomainError('invalid', 'Choose each STD part once.')
    return withLockedState(pool, async (state, _, client) => {
      assertOrderActive(state, code)
      const nextLines = new Map<string, StdOrderLine>(), offChanged = new Set<string>()
      const created: NonNullable<WorkflowState['stdExternalVendors']> = []
      for (const row of input.rows) {
        const line = rowOf(state, row.id); purchaseLine(line, auth); current(line, row.revision); mailPending(state, line.id)
        if (line.orderCode !== code) throw new DomainError('invalid', 'All selected STD parts must belong to this machine order.')
        const { offSystem, id: _id, ...sheet } = row
        const next = quotationSheetLine(state, code, line, sheet, offSystem, input.reason, created)
        if (offSystem !== undefined) offChanged.add(line.id)
        nextLines.set(line.id, next)
      }
      let changed: WorkflowState = { ...state, stdLines: state.stdLines!.map((line) => nextLines.get(line.id) ?? line), ...(created.length ? { stdExternalVendors: [...state.stdExternalVendors ?? [], ...created] } : {}) }
      for (const vendor of created) changed = await event(client, changed, auth, null, 'Added off-system RFQ vendor', 'External vendor', null, vendor.name)
      for (const row of input.rows) {
        const before = rowOf(state, row.id), after = nextLines.get(row.id)!
        changed = await event(client, changed, auth, row.id, 'Saved STD quotation sheet', 'Quotation', { sourcing: before.sourcing, vendor: before.chosenVendorCode, quotes: before.quotes }, { sourcing: after.sourcing, vendor: after.chosenVendorCode, quotes: after.quotes })
        if (offChanged.has(row.id)) changed = await event(client, changed, auth, row.id, input.reason || 'Saved off-system RFQ sheet', 'Off-system RFQ', before, after)
      }
      return { state: changed, result: { updated: input.rows.length } }
    })
  })
  app.post('/std/orders/:code/direct-orders', { preHandler: requirePermission('std:purchase') }, async (request) => {
    const auth = requireAuth(request), input = directBatchAction.parse(request.body), code = (request.params as { code: string }).code
    // Each part has its own dispatch days and price; the vendor's transit allowance covers them all.
    for (const row of input.rows) poPrice(row.price)
    if (new Set(input.rows.map((row) => row.id)).size !== input.rows.length) throw new DomainError('invalid', 'Choose each STD part once.')
    return withLockedState(pool, async (state, _, client) => {
      assertOrderActive(state, code); activeVendor(state, input.vendorCode)
      const nextLines = new Map<string, StdOrderLine>()
      for (const row of input.rows) {
        const line = rowOf(state, row.id); purchaseLine(line, auth); current(line, row.revision); mailPending(state, line.id)
        if (line.orderCode !== code) throw new DomainError('invalid', 'All selected STD parts must belong to this machine order.')
        nextLines.set(line.id, sourcedLine(state, line, { revision: row.revision, sourcing: 'Direct', rfqVendorCodes: [], chosenVendorCode: input.vendorCode, quotes: [{ vendorCode: input.vendorCode, price: row.price, expectedAt: '', dispatchDays: row.dispatchDays, ...(input.transitDays !== undefined ? { transitDays: input.transitDays } : {}) }], poQty: row.quantity ?? null }))
      }
      let changed: WorkflowState = { ...state, stdLines: state.stdLines!.map((line) => nextLines.get(line.id) ?? line) }
      for (const row of input.rows) {
        const before = rowOf(state, row.id), after = nextLines.get(row.id)!
        changed = await event(client, changed, auth, row.id, 'Saved STD direct order', 'Direct order', { sourcing: before.sourcing, vendor: before.chosenVendorCode, quotes: before.quotes }, { sourcing: after.sourcing, vendor: after.chosenVendorCode, quotes: after.quotes })
      }
      return { state: changed, result: { updated: input.rows.length, rows: [...nextLines.values()].map((line) => ({ id: line.id, revision: line.revision })) } }
    })
  })
  app.patch('/std/lines/:id/direct-price', { preHandler: requirePermission('std:purchase') }, async (request) => {
    const auth = requireAuth(request), input = directPriceAction.parse(request.body)
    if (!validPrice(input.price)) throw new DomainError('invalid', 'Enter a positive unit price with up to two decimal places.')
    return withLockedState(pool, async (state, _, client) => {
      const line = rowOf(state, (request.params as { id: string }).id); purchaseLine(line, auth); current(line, input.revision); mailPending(state, line.id)
      if (!line.poSentAt || line.sourcing !== 'Direct' || !line.chosenVendorCode) throw new DomainError('invalid', 'A sent direct PO is required before recording its price.')
      const previous = line.quotes?.find((quote) => quote.vendorCode === line.chosenVendorCode)
      if (!previous || previous.price) throw new DomainError('conflict', 'A unit price is already recorded for this part.')
      const next = { ...line, revision: line.revision + 1, quotes: line.quotes!.map((quote) => quote.vendorCode === line.chosenVendorCode ? { ...quote, price: input.price } : quote) }
      const changed = { ...state, stdLines: state.stdLines!.map((item) => item.id === line.id ? next : item) }
      return { state: await event(client, changed, auth, line.id, 'Price recorded after quantities-only PO', 'Unit price', null, input.price), result: { line: next } }
    })
  })
  app.patch('/std/lines/:id/expected', { preHandler: requirePermission('std:purchase') }, async (request) => {
    const auth = requireAuth(request), input = expectedAction.parse(request.body), revisedExpectedAt = isoAt(input.revisedExpectedAt)
    return withLockedState(pool, async (state, _, client) => {
      const line = rowOf(state, (request.params as { id: string }).id); purchaseLine(line, auth); current(line, input.revision); mailPending(state, line.id)
      if (!line.poSentAt) throw new DomainError('invalid', 'Send the PO before revising its delivery time.')
      const next = { ...line, revisedExpectedAt, revision: line.revision + 1 }
      const changed = { ...state, stdLines: state.stdLines!.map((item) => item.id === line.id ? next : item) }
      return { state: await event(client, changed, auth, line.id, input.reason, 'EXPECTED DATE', line.revisedExpectedAt ?? line.expectedAt, revisedExpectedAt), result: { line: next } }
    })
  })
  // Receiving's save: new due dates for several parts of one order, with one reason. The vendor is not emailed.
  app.post('/std/orders/:code/expected/batch', { preHandler: requirePermission('std:purchase') }, async (request) => {
    const auth = requireAuth(request), code = (request.params as { code: string }).code, input = expectedBatchAction.parse(request.body)
    distinctRows(input.rows)
    const days = new Map(input.rows.map((row) => [row.id, isoAt(row.revisedExpectedAt)]))
    return withLockedState(pool, async (state, _, client) => {
      const updates = new Map<string, StdOrderLine>()
      for (const row of input.rows) {
        const line = rowOf(state, row.id); purchaseLine(line, auth); current(line, row.revision); mailPending(state, line.id)
        if (line.orderCode !== code) throw new DomainError('invalid', 'All selected STD parts must belong to this machine order.')
        if (!line.poSentAt) throw new DomainError('invalid', 'Send the PO before revising its delivery time.')
        updates.set(line.id, { ...line, revisedExpectedAt: days.get(line.id)!, revision: line.revision + 1 })
      }
      let changed: WorkflowState = { ...state, stdLines: state.stdLines!.map((line) => updates.get(line.id) ?? line) }
      for (const row of input.rows) {
        const before = rowOf(state, row.id)
        changed = await event(client, changed, auth, row.id, input.reason, 'EXPECTED DATE', before.revisedExpectedAt ?? before.expectedAt, days.get(row.id))
      }
      return { state: changed, result: { updated: updates.size } }
    })
  })
  app.post('/std/lines/:id/receipts', { preHandler: requirePermission('std:receive') }, async (request) => {
    const auth = requireAuth(request), input = receiptAction.parse(request.body), receivedAt = isoAt(input.receivedAt)
    return withLockedState(pool, async (state, _, client) => {
      const line = rowOf(state, (request.params as { id: string }).id); purchaseLine(line, auth); current(line, input.revision); mailPending(state, line.id)
      if (!line.poSentAt || line.cancelledAt) throw new DomainError('invalid', 'A live sent PO is required before receiving.')
      const received = (line.receipts ?? []).reduce((sum, item) => sum + item.quantity, 0)
      if (received + input.quantity > line.orderQty) throw new DomainError('invalid', 'Receipt exceeds the ordered quantity.')
      const next = { ...line, revision: line.revision + 1, receipts: [...line.receipts ?? [], { id: randomUUID(), quantity: input.quantity, receivedAt, actorId: auth.userId, actor: auth.displayName }] }
      const changed = { ...state, stdLines: state.stdLines!.map((item) => item.id === line.id ? next : item) }
      return { state: await event(client, changed, auth, line.id, input.reason || 'STD delivery received', 'RECEIVED DATE / INSTOCK CHECK DATE', received, received + input.quantity), result: { line: next } }
    })
  })
  // Follow-up between the vendor's dispatch and the arrival: pieces it says it dispatched, on a day, with an optional
  // LR, docket or invoice no. Optional: Receiving works without it, and a mistaken entry can be removed with a reason.
  app.post('/std/lines/:id/shipments', { preHandler: requirePermission('std:receive') }, async (request) => {
    const auth = requireAuth(request), input = shipmentAction.parse(request.body), dispatchedAt = actualDay(input.dispatchedAt)
    return withLockedState(pool, async (state, _, client) => {
      const line = rowOf(state, (request.params as { id: string }).id); purchaseLine(line, auth); current(line, input.revision); assertOrderActive(state, line.orderCode); mailPending(state, line.id)
      if (!line.poSentAt || line.cancelledAt) throw new DomainError('invalid', 'A live purchase order is required before marking a dispatch.')
      if (dispatchedAt < leadDay(line.poSentAt)!) throw new DomainError('invalid', 'The dispatch day cannot be before the PO was placed.')
      const shipped = shippedQty(line)
      if (shipped + input.quantity > line.orderQty) throw new DomainError('invalid', `Only ${line.orderQty - shipped} more can be marked dispatched.`)
      const shipment = { id: randomUUID(), quantity: input.quantity, dispatchedAt, ...(input.reference ? { reference: cleanLine(input.reference) } : {}), actorId: auth.userId, actor: auth.displayName, at: new Date().toISOString() }
      const next = { ...line, revision: line.revision + 1, shipments: [...line.shipments ?? [], shipment] }
      const changed = { ...state, stdLines: state.stdLines!.map((item) => item.id === line.id ? next : item) }
      return { state: await event(client, changed, auth, line.id, 'Marked dispatched by vendor', 'Dispatched', shipped, { quantity: shipped + input.quantity, dispatchedAt, reference: shipment.reference }), result: { line: next } }
    })
  })
  app.delete('/std/lines/:id/shipments/:shipmentId', { preHandler: requirePermission('std:receive') }, async (request) => {
    const auth = requireAuth(request), input = shipmentRemoval.parse(request.body), { id, shipmentId } = request.params as { id: string; shipmentId: string }
    return withLockedState(pool, async (state, _, client) => {
      const line = rowOf(state, id); purchaseLine(line, auth); current(line, input.revision); assertOrderActive(state, line.orderCode); mailPending(state, line.id)
      const shipment = line.shipments?.find((item) => item.id === shipmentId)
      if (!shipment) throw new DomainError('not_found', 'Dispatch entry not found.')
      const next = { ...line, revision: line.revision + 1, shipments: line.shipments!.filter((item) => item.id !== shipmentId) }
      const changed = { ...state, stdLines: state.stdLines!.map((item) => item.id === line.id ? next : item) }
      return { state: await event(client, changed, auth, line.id, input.reason, 'Dispatched', { quantity: shipment.quantity, dispatchedAt: shipment.dispatchedAt, reference: shipment.reference }, null), result: { line: next } }
    })
  })
  app.post('/std/minor/lines/:id/receive', { preHandler: requirePermission('std:minor:receive') }, async (request) => {
    const auth = requireAuth(request), { revision: expected } = lineAction.parse(request.body)
    return withLockedState(pool, async (state, _, client) => {
      const line = rowOf(state, (request.params as { id: string }).id)
      if (!canReceiveMinorStdLine(auth, line.assigneeId, line.purchaseRoute)) throw new DomainError('forbidden', 'This Minor part is assigned to another account.')
      current(line, expected); assertOrderActive(state, line.orderCode); mailPending(state, line.id)
      if (!line.approvedAt || !line.assigneeId || !line.orderQty || line.poSentAt || line.cancelledAt) throw new DomainError('invalid', 'This part is not ready for a direct Minor receipt.')
      if (line.receipts?.length) throw new DomainError('conflict', 'This Minor part has already been received.')
      const receivedAt = new Date().toISOString()
      const next = { ...line, revision: line.revision + 1, receipts: [{ id: randomUUID(), quantity: line.orderQty, receivedAt, actorId: auth.userId, actor: auth.displayName }] }
      const changed = { ...state, stdLines: state.stdLines!.map((item) => item.id === line.id ? next : item) }
      return { state: await event(client, changed, auth, line.id, 'Minor part received directly', 'RECEIVED DATE / INSTOCK CHECK DATE', 0, line.orderQty), result: { line: next } }
    })
  })
}
