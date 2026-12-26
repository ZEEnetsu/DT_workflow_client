import { createHash, randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import type { FastifyPluginAsync, FastifyReply } from 'fastify'
import type pg from 'pg'
import * as XLSX from 'xlsx'
import { z } from 'zod'
import { assemblyConflicts, priorityOf } from '../../../shared/domain/design-rules.js'
import { issuesText } from '../../../shared/domain/input-schemas.js'
import { DomainError } from '../../../shared/domain/errors.js'
import { FILE_EXTENSIONS, partFileNameIssue } from '../../../shared/domain/file-checks.js'
import { dayIssue, dueDayIssue, fileNameIssue, reasonIssue } from '../../../shared/domain/input-rules.js'
import { isOrderKey, modelCodeOf, ORDER_KEY } from '../../../shared/domain/orders.js'
import { MAX_CAD_BYTES, MAX_DRAWING_BYTES, prepareAttachment, readAttachment } from '../../../shared/http/attachment-upload.js'
import { storageExtension } from '../../../shared/storage/ports.js'
import { requireAny, requireAuth, requirePermission } from '../../identity/http/auth-plugin.js'
import { HEADERS, MAX_PICTURE_BYTES, MAX_WORKBOOK_BYTES, PREVIEW_HEADER, parseWorkbook, type Kind } from '../application/import-workbook.js'
import { sampleWorkbook } from '../application/sample-workbooks.js'
import { readState, saveParts, syncDeliveredNotice, validatePart, withLockedState, type AttachmentRecord, type DesignPart, type PartRecord, type WorkflowState } from '../application/state.js'
import { addArrival, arrivalLots, orderRefOf, receivingFlowOf, sentFlowsOf, voidArrival, withOrderFlow } from '../application/quality.js'
import { isPublished, onBoard } from '../application/order-status.js'
import { imageType } from '../application/workbook-pictures.js'
import { attachmentFor } from '../application/attachment-access.js'
import { getPrivate, putPrivate } from '../infrastructure/private-files.js'
import type { PdfPages } from '../infrastructure/pdf-pages.js'
import { partCorrections } from '../application/reason-policy.js'
import { addPart, assembliesOf } from '../application/add-part.js'
import { applyDesignChanges, asPart, changeReason, designChangeNotices, designDataLock, designerParts, designRevision, drawingLock, saveDesignParts, type DesignWrite } from '../application/design.js'
import { pendingRevisionOf, revisionFile, revOf } from '../application/drawing-revision.js'
import { orderRemovalOptions, removeOrderPart } from '../application/remove-order-part.js'
import { activeCadTypes, consumeCadUpload } from '../application/late-cad-upload.js'
import { DESIGN_TEXT_FIELDS, designFrom, designPartsOf, modelOf, openOrdersOf, ordersOf } from '../application/models.js'
import { ppcPartView } from '../application/quality-views.js'
import { batchesOf } from '../application/batches.js'
import { requestCancellation } from '../application/cancel-request.js'
import { notify } from '../../notifications/application/notify.js'
import { handoffs } from '../../notifications/domain/handoffs.js'
import { dayOf, istDay } from '../../notifications/domain/time.js'

const kindOf = (value: unknown): Kind => value === 'MFG' ? value : (() => { throw new DomainError('invalid', 'Designer imports MFG only. Electrical Head imports STD parts.') })()
const machineOf = (value: unknown) => isOrderKey(value) ? value : (() => { throw new DomainError('invalid', 'Unknown model or order.') })()
/** A model code, or an order key standing for its model (the older /machines/:code routes and clients). */
const modelCodeOfParam = (value: unknown) => isOrderKey(value) ? modelCodeOf(value) : (() => { throw new DomainError('invalid', 'Model code must contain four digits.') })()
/** A model the Designer works on: it has an order that is published (Active, On hold or Completed). */
const publishedModel = (state: WorkflowState, code: string) => !!modelOf(state, code) && ordersOf(state, code).some(isPublished)
const legacyAttachment = z.object({ id: z.string().max(120), name: z.string().max(255), type: z.enum(['PDF', 'STEP', 'DXF', 'IMAGE']), attachedAt: z.string().max(40), driveFileId: z.string().max(255).optional(), sha256: z.string().regex(/^[0-9a-f]{64}$/).optional(), originalBytes: z.number().int().nonnegative().optional(), storedBytes: z.number().int().nonnegative().optional(), rev: z.number().int().nonnegative().optional() })
const legacyPart = z.object({
  id: z.string().min(1).max(120), machineCode: z.string().regex(ORDER_KEY), kind: z.enum(['MFG', 'STD']),
  partNo: z.string().max(40), partName: z.string().max(250), assemblyName: z.string().max(250),
  // Priority is matched without regard to case and stored as written in the template, as in the import.
  priority: z.preprocess((value) => typeof value === 'string' ? priorityOf(value) ?? value : value, z.enum(['Urgent', 'High', 'Normal'])), quantity: z.number().int().positive().max(1_000_000),
  // PPC's priority for this order only (absent: the Designer's).
  batchPriority: z.preprocess((value) => typeof value === 'string' ? priorityOf(value) ?? value : value, z.enum(['Urgent', 'High', 'Normal'])).optional(),
  material: z.string().max(250), hardening: z.string().max(250), surfaceTreatment: z.string().max(250), drawnBy: z.string().max(250),
  drawing: legacyAttachment.optional(), step: legacyAttachment.optional(), dxf: legacyAttachment.optional(), preview: legacyAttachment.optional(), ppc: z.record(z.string(), z.unknown()), revision: z.number().int().nonnegative().optional(),
})
const attachmentRules = {
  PDF: { field: 'drawing', limit: MAX_DRAWING_BYTES },
  STEP: { field: 'step', limit: MAX_CAD_BYTES },
  DXF: { field: 'dxf', limit: MAX_CAD_BYTES },
  IMAGE: { field: 'preview', limit: MAX_PICTURE_BYTES },
} as const
const attachmentQuery = z.object({
  type: z.enum(['PDF', 'STEP', 'DXF', 'IMAGE'], 'Choose PDF, STEP, DXF or IMAGE.'),
  reason: z.string('Reason must be text.').max(2000, 'Reason can be at most 500 characters.').default(''),
  revision: z.string('A current part revision is required.').regex(/^\d{1,9}$/, 'A current part revision is required.'),
}).strict()
const importPreviewQuery = z.object({ kind: z.literal('MFG') }).strict()
const importCommitPayload = z.object({ reason: z.string('Reason must be text.').max(2000, 'Reason can be at most 500 characters.').default('') }).strict()
const sha256 = (data: Buffer) => createHash('sha256').update(data).digest('hex')
/** History shows file names for file fields rather than stored attachment records. */
const historyValue = (field: string, value: unknown) => ['drawing', 'step', 'dxf', 'preview'].includes(field) ? (value as AttachmentRecord | undefined)?.name ?? null : value
const batchSavePayload = z.object({ sheet: z.enum(['Designer', 'PPC', 'Quotation']), parts: z.array(legacyPart).min(1).max(500), reason: z.string().trim().max(1000).default('') }).strict()
const cancelRequestPayload = z.object({ reason: z.string().max(2000), revision: z.number().int().nonnegative() }).strict()
/** PPC sees inspection progress with its server-computed piece ledger; the Designer never sees quality data. */
const withLedger = ppcPartView

export const workflowRoutes: FastifyPluginAsync<{ pool: pg.Pool; pdfPages: PdfPages }> = async (app, { pool, pdfPages }) => {
  app.get('/workspace', { preHandler: requirePermission('parts:read') }, async (request) => {
    const { state: { models: storedModels, designParts: _designParts, cadUploadGrants: _cadUploadGrants, drawingRevisions: _drawingRevisions, stdCatalog: _stdCatalog, stdLines: _stdLines, stdDispatches: _stdDispatches, legacyStdParts: _legacyStdParts, legacyStdDesignParts: _legacyStdDesignParts, ...stored } } = await readState(pool)
    const full = { ...stored, models: storedModels, designParts: _designParts, cadUploadGrants: _cadUploadGrants, drawingRevisions: _drawingRevisions, stdCatalog: _stdCatalog, stdLines: _stdLines, stdDispatches: _stdDispatches }
    // Published orders as batches, newest first. Other teams tell them apart by serials and the client's company
    // (or Internal); no other client details leave the Director.
    const machines = batchesOf(full, isPublished)
    const published = new Set(machines.map((machine) => machine.code))
    // Everyone starts on the newest batch; the browser remembers each user's own pick after that.
    // Shop-floor events are read through the machine plan, never by the browser.
    // Employee records are the Director's alone: neither they nor their history leave GET /employees.
    const { machineWorkEvents: _events, employees: _employees, ...kept } = stored
    const state = { ...kept, audit: stored.audit.filter((event) => typeof event.employeeId !== 'string'), machinists: stored.machinists ?? [], machines, selectedMachineCode: machines[0]?.code ?? '', parts: stored.parts.filter((part) => published.has(part.machineCode)), operationQueues: Object.fromEntries(Object.entries(stored.operationQueues ?? {}).filter(([code]) => published.has(code))) }
    const auth = requireAuth(request)
    if (auth.permissions.includes('parts.design:write')) {
      // The Designer works on each model's one parts list; the models listed have a published order.
      const models = (storedModels ?? []).filter((model) => publishedModel(full, model.code)).map((model) => {
        const orders = ordersOf(full, model.code).filter(isPublished)
        // Design changes reach orders on hold too, so they count as open.
        const status = orders.some((order) => order.status === 'Active') ? 'Active' as const : orders.some((order) => order.status === 'On hold') ? 'On hold' as const : 'Completed' as const
        return { code: model.code, name: model.name, serialPrefix: model.serialPrefix, status, openOrders: orders.filter(onBoard).map((order) => order.code) }
      })
      const design = { models, designParts: designerParts(full, new Set(models.map((model) => model.code))) }
      if (auth.permissions.includes('parts.planning:write')) return { ...state, ...design, parts: state.parts.map(withLedger) }
      return { ...state, ...design, parts: [], vendors: [], machinists: [], operationQueues: {}, shopMachines: [], machineJobs: {}, machinePriorities: {}, emails: [], audit: state.audit.filter((event) => !event.std && (event.role === 'Designer' || ((event.role === 'Director' || event.role === 'Admin') && !!event.partId))) }
    }
    const parts = state.parts.filter((part) => part.kind === 'MFG' && part.drawing).map(withLedger)
    const ids = new Set(parts.map((part) => part.id))
    // A copy's history includes what the Designer and Director did to its model part.
    const designIds = new Set(parts.map((part) => part.designId).filter(Boolean))
    // PPC works only on drawing-ready parts but still sees how many per machine wait for a Designer PDF.
    const awaitingDrawings: Record<string, number> = {}
    for (const part of state.parts) if (part.kind === 'MFG' && !part.drawing) awaitingDrawings[part.machineCode] = (awaitingDrawings[part.machineCode] ?? 0) + 1
    const drawingHistory = new Map<string, { seen: boolean; replacements: number }>()
    for (const event of [...state.audit].reverse()) {
      if (!designIds.has(String(event.partId)) || !Array.isArray(event.changes)) continue
      const drawing = event.changes.find((change: { field?: string }) => change.field === 'drawing') as { before?: unknown; after?: unknown } | undefined
      if (!drawing) continue
      const id = String(event.partId)
      const history = drawingHistory.get(id) ?? { seen: false, replacements: 0 }
      if (drawing.after) history.replacements += drawing.before || history.seen ? 1 : 0
      if (drawing.before || drawing.after) history.seen = true
      drawingHistory.set(id, history)
    }
    const replacementCounts = new Map([...drawingHistory].map(([id, history]) => [id, history.replacements]))
    const reviewed = replacementCounts.size ? await pool.query<{ part_id: string; drawing_id: string }>('select part_id, drawing_id from workflow_drawing_reviews where user_id=$1', [auth.userId]) : { rows: [] }
    const viewed = new Map(reviewed.rows.map((row) => [row.part_id, row.drawing_id]))
    const drawingReview = Object.fromEntries(parts.map((part) => [part.id, { replaceCount: replacementCounts.get(part.designId ?? '') ?? 0, needsReview: (replacementCounts.get(part.designId ?? '') ?? 0) > 0 && viewed.get(part.id) !== part.drawing?.id }]))
    // Earlier drawings of each part, and whether the Designer asked for a new one.
    const designs = new Map((_designParts ?? []).map((design) => [design.id, design]))
    const waiting = new Map((_drawingRevisions ?? []).filter((item) => item.status === 'Pending').map((item) => [item.designId, item]))
    const revisions = Object.fromEntries(parts.flatMap((part) => {
      const past = designs.get(part.designId ?? '')?.revisions, pending = waiting.get(part.designId ?? '')
      return past?.length || pending ? [[part.id, { ...(past?.length ? { past } : {}), ...(pending ? { pending: { rev: pending.rev, requestedAt: pending.requestedAt, requestedBy: pending.requestedBy, reason: pending.reason } } : {}) }]] : []
    }))
    return { ...state, parts, awaitingDrawings, drawingReview, revisions, audit: state.audit.filter((event) => ids.has(String(event.partId)) || (designIds.has(String(event.partId)) && (event.role === 'Designer' || event.role === 'Director'))), emails: state.emails.filter((event) => {
      const partIds = Array.isArray(event.partIds) ? event.partIds.map(String) : [String(event.partId)]
      return partIds.every((id) => ids.has(id))
    }) }
  })

  app.post('/parts/:id/drawing-review', { preHandler: requirePermission('parts.planning:write') }, async (request) => {
    const auth = requireAuth(request)
    const { id } = request.params as { id: string }
    const { drawingId } = z.object({ drawingId: z.string().min(1).max(120) }).strict().parse(request.body)
    const { state } = await readState(pool)
    const part = state.parts.find((item) => item.id === id && item.kind === 'MFG')
    if (!part?.drawing || part.drawing.id !== drawingId) throw new DomainError('conflict', 'The drawing changed. Refresh the sheet and view the current PDF.')
    await pool.query('insert into workflow_drawing_reviews(user_id,part_id,drawing_id) values($1,$2,$3) on conflict(user_id,part_id) do update set drawing_id=excluded.drawing_id,viewed_at=now()', [auth.userId, id, drawingId])
    return { reviewed: true }
  })

  /** Every batch for "View all batches": published ones for planning, active ones for Quality and Assembly. */
  app.get('/batches', { preHandler: requireAny('parts:read', 'quality:read', 'assembly:read') }, async (request) => {
    const auth = requireAuth(request)
    const { state } = await readState(pool)
    const planning = auth.permissions.includes('parts:read')
    return { batches: batchesOf(state, planning ? isPublished : onBoard) }
  })
  for (const scope of ['models', 'machines']) app.get(`/${scope}/:code/assemblies`, { preHandler: requirePermission('parts:create') }, async (request) => {
    const modelCode = modelCodeOfParam((request.params as { code: string }).code)
    const { state } = await readState(pool)
    if (!publishedModel(state, modelCode)) throw new DomainError('not_found', 'Publish the project before adding parts.')
    return assembliesOf(state, modelCode)
  })

  for (const scope of ['models', 'machines']) app.post(`/${scope}/:code/parts`, { preHandler: requirePermission('parts:create') }, async (request) =>
    addPart(pool, requireAuth(request), modelCodeOfParam((request.params as { code: string }).code), request.body))

  app.get('/models/:code/parts/:id/removal-options', { preHandler: requirePermission('parts.design:write') }, async (request) => {
    const { code, id } = request.params as { code: string; id: string }
    const modelCode = modelCodeOfParam(code)
    const { state } = await readState(pool)
    const design = (state.designParts ?? []).find((item) => item.id === id && item.modelCode === modelCode && item.kind === 'MFG')
    if (!design) throw new DomainError('not_found', 'Model part not found.')
    return { orders: orderRemovalOptions(state, design) }
  })
  app.delete('/models/:code/orders/:orderCode/parts/:id', { preHandler: requirePermission('parts.design:write') }, async (request) => {
    const { code, orderCode, id } = request.params as { code: string; orderCode: string; id: string }
    const parsed = z.object({ revision: z.number().int().nonnegative(), partRevision: z.number().int().nonnegative() }).strict().safeParse(request.body)
    if (!parsed.success) throw new DomainError('invalid', 'Review the current part and order before deleting.')
    return removeOrderPart(pool, requireAuth(request), modelCodeOfParam(code), machineOf(orderCode), id, parsed.data)
  })

  app.post('/parts/batch', async (request) => {
    const auth = requireAuth(request)
    const parsed = batchSavePayload.safeParse(request.body)
    if (!parsed.success) throw new DomainError('invalid', `Invalid sheet save: ${issuesText(parsed.error)}`)
    const { sheet, reason } = parsed.data
    const parts = parsed.data.parts as PartRecord[]
    // The Designer edits the model's parts list; PPC edits one order's copies.
    if (sheet === 'Designer') {
      if (parts.some((part) => part.kind === 'STD')) throw new DomainError('forbidden', 'Electrical Head owns STD parts.')
      return saveDesignParts(pool, auth, { parts, reason })
    }
    const saved = await saveParts(pool, auth, { sheet, parts, reason })
    return { ...saved, parts: saved.parts.map((part) => part && withLedger(part)) }
  })

  const receiptPart = (state: WorkflowState, id: string) => {
    const index = state.parts.findIndex((part) => part.id === id)
    const part = state.parts[index]
    if (!part || part.kind !== 'MFG' || !part.drawing || !sentFlowsOf(part).length) throw new DomainError('not_found', 'Sent MFG purchase order not found.')
    const machine = state.machines.find((item) => item.code === part.machineCode)
    if (!machine || !['Active', 'On hold'].includes(machine.status)) throw new DomainError('conflict', 'This order no longer accepts deliveries.')
    return { part, index }
  }
  app.post('/parts/:id/arrivals', { preHandler: requirePermission('parts.planning:write') }, async (request) => {
    const auth = requireAuth(request)
    const { id } = z.object({ id: z.string().min(1).max(120) }).parse(request.params)
    // `poRef` (PO number or send time) names the purchase order when the part has several (partial ordering).
    const body = z.object({ revision: z.number().int().nonnegative(), requestId: z.uuid(), quantity: z.number().int().positive(), returnedMaterialQty: z.number().finite().nonnegative().optional(), poRef: z.string().min(1).max(60).optional() }).strict().parse(request.body)
    const saved = await withLockedState(pool, async (state, _, client) => {
      const { part, index } = receiptPart(state, id)
      const prior = part.quality?.lots.find((lot) => lot.requestId === body.requestId)
      if (prior) {
        if (prior.qty !== body.quantity) throw new DomainError('conflict', 'This arrival request was already used for a different quantity.')
        return { state, result: part }
      }
      if ((part.revision ?? 0) !== body.revision) throw new DomainError('conflict', `${part.partNo} changed after you opened it. Refresh and try again.`)
      const at = new Date().toISOString()
      const target = receivingFlowOf(part, body.poRef)
      const after = addArrival(part, body.quantity, body.requestId, { id: auth.userId, name: auth.displayName }, at, body.returnedMaterialQty, body.poRef)
      const parts = [...state.parts]; parts[index] = after
      const status = target ? receivingFlowOf(after, orderRefOf(target))?.deliveryStatus : undefined
      const changes = [{ field: 'Arrival', before: '', after: [`${body.quantity} pcs received`, sentFlowsOf(part).length > 1 ? target?.poNumber : undefined, status].filter(Boolean).join(' · ') }]
      const event = { id: randomUUID(), partId: id, actor: auth.displayName, actorId: auth.userId, role: 'PPC', at, reason: '', changes }
      await client.query('insert into workflow_events(id, part_id, actor_id, actor_name, role, reason, changes, created_at) values($1,$2,$3,$4,$5,$6,$7,$8)', [event.id, id, auth.userId, auth.displayName, event.role, '', JSON.stringify(changes), at])
      await syncDeliveredNotice(client, { ...state, parts }, part.machineCode)
      return { state: { ...state, parts, audit: [event, ...state.audit] }, result: after }
    })
    return { part: withLedger(saved) }
  })
  app.post('/parts/:id/arrivals/:lotId/void', { preHandler: requirePermission('parts.planning:write') }, async (request) => {
    const auth = requireAuth(request)
    const { id, lotId } = z.object({ id: z.string().min(1).max(120), lotId: z.uuid() }).parse(request.params)
    const body = z.object({ revision: z.number().int().nonnegative(), reason: z.string().trim().min(1).max(1000) }).strict().parse(request.body)
    const issue = reasonIssue(body.reason)
    if (issue) throw new DomainError('invalid', issue)
    const saved = await withLockedState(pool, async (state, _, client) => {
      const { part, index } = receiptPart(state, id)
      if ((part.revision ?? 0) !== body.revision) throw new DomainError('conflict', `${part.partNo} changed after you opened it. Refresh and try again.`)
      const target = sentFlowsOf(part).find((flow) => arrivalLots(part, flow).some((item) => item.id === lotId))
      const lot = target ? arrivalLots(part, target).find((item) => item.id === lotId) : undefined
      const at = new Date().toISOString()
      const after = voidArrival(part, lotId, { id: auth.userId, name: auth.displayName }, at, body.reason)
      const parts = [...state.parts]; parts[index] = after
      const status = target ? receivingFlowOf(after, orderRefOf(target))?.deliveryStatus : undefined
      const changes = [{ field: 'Arrival', before: `${lot?.qty ?? 0} pcs received`, after: ['Voided', sentFlowsOf(part).length > 1 ? target?.poNumber : undefined, status].filter(Boolean).join(' · ') }]
      const event = { id: randomUUID(), partId: id, actor: auth.displayName, actorId: auth.userId, role: 'PPC', at, reason: body.reason, changes }
      await client.query('insert into workflow_events(id, part_id, actor_id, actor_name, role, reason, changes, created_at) values($1,$2,$3,$4,$5,$6,$7,$8)', [event.id, id, auth.userId, auth.displayName, event.role, body.reason, JSON.stringify(changes), at])
      await syncDeliveredNotice(client, { ...state, parts }, part.machineCode)
      return { state: { ...state, parts, audit: [event, ...state.audit] }, result: after }
    })
    return { part: withLedger(saved) }
  })

  // A purchase order split off the live flow (partial ordering) takes its revised day here; the live one is on the sheet.
  app.post('/parts/:id/orders/revised-date', { preHandler: requirePermission('parts.planning:write') }, async (request) => {
    const auth = requireAuth(request)
    const { id } = z.object({ id: z.string().min(1).max(120) }).parse(request.params)
    const body = z.object({ revision: z.number().int().nonnegative(), poRef: z.string().min(1).max(60), revisedDate: z.string().max(10), reason: z.string().trim().max(1000).default('') }).strict().parse(request.body)
    const saved = await withLockedState(pool, async (state, _, client) => {
      const { part, index } = receiptPart(state, id)
      if ((part.revision ?? 0) !== body.revision) throw new DomainError('conflict', `${part.partNo} changed after you opened it. Refresh and try again.`)
      const flow = receivingFlowOf(part, body.poRef)
      if (!flow) throw new DomainError('not_found', 'This purchase order is not on the part any more. Refresh and try again.')
      if (flow.deliveryStatus === 'Received') throw new DomainError('forbidden', 'The parts were received, so the date is final.')
      const revisedDate = body.revisedDate.trim() || undefined
      if (revisedDate) {
        const issue = dayIssue(revisedDate, 'Revised date') ?? dueDayIssue(revisedDate, 'Revised date')
        if (issue) throw new DomainError('invalid', issue)
        if (flow.orderDate && revisedDate < flow.orderDate) throw new DomainError('invalid', `Revised date cannot be before the order date (${flow.orderDate}).`)
      }
      if (revisedDate === (flow.revisedDate || undefined)) return { state, result: part }
      const { revisedDate: _old, ...rest } = flow
      const after = { ...withOrderFlow(part, flow, { ...rest, ...(revisedDate ? { revisedDate } : {}) }), revision: (part.revision ?? 0) + 1 }
      const parts = [...state.parts]; parts[index] = after
      const changes = [{ field: `Revised date · ${flow.poNumber ?? 'Order'}`, before: flow.revisedDate ?? '', after: revisedDate ?? '' }]
      const event = { id: randomUUID(), partId: id, actor: auth.displayName, actorId: auth.userId, role: 'PPC', at: new Date().toISOString(), reason: body.reason, changes }
      await client.query('insert into workflow_events(id, part_id, actor_id, actor_name, role, reason, changes, created_at) values($1,$2,$3,$4,$5,$6,$7,$8)', [event.id, id, auth.userId, auth.displayName, event.role, body.reason, JSON.stringify(changes), event.at])
      return { state: { ...state, parts, audit: [event, ...state.audit] }, result: after }
    })
    return { part: withLedger(saved) }
  })

  // PPC can't change a chosen vendor; it asks the Director to cancel it.
  app.post('/parts/:id/cancel-request', { preHandler: requirePermission('parts.planning:write') }, async (request) => {
    const parsed = cancelRequestPayload.safeParse(request.body)
    if (!parsed.success) throw new DomainError('invalid', issuesText(parsed.error))
    return requestCancellation(pool, requireAuth(request), (request.params as { id: string }).id, parsed.data)
  })

  app.post('/parts/:id/attachments', { preHandler: requirePermission('drawings:upload') }, async (request) => {
    const auth = requireAuth(request)
    const { id } = request.params as { id: string }
    const query = attachmentQuery.safeParse(request.query ?? {})
    if (!query.success) throw new DomainError('invalid', query.error.issues[0]?.message ?? 'Invalid upload.')
    const { type } = query.data
    const rule = attachmentRules[type]
    const reason = changeReason(query.data.reason)
    const revision = Number(query.data.revision)
    const upload = await request.file({ limits: { fileSize: rule.limit, files: 1 } })
    if (!upload) throw new DomainError('invalid', 'Choose a file.')
    // The name is stored and shown to vendors; it and the content are checked before anything is stored.
    const nameProblem = fileNameIssue(upload.filename ?? '', FILE_EXTENSIONS[type])
    if (nameProblem) throw new DomainError('invalid', nameProblem)
    const filename = upload.filename.normalize('NFC').trim()
    const buffer = await readAttachment(upload, rule.limit)
    const prepared = await prepareAttachment(type, filename, buffer)
    return withLockedState(pool, async (state, _, client) => {
      // Files belong to the model's part and reach every open order of the model.
      const before = (state.designParts ?? []).find((part) => part.id === id)
      if (!before) throw new DomainError('not_found', 'Part not found.')
      if (!publishedModel(state, before.modelCode)) throw new DomainError('not_found', 'Publish the project before attaching files.')
      if (type !== 'IMAGE' && before.kind !== 'MFG') throw new DomainError('invalid', 'Only MFG parts accept drawings.')
      const partNameProblem = partFileNameIssue(type, before.partNo, filename)
      if (partNameProblem) throw new DomainError('invalid', partNameProblem)
      if (before.revision !== revision) throw new DomainError('conflict', `${before.partNo} changed after you opened it. Refresh the list.`)
      if (type !== 'IMAGE' && pendingRevisionOf(state, before.id)) throw new DomainError('conflict', `A revision of ${before.partNo} is waiting for the Director. Withdraw it before changing files.`)
      const lock = type !== 'IMAGE' ? drawingLock(state, before) : undefined
      const lateCadAllowed = (type === 'STEP' || type === 'DXF') && activeCadTypes(state, before).includes(type)
      if (lock && !lateCadAllowed) {
        const expired = (type === 'STEP' || type === 'DXF') && !before[rule.field] && !state.cadUploadGrants?.[before.id]?.open && state.cadUploadGrants?.[before.id]?.types.includes(type) && Date.parse(state.cadUploadGrants[before.id].expiresAt) <= Date.now()
        throw new DomainError('conflict', expired
          ? `The temporary ${type} upload for ${before.partNo} expired. Run the part-specific server script again, then refresh the Designer page.`
          : `${before.partNo} is locked: ${lock}. Request a revision instead.`)
      }
      if (before[rule.field] && !reason) throw new DomainError('invalid', 'Enter a reason before replacing this file.')
      const key = await putPrivate(prepared.data, 'attachments', storageExtension(filename))
      const at = new Date().toISOString()
      const attachment: AttachmentRecord = { id: key.split('/')[1], name: filename, type, attachedAt: at, ...(type === 'IMAGE' ? { sha256: sha256(buffer) } : {}), ...(prepared.originalBytes !== undefined ? { originalBytes: prepared.originalBytes, storedBytes: prepared.storedBytes } : {}), ...(type === 'PDF' && revOf(before) ? { rev: revOf(before) } : {}) }
      const field = rule.field
      const after = { ...before, [field]: attachment, revision: before.revision + 1 }
      const applied = applyDesignChanges(state, [{ before, after }], at)
      const changes = [{ field, before: before[field]?.name ?? '', after: filename }]
      const event = { id: randomUUID(), partId: id, modelCode: before.modelCode, actor: auth.displayName, role: 'Designer', at, reason, changes }
      await client.query('insert into workflow_events(id, part_id, actor_id, actor_name, role, reason, changes, created_at) values($1,$2,$3,$4,$5,$6,$7,$8)', [event.id, id, auth.userId, auth.displayName, event.role, reason, JSON.stringify(changes), event.at])
      const next = { ...((type === 'STEP' || type === 'DXF') ? consumeCadUpload(applied.state, before.id, type) : applied.state), audit: [event, ...state.audit] }
      if (type === 'PDF') {
        const today = istDay(new Date())
        for (const order of openOrdersOf(next, before.modelCode).filter((item) => item.status === 'Active')) {
          const ready = next.parts.filter((part) => part.machineCode === order.code && part.kind === 'MFG' && dayOf(part.drawing?.attachedAt) === today).length
          await notify(client, handoffs.drawingsReady(order, ready, today), { refresh: true })
        }
      }
      await notify(client, designChangeNotices(applied.copies, auth.displayName, new Date(at)), { refresh: true })
      return { state: next, result: { attachment, revision: after.revision } }
    })
  })

  // Removes a drawing or CAD file so the Designer can upload again. The stored file stays: history and sent emails name it.
  app.delete('/parts/:id/attachments', { preHandler: requirePermission('drawings:upload') }, async (request) => {
    const auth = requireAuth(request)
    const { id } = request.params as { id: string }
    const query = attachmentQuery.safeParse(request.query ?? {})
    if (!query.success) throw new DomainError('invalid', query.error.issues[0]?.message ?? 'Invalid request.')
    const { type } = query.data
    if (type === 'IMAGE') throw new DomainError('invalid', 'Replace the preview picture instead.')
    const field = attachmentRules[type].field
    const reason = changeReason(query.data.reason)
    const revision = Number(query.data.revision)
    return withLockedState(pool, async (state, _, client) => {
      const before = (state.designParts ?? []).find((part) => part.id === id)
      if (!before) throw new DomainError('not_found', 'Part not found.')
      if (!publishedModel(state, before.modelCode)) throw new DomainError('not_found', 'Publish the project before changing files.')
      if (before.kind !== 'MFG') throw new DomainError('invalid', 'Only MFG parts have drawings.')
      if (before.revision !== revision) throw new DomainError('conflict', `${before.partNo} changed after you opened it. Refresh the list.`)
      const removed = before[field]
      if (!removed) throw new DomainError('invalid', `${before.partNo} has no ${type} to delete.`)
      if (!reason) throw new DomainError('invalid', 'Enter a reason before deleting this file.')
      if (pendingRevisionOf(state, before.id)) throw new DomainError('conflict', `A revision of ${before.partNo} is waiting for the Director. Withdraw it before changing files.`)
      const lock = drawingLock(state, before)
      if (lock) throw new DomainError('conflict', `${before.partNo} is locked: ${lock}. Request a revision instead.`)
      const at = new Date().toISOString()
      const { [field]: _removed, ...rest } = before
      const after: DesignPart = { ...rest, revision: before.revision + 1 }
      const applied = applyDesignChanges(state, [{ before, after }], at)
      const changes = [{ field, before: removed.name, after: '' }]
      const event = { id: randomUUID(), partId: id, modelCode: before.modelCode, actor: auth.displayName, role: 'Designer', at, reason, changes }
      await client.query('insert into workflow_events(id, part_id, actor_id, actor_name, role, reason, changes, created_at) values($1,$2,$3,$4,$5,$6,$7,$8)', [event.id, id, auth.userId, auth.displayName, event.role, reason, JSON.stringify(changes), event.at])
      await notify(client, designChangeNotices(applied.copies, auth.displayName, new Date(at)), { refresh: true })
      return { state: { ...applied.state, audit: [event, ...state.audit] }, result: { revision: after.revision } }
    })
  })

  app.get('/attachments/:id', { preHandler: requirePermission('drawings:read') }, async (request, reply) => {
    const { id } = request.params as { id: string }
    const { state } = await readState(pool)
    const auth = requireAuth(request)
    const revised = revisionFile(state, auth.permissions, id)
    const { part, file } = revised ? { part: undefined, file: revised } : attachmentFor(state, auth.permissions, id)
    if ((file === part?.drawing || file.type === 'PDF') && !auth.permissions.includes('drawings:download')) throw new DomainError('forbidden', 'Original PDF downloads are restricted to Designer. Use the drawing viewer.')
    const buffer = await getPrivate(`attachments/${id}`)
    reply.header('Cache-Control', 'private, no-store')
    const filename = `filename="${file.name.replace(/["\r\n]/g, '')}"`
    if (file.type === 'IMAGE') {
      // Previews render in sheet rows; an attachment id never changes content, so browsers may cache it.
      reply.header('Content-Type', imageType(buffer)?.mime ?? 'application/octet-stream')
      reply.header('Content-Disposition', `inline; ${filename}`)
      reply.header('Cache-Control', 'private, max-age=31536000, immutable')
    } else {
      reply.header('Content-Type', file.type === 'PDF' ? 'application/pdf' : 'application/octet-stream')
      reply.header('Content-Disposition', `attachment; ${filename}`)
    }
    reply.header('X-Content-Type-Options', 'nosniff')
    return reply.send(buffer)
  })

  const drawingForView = async (id: string, request: Parameters<typeof requireAuth>[0]) => {
    const auth = requireAuth(request)
    const { state } = await readState(pool)
    const designer = auth.permissions.includes('parts.design:write')
    const holders = [...state.parts, ...(designer ? (state.designParts ?? []).map(asPart) : [])].filter((item) => item.drawing?.id === id && item.drawing.type === 'PDF')
    if (!holders.length) {
      const earlier = revisionFile(state, auth.permissions, id)
      if (earlier?.type === 'PDF') return earlier
      throw new DomainError('not_found', 'Drawing not found.')
    }
    // Outside the Designer, a drawing is visible through an MFG part of a published order.
    const part = designer ? holders[0] : holders.find((item) => item.kind === 'MFG' && state.machines.some((machine) => machine.code === item.machineCode && isPublished(machine)))
    if (!part) throw new DomainError('forbidden', 'Drawing is not available.')
    return part.drawing!
  }
  const privateViewHeaders = (reply: FastifyReply) => {
    reply.header('Cache-Control', 'private, no-store')
    reply.header('X-Content-Type-Options', 'nosniff')
    reply.header('Cross-Origin-Resource-Policy', 'same-origin')
    reply.header('Referrer-Policy', 'no-referrer')
  }
  app.get('/attachments/:id/pages', { preHandler: requirePermission('drawings:read') }, async (request, reply) => {
    const { id } = request.params as { id: string }
    await drawingForView(id, request)
    privateViewHeaders(reply)
    return pdfPages.manifest(id, () => getPrivate(`attachments/${id}`))
  })
  app.get('/attachments/:id/pages/:page', { preHandler: requirePermission('drawings:read') }, async (request, reply) => {
    const { id, page } = request.params as { id: string; page: string }
    await drawingForView(id, request)
    if (!/^[1-9]\d?$/.test(page)) throw new DomainError('invalid', 'Invalid drawing page.')
    const buffer = await pdfPages.page(id, Number(page), () => getPrivate(`attachments/${id}`))
    privateViewHeaders(reply)
    reply.type('image/png')
    return reply.send(buffer)
  })

  app.get('/preview-files/:id/:name', { preHandler: requirePermission('drawings:read') }, async (request, reply) => {
    const { id, name } = request.params as { id: string; name: string }
    if (!/^preview-[0-9a-f-]{36}$/.test(id)) throw new DomainError('not_found', 'Preview file not found.')
    const { state } = await readState(pool)
    const part = state.parts.find((item) => [item.drawing, item.step, item.dxf].some((file) => file?.driveFileId === id))
    const file = [part?.drawing, part?.step, part?.dxf].find((item) => item?.driveFileId === id)
    if (!part || !file || (file.name.replace(/[^\w.\- ]+/g, '_') !== name)) throw new DomainError('not_found', 'Preview file not found.')
    const auth = requireAuth(request)
    if (!auth.permissions.includes('parts.design:write') && (part.kind !== 'MFG' || !part.drawing)) throw new DomainError('forbidden', 'Preview file is not available.')
    if ((file === part.drawing || file.type === 'PDF') && !auth.permissions.includes('drawings:download')) throw new DomainError('forbidden', 'Original PDF downloads are restricted to Designer. Use the drawing viewer.')
    reply.header('Cache-Control', 'private, no-store')
    const buffer = await readFile(path.resolve(process.cwd(), 'outbox', 'files', id, name))
    reply.header('Content-Type', file.type === 'PDF' ? 'application/pdf' : 'application/octet-stream')
    reply.header('Content-Disposition', `attachment; filename="${name.replace(/["\r\n]/g, '')}"`)
    reply.header('X-Content-Type-Options', 'nosniff')
    return reply.send(buffer)
  })

  app.get('/imports/templates/:kind', { preHandler: requirePermission('parts:import') }, async (request, reply) => {
    const kind = kindOf((request.params as { kind: string }).kind)
    const [partNo, ...rest] = HEADERS[kind]
    const headers = [partNo, PREVIEW_HEADER, ...rest]
    const sheet = XLSX.utils.aoa_to_sheet([headers])
    sheet['!cols'] = headers.map((header) => ({ wch: header === 'Part no.' ? 22 : header === PREVIEW_HEADER ? 14 : Math.max(16, header.length + 3) }))
    const workbook = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(workbook, sheet, kind)
    const buffer = XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx' }) as Buffer
    reply.header('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
    reply.header('Content-Disposition', `attachment; filename="Denso-${kind}-template.xlsx"`)
    return reply.send(buffer)
  })

  app.get('/imports/samples/:machineCode/:kind', { preHandler: requirePermission('parts:import') }, async (request, reply) => {
    const params = request.params as { machineCode: string; kind: string }
    const machineCode = machineOf(params.machineCode)
    const kind = kindOf(params.kind)
    const buffer = sampleWorkbook(machineCode, kind)
    if (!buffer) throw new DomainError('not_found', 'Sample workbook not found.')
    reply.header('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
    reply.header('Content-Disposition', `attachment; filename="Denso-${machineCode}-${kind}-sample.xlsx"`)
    reply.header('X-Content-Type-Options', 'nosniff')
    return reply.send(buffer)
  })

  // A workbook is the parts list of a MODEL; committing it reaches every open order of the model.
  for (const scope of ['models', 'machines']) app.post(`/${scope}/:code/imports/preview`, { preHandler: requirePermission('parts:import') }, async (request) => {
    const auth = requireAuth(request)
    const modelCode = modelCodeOfParam((request.params as { code: string }).code)
    const query = importPreviewQuery.safeParse(request.query ?? {})
    if (!query.success) throw new DomainError('invalid', query.error.issues[0]?.message ?? 'Choose MFG or STD.')
    const { kind } = query.data
    // The preview is based on the model's parts list as read here; the commit refuses it once that list changes.
    const { state, version } = await readState(pool)
    if (!publishedModel(state, modelCode)) throw new DomainError('not_found', 'Publish the project before importing its parts.')
    const upload = await request.file({ limits: { fileSize: MAX_WORKBOOK_BYTES, files: 1 } })
    if (!upload) throw new DomainError('invalid', 'Choose a workbook.')
    const buffer = await readAttachment(upload, MAX_WORKBOOK_BYTES)
    const parsed = await parseWorkbook(buffer, upload.filename, kind, modelCode)
    const filename = upload.filename.normalize('NFC').trim()
    const existing = designPartsOf(state, modelCode)
    const issues = [...parsed.issues]
    for (const { row, part } of parsed.rows) {
      const code = part.partNo.split('-')[1]
      if ((state.stdCatalog ?? []).some((item) => item.modelCode === modelCode && item.partNo === part.partNo)) issues.push({ row, column: 'Part no.', message: 'This number belongs to the STD catalogue.' })
      if ((state.stdCatalog ?? []).some((item) => item.modelCode === modelCode && item.partNo.split('-')[1] === code) && !existing.some((item) => item.partNo.split('-')[1] === code)) issues.push({ row, column: 'Part no.', message: 'This assembly code is reserved for STD parts.' })
    }
    // Rows replace the saved parts they number; every other saved part stays and keeps its assembly.
    const listed = new Set(parsed.rows.map(({ part }) => part.partNo))
    const conflicts = assemblyConflicts(parsed.rows.map(({ part }) => part), existing.filter((part) => !listed.has(part.partNo)))
    for (const { row, part } of parsed.rows) {
      const conflict = conflicts.get(part)
      // A row whose part number is already refused gets no second, confusing assembly message.
      if (conflict && !parsed.issues.some((issue) => issue.row === row && issue.column === parsed.partNoColumn)) issues.push({ row, column: conflict.key === 'assemblyName' ? 'Assembly name' : parsed.partNoColumn, message: conflict.message })
    }
    const matches = parsed.rows.map(({ part }) => existing.find((item) => item.partNo === part.partNo))
    const preview = parsed.rows.map(({ row, part, picture }, index) => {
      const match = matches[index]
      if (match && match.kind !== kind) issues.push({ row, column: parsed.partNoColumn, message: 'This number belongs to the other list.' })
      const fields = ['partName', 'assemblyName', 'priority', 'quantity', 'material', 'hardening', 'surfaceTreatment', 'drawnBy'] as const
      const changes: { field: string; before: unknown; after: unknown }[] = match ? fields.filter((field) => part[field] !== match[field]).map((field) => ({ field, before: match[field], after: part[field] })) : []
      if (match && picture && picture.sha256 !== match.preview?.sha256) changes.push({ field: 'preview', before: match.preview?.name ?? '', after: `${part.partNo}.${picture.ext}` })
      return { row, partNo: part.partNo, action: match ? 'update' : 'add', picture: !!picture, changes }
    })
    if (issues.length) return { id: null, issues, preview, summary: { add: 0, update: 0, unchanged: 0, previews: 0 } }
    // Pictures are stored now so the commit only links them; an unchanged picture keeps its stored copy.
    for (const [index, item] of parsed.rows.entries()) {
      if (!item.picture) continue
      const current = matches[index]?.preview
      if (current?.sha256 === item.picture.sha256) { item.part.preview = current; continue }
      const key = await putPrivate(item.picture.data, 'attachments', item.picture.ext)
      item.part.preview = { id: key.split('/')[1], name: `${item.part.partNo}.${item.picture.ext}`, type: 'IMAGE', attachedAt: new Date().toISOString(), sha256: item.picture.sha256 }
    }
    const sourceKey = await putPrivate(buffer, 'imports', storageExtension(filename))
    const id = randomUUID()
    const now = new Date()
    // node-postgres encodes JavaScript arrays as SQL arrays; JSONB needs JSON text here. The reviewed rows keep the
    // fingerprint of the parts list they were compared with (designRevision).
    await pool.query('insert into workflow_imports(id,machine_code,kind,actor_id,filename,sha256,source_key,rows,preview,state_version,status,created_at,expires_at) values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)', [id, modelCode, kind, auth.userId, filename, parsed.sha256, sourceKey, JSON.stringify(parsed.rows.map(({ row, part }) => ({ row, part }))), JSON.stringify({ rows: preview, designRevision: designRevision(state, modelCode) }), version, 'preview', now, new Date(now.getTime() + 30 * 60_000)])
    const requiresReason = parsed.rows.some(({ part }, index) => {
      const match = matches[index]
      return match && partCorrections(asPart(match), { ...asPart(match), ...part, ppc: { route: 'Unassigned' }, drawing: match.drawing, step: match.step, dxf: match.dxf, preview: part.preview ?? match.preview }).length > 0
    })
    return { id, issues: [], preview, requiresReason, summary: { add: preview.filter((item) => item.action === 'add').length, update: preview.filter((item) => item.changes.length).length, unchanged: preview.filter((item) => item.action === 'update' && !item.changes.length).length, previews: preview.filter((item) => item.picture).length } }
  })

  app.post('/imports/:id/commit', { preHandler: requirePermission('parts:import') }, async (request) => {
    const auth = requireAuth(request)
    const { id } = request.params as { id: string }
    const body = importCommitPayload.safeParse(request.body ?? {})
    if (!body.success) throw new DomainError('invalid', body.error.issues[0]?.message ?? 'Invalid import commit.')
    const reason = changeReason(body.data.reason)
    return withLockedState(pool, async (state, _, client) => {
      const query = await client.query<{ machine_code: string; kind: Kind; actor_id: string; filename: string; rows: { row: number; part: PartRecord }[]; preview: { designRevision?: string } | unknown[]; status: string; expires_at: Date }>('select * from workflow_imports where id=$1 for update', [id])
      const batch = query.rows[0]
      if (!batch) throw new DomainError('not_found', 'Import preview not found.')
      if (batch.kind !== 'MFG') throw new DomainError('not_found', 'MFG import preview not found.')
      if (batch.actor_id !== auth.userId) throw new DomainError('forbidden', 'Only the previewing Designer may commit this import.')
      if (batch.status !== 'preview' || batch.expires_at < new Date()) throw new DomainError('conflict', 'Import preview expired or was already committed.')
      const modelCode = batch.machine_code
      if (!publishedModel(state, modelCode)) throw new DomainError('not_found', 'Publish the project before importing its parts.')
      // Stale only when this model's parts list or imported files changed, not on other writes to the workspace.
      const reviewed = Array.isArray(batch.preview) ? undefined : batch.preview.designRevision
      if (reviewed !== designRevision(state, modelCode)) throw new DomainError('conflict', 'Parts of this model changed after the preview. Upload the workbook again.')
      const designs = designPartsOf(state, modelCode)
      const writes: DesignWrite[] = []; const events: Record<string, unknown>[] = []
      const at = new Date().toISOString()
      for (const { part } of batch.rows) {
        const index = designs.findIndex((old) => old.partNo === part.partNo)
        const before = index >= 0 ? designs[index] : undefined
        if (before && before.kind !== batch.kind) throw new DomainError('conflict', `${part.partNo} belongs to the other list.`)
        // A row without a picture keeps the part's current preview.
        const after: DesignPart = before
          ? { ...before, ...Object.fromEntries(DESIGN_TEXT_FIELDS.filter((key) => key !== 'partNo').map((key) => [key, part[key]])), ...(part.preview ? { preview: part.preview } : {}), revision: before.revision + 1 }
          : { ...designFrom({ ...part, revision: 1 }, modelCode, randomUUID()), revision: 1 }
        validatePart(asPart(after), designs.map(asPart), before?.id)
        const changes = before ? Object.keys(after).filter((key) => !['revision', 'id'].includes(key) && JSON.stringify(before[key as keyof DesignPart]) !== JSON.stringify(after[key as keyof DesignPart])).map((field) => ({ field, before: historyValue(field, before[field as keyof DesignPart]), after: historyValue(field, after[field as keyof DesignPart]) })) : [{ field: 'Imported row', before: null, after: after.partNo }]
        if (!changes.length) continue
        if (before && changes.some((change) => DESIGN_TEXT_FIELDS.includes(change.field as typeof DESIGN_TEXT_FIELDS[number]))) {
          const lock = designDataLock(state, before)
          if (lock) throw new DomainError('conflict', `${before.partNo}: ${lock}`)
        }
        if (before && partCorrections(asPart(before), asPart(after)).length && !reason) throw new DomainError('invalid', `Enter a reason before overwriting saved values on ${after.partNo}.`)
        if (before) designs[index] = after; else designs.push(after)
        writes.push({ before, after })
        const event = { id: randomUUID(), partId: after.id, modelCode, actor: auth.displayName, role: 'Designer', at, reason, changes, batchId: id }
        events.push(event)
        await client.query('insert into workflow_events(id,part_id,actor_id,actor_name,role,reason,changes,created_at) values($1,$2,$3,$4,$5,$6,$7,$8)', [event.id, after.id, auth.userId, auth.displayName, event.role, reason, JSON.stringify(changes), event.at])
      }
      // A lower quantity can complete a part again, which settles the issues Quality already inspected.
      const applied = applyDesignChanges(state, writes, at)
      await client.query('update workflow_imports set status=$2 where id=$1', [id, 'committed'])
      const next = { ...applied.state, audit: [...events, ...state.audit] }
      if (events.length) {
        const added = events.filter((event) => (event.changes as { field: string }[])[0]?.field === 'Imported row').length
        for (const order of openOrdersOf(next, modelCode).filter((item) => item.status === 'Active')) await notify(client, handoffs.partsImported(order, batch.kind, auth.displayName, added, events.length - added))
        await notify(client, designChangeNotices(applied.copies, auth.displayName, new Date(at)), { refresh: true })
      }
      const models = (next.models ?? []).map((model) => model.code === modelCode ? { ...model, codeLocked: true } : model)
      const machines = next.machines.map((machine) => machine.modelCode === modelCode ? { ...machine, codeLocked: true } : machine)
      const importedFiles = { ...state.importedFiles, [modelCode]: { ...state.importedFiles[modelCode], [batch.kind]: batch.filename } }
      return { state: { ...next, models, machines, importedFiles }, result: { addedOrUpdated: events.length, batchId: id } }
    })
  })
}
