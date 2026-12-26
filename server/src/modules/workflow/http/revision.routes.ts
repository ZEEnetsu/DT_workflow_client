import { randomUUID } from 'node:crypto'
import type { FastifyPluginAsync, FastifyRequest } from 'fastify'
import type pg from 'pg'
import { z } from 'zod'
import { DomainError } from '../../../shared/domain/errors.js'
import { FILE_EXTENSIONS } from '../../../shared/domain/file-checks.js'
import { cleanLine, fileNameIssue, LIMITS, reasonIssue } from '../../../shared/domain/input-rules.js'
import { issuesText, reason, text } from '../../../shared/domain/input-schemas.js'
import { orderLabel } from '../../../shared/domain/orders.js'
import { MAX_CAD_BYTES, MAX_DRAWING_BYTES, prepareAttachment, readAttachment } from '../../../shared/http/attachment-upload.js'
import { storageExtension } from '../../../shared/storage/ports.js'
import type { AuthContext } from '../../identity/application/identity-service.js'
import { requireAuth, requirePermission } from '../../identity/http/auth-plugin.js'
import { notify, resolveNotices } from '../../notifications/application/notify.js'
import { handoffs } from '../../notifications/domain/handoffs.js'
import { dayOf } from '../../notifications/domain/time.js'
import type { MailDeps } from '../../procurement/application/send-mail.js'
import { hasUncertainDispatch } from '../application/batch-mail.js'
import { insertNotice, prepareNotice, prepareRevisionNotice, sendNoticeDispatch, supersedeUnsent, type NoticeDispatch } from '../application/cancel-mail.js'
import {
  approveRevision, cancellationsFor, checkDecisions, closeRevision, openVendorWork, pendingRequest, requestRevision, revisionRows,
  type DrawingRevision, type RevisionDecision, type RevisionFiles,
} from '../application/drawing-revision.js'
import { modelOf } from '../application/models.js'
import { settledReturnKeys } from '../application/quality.js'
import { syncRequestNotices } from '../application/cancel-request.js'
import { readState, syncDeliveredNotice, withLockedState, withWorkflowLock, type AttachmentRecord, type PartRecord, type WorkflowState } from '../application/state.js'
import { deletePrivate, putPrivate } from '../infrastructure/private-files.js'

const INSERT_EVENT = 'insert into workflow_events(id,part_id,actor_id,actor_name,role,reason,changes,created_at) values($1,$2,$3,$4,$5,$6,$7,$8)'
/** Decided requests the page lists; older ones stay in each part's history. */
const DECIDED_SHOWN = 100
const uploadKinds = { drawing: { type: 'PDF', limit: MAX_DRAWING_BYTES }, step: { type: 'STEP', limit: MAX_CAD_BYTES }, dxf: { type: 'DXF', limit: MAX_CAD_BYTES } } as const
type UploadField = keyof typeof uploadKinds
const UPLOAD_FIELDS = Object.keys(uploadKinds) as UploadField[]
const STAGES_WITH_PIECES: readonly string[] = ['Partially received', 'Received', 'Pieces received', 'Machined']

const idParams = z.object({ id: z.uuid() })
const decisionsSchema = z.array(z.object({
  orderCode: z.string().min(1).max(20), partRevision: z.number().int().nonnegative(), outcome: z.enum(['record', 'reorder'], 'Choose Record only or Reorder.'), emailVendors: z.boolean(),
  // Goes into the vendor's email, as with a cancellation.
  note: text('Note to the vendor', { max: LIMITS.note }).optional(),
}).strict()).max(200)
const decisionsBody = z.object({ decisions: decisionsSchema }).strict()
function parse<T>(schema: z.ZodType<T, unknown>, raw: unknown): T {
  const parsed = schema.safeParse(raw)
  if (!parsed.success) throw new DomainError('invalid', issuesText(parsed.error))
  return parsed.data
}

interface Upload { field: UploadField; name: string; data: Buffer; originalBytes?: number; storedBytes?: number }
/** The dialog's fields and files; every file is checked before anything is stored. */
async function readForm(request: FastifyRequest) {
  if (!request.isMultipart()) throw new DomainError('invalid', 'Send the request as multipart/form-data.')
  const uploads: Upload[] = []
  const fields: Record<string, unknown> = {}
  for await (const part of request.parts({ limits: { fileSize: Math.max(MAX_DRAWING_BYTES, MAX_CAD_BYTES), files: 3 } })) {
    if (part.type !== 'file') { fields[part.fieldname] = part.value; continue }
    const field = UPLOAD_FIELDS.find((item) => item === part.fieldname)
    if (!field) throw new DomainError('invalid', `Unexpected file field "${part.fieldname}".`)
    if (uploads.some((item) => item.field === field)) throw new DomainError('invalid', `Send only one ${uploadKinds[field].type} file.`)
    const { type, limit } = uploadKinds[field]
    const problem = fileNameIssue(part.filename ?? '', FILE_EXTENSIONS[type])
    if (problem) throw new DomainError('invalid', problem)
    const name = part.filename.normalize('NFC').trim()
    uploads.push({ field, name, ...await prepareAttachment(type, name, await readAttachment(part, limit)) })
  }
  if (!uploads.some((item) => item.field === 'drawing')) throw new DomainError('invalid', 'Choose the revised PDF drawing.')
  const { revision } = parse(z.object({ revision: z.string('A current part revision is required.').regex(/^\d{1,9}$/, 'A current part revision is required.') }), fields)
  const issue = reasonIssue(String(fields.reason ?? ''))
  if (issue) throw new DomainError('invalid', issue)
  return { uploads, revision: Number(revision), reason: cleanLine(String(fields.reason)) }
}

const fileIds = (files: RevisionFiles) => UPLOAD_FIELDS.flatMap((field) => files[field]?.id ?? [])
/** The files of a request that was not approved are in no drawing, history or email. One left behind is only wasted space. */
const deleteFiles = (ids: readonly string[]) => Promise.all(ids.map((id) => deletePrivate(`attachments/${id}`).catch(() => undefined)))

const fileView = (file: AttachmentRecord) => ({ id: file.id, name: file.name, type: file.type, attachedAt: file.attachedAt, ...(file.storedBytes !== undefined ? { storedBytes: file.storedBytes } : {}), ...(file.rev !== undefined ? { rev: file.rev } : {}) })
const filesView = (files: RevisionFiles) => ({ drawing: fileView(files.drawing), ...(files.step ? { step: fileView(files.step) } : {}), ...(files.dxf ? { dxf: fileView(files.dxf) } : {}) })

/** A request as the Director's page shows it; a pending one with each order's stage and what either choice would do. */
function requestView(state: WorkflowState, request: DrawingRevision) {
  const design = (state.designParts ?? []).find((part) => part.id === request.designId)
  const { id, designId, modelCode, partNo, partName, rev, reason, requestedAt, requestedBy, status, decidedAt, decidedBy, decisionReason } = request
  const pending = status === 'Pending'
  const blocked = !pending ? undefined : !design ? 'This part is no longer in the model. Reject the request.'
    : design.drawing?.id !== request.base.drawing.id ? 'The drawing changed after this request. Reject it and ask the Designer for a new one.' : undefined
  return {
    id, designId, modelCode, modelName: modelOf(state, modelCode)?.name ?? '', partNo, partName, rev, reason, requestedAt, requestedBy, status,
    ...(decidedAt ? { decidedAt, decidedBy } : {}), ...(decisionReason ? { decisionReason } : {}), ...(blocked ? { blocked } : {}),
    ...(design?.preview ? { preview: fileView(design.preview) } : {}),
    current: filesView(request.base),
    // The files of a refused request are deleted: only their names remain.
    files: filesView(request), filesKept: pending || status === 'Approved',
    ...(pending && design ? { orders: revisionRows(state, design).map((row) => {
      const work = openVendorWork(state, row.part)
      const ordered = work.some((item) => item.kind === 'ORDER')
      return {
        orderCode: row.orderCode, label: orderLabel(row.orderCode), orderStatus: row.order.status, partRevision: row.part.revision ?? 0, ...(row.stage ? { stage: row.stage } : {}), detail: row.detail,
        choice: row.choice, ...(row.reorderBlocked ? { reorderBlocked: row.reorderBlocked } : {}), quantity: row.part.quantity * (row.part.units ?? 1),
        openWith: work.map(({ kind, vendorName, poNumber }) => ({ kind, vendorName, ...(poNumber ? { poNumber } : {}) })),
        // The vendor holds CAD files of the old drawing and the request brings none to replace them.
        cadMissing: ordered ? (['step', 'dxf'] as const).filter((field) => row.part[field] && !request[field]).map((field) => uploadKinds[field].type) : [],
      }
    }) } : {}),
    ...(request.outcomes ? { outcomes: request.outcomes } : {}),
  }
}

/** The emails one approval sends, from the orders as they are before it. */
function plannedEmails(state: WorkflowState, request: DrawingRevision, decisions: readonly RevisionDecision[], sender: string) {
  const { rows } = checkDecisions(state, request, decisions)
  const files: RevisionFiles = { drawing: request.drawing, ...(request.step ? { step: request.step } : {}), ...(request.dxf ? { dxf: request.dxf } : {}) }
  return rows.flatMap(({ part, orderCode, decision }) => {
    // One email per purchase order: a part may have several with one vendor (partial ordering).
    if (decision?.outcome === 'reorder') return cancellationsFor(part).flatMap(({ kind, vendorCode, poRef }) => kind === 'Winner' ? [] : [{
      orderCode, cancel: kind as 'PO' | 'RFQ' | undefined, poRef, notice: prepareNotice(state, orderCode, { kind, vendorCode, poNumber: poRef, partIds: [part.id], note: decision.note }, sender) as ReturnType<typeof prepareNotice> | ReturnType<typeof prepareRevisionNotice>,
    }])
    if (decision?.emailVendors) return openVendorWork(state, part).map((work) => ({ orderCode, cancel: undefined, poRef: undefined as string | undefined, notice: prepareRevisionNotice(state, part, work, request.rev, files, decision.note, sender) }))
    return []
  })
}

/** Quality's open rework/reject notices of a part whose pieces a revision withdrew, when nothing else on the order waits. */
function settledReturns(state: WorkflowState, before: PartRecord, now: Date) {
  const keys = settledReturnKeys(state, before.machineCode, now)
  if (!keys.length) return []
  const days = (before.quality?.lots ?? []).flatMap((lot) => lot.verdict && lot.verdict.counts.rework + lot.verdict.counts.reject > 0 ? dayOf(lot.verdict.at) ?? [] : [])
  return [...new Set([...keys, ...days.map((day) => handoffs.qualityReturn({ code: before.machineCode, name: '' }, [], day).dedupeKey!)])]
}

/** Drawing revisions: the Designer's request with the new files, and the Director's Revisions page that decides it. */
export const revisionRoutes: FastifyPluginAsync<{ pool: pg.Pool; deps: MailDeps }> = async (app, { pool, deps }) => {
  const modelFor = (state: WorkflowState, code: string) => ({ code, name: modelOf(state, code)?.name ?? '', model: true })

  app.post('/parts/:id/revisions', { preHandler: requirePermission('drawings:upload') }, async (request) => {
    const auth = requireAuth(request)
    const { id } = parse(z.object({ id: z.string().min(1).max(120) }), request.params)
    const form = await readForm(request)
    const stored: string[] = []
    try {
      const at = new Date().toISOString()
      const files: Partial<Record<UploadField, AttachmentRecord>> = {}
      for (const { field, name, data, originalBytes, storedBytes } of form.uploads) {
        const fileId = (await putPrivate(data, 'attachments', storageExtension(name))).split('/')[1]
        stored.push(fileId)
        files[field] = { id: fileId, name, type: uploadKinds[field].type, attachedAt: at, ...(originalBytes !== undefined ? { originalBytes, storedBytes } : {}) }
      }
      return await withLockedState(pool, async (state, _, client) => {
        const { state: next, request: created } = requestRevision(state, id, { revision: form.revision, reason: form.reason, files: files as RevisionFiles }, { id: auth.userId, name: auth.displayName }, at)
        const event = await record(client, { partId: id, modelCode: created.modelCode, role: 'Designer', reason: form.reason, changes: [{ field: 'Revision request', before: '', after: `Rev ${created.rev} · ${form.uploads.map((file) => file.name).join(', ')}` }] }, auth, at)
        await notify(client, handoffs.revisionRequested(modelFor(state, created.modelCode), created))
        return { state: { ...next, audit: [event, ...state.audit] }, result: { pendingRevision: { id: created.id, rev: created.rev, reason: created.reason, requestedAt: created.requestedAt, requestedBy: created.requestedBy } } }
      })
    } catch (error) {
      await deleteFiles(stored)
      throw error
    }
  })

  const close = async (id: string, status: 'Rejected' | 'Withdrawn', auth: AuthContext, why: string) => {
    const closed = await withLockedState(pool, async (state, _, client) => {
      const at = new Date().toISOString()
      const { state: next, request } = closeRevision(state, id, status, { id: auth.userId, name: auth.displayName }, at, why)
      const event = await record(client, { partId: request.designId, modelCode: request.modelCode, role: status === 'Rejected' ? 'Director' : 'Designer', reason: why, changes: [{ field: 'Revision request', before: `Rev ${request.rev}`, after: status }] }, auth, at)
      await resolveNotices(client, `revision-requested:${request.id}`)
      if (status === 'Rejected') await notify(client, handoffs.revisionRejected(modelFor(state, request.modelCode), request))
      return { state: { ...next, audit: [event, ...state.audit] }, result: request }
    })
    await deleteFiles(fileIds(closed))
    return { id: closed.id, status: closed.status }
  }
  app.post('/revisions/:id/withdraw', { preHandler: requirePermission('drawings:upload') }, async (request) => close(parse(idParams, request.params).id, 'Withdrawn', requireAuth(request), ''))
  app.post('/revisions/:id/reject', { preHandler: requirePermission('revisions:decide') }, async (request) => {
    const body = parse(z.object({ reason: reason() }).strict(), request.body)
    return close(parse(idParams, request.params).id, 'Rejected', requireAuth(request), body.reason)
  })

  app.get('/revisions', { preHandler: requirePermission('revisions:decide') }, async () => {
    const { state } = await readState(pool)
    const all = state.drawingRevisions ?? []
    // Oldest first: the one that waits longest is on top.
    const pending = all.filter((item) => item.status === 'Pending').sort((a, b) => a.requestedAt.localeCompare(b.requestedAt))
    const decided = all.filter((item) => item.status !== 'Pending').sort((a, b) => String(b.decidedAt).localeCompare(String(a.decidedAt))).slice(0, DECIDED_SHOWN)
    const sent = new Set(state.emails.map((email) => String(email.id)))
    const emails: Record<string, { status: string; error?: string }> = {}
    for (const { dispatchId } of decided.flatMap((item) => item.outcomes?.flatMap((outcome) => outcome.emails ?? []) ?? [])) {
      if (sent.has(dispatchId)) { emails[dispatchId] = { status: 'sent' }; continue }
      const { rows } = await pool.query<NoticeDispatch>('select * from workflow_mail_dispatches where id=$1', [dispatchId])
      if (rows[0]) emails[dispatchId] = { status: rows[0].status, ...(rows[0].outcome?.error ? { error: rows[0].outcome.error } : {}) }
    }
    return { pending: pending.map((item) => requestView(state, item)), decided: decided.map((item) => requestView(state, item)), emails }
  })
  app.get('/revisions/count', { preHandler: requirePermission('revisions:decide') }, async () => ({ pending: ((await readState(pool)).state.drawingRevisions ?? []).filter((item) => item.status === 'Pending').length }))

  // The exact emails the vendors would get, so the Director reads them before approving.
  app.post('/revisions/:id/preview', { preHandler: requirePermission('revisions:decide') }, async (request) => {
    const { id } = parse(idParams, request.params)
    const { decisions } = parse(decisionsBody, request.body)
    const { state } = await readState(pool)
    const planned = plannedEmails(state, pendingRequest(state, id), decisions, requireAuth(request).displayName)
    return { emails: planned.map(({ orderCode, notice }) => ({ orderCode, kind: notice.kind, vendorName: notice.recipient.name, to: notice.recipient.email, ...(notice.poNumber ? { poNumber: notice.poNumber } : {}), subject: notice.content.subject, html: notice.content.html })) }
  })

  app.post('/revisions/:id/approve', { preHandler: requirePermission('revisions:decide') }, async (request) => {
    const auth = requireAuth(request)
    const { id } = parse(idParams, request.params)
    const { decisions } = parse(decisionsBody, request.body)
    const dispatchIds = await withWorkflowLock(pool, async (client) => {
      const { state: current } = await readState(client)
      const { designId } = pendingRequest(current, id)
      // An RFQ or purchase order on its way carries the old drawing: know first whether the vendor has it.
      for (const part of current.parts) if (part.designId === designId && await hasUncertainDispatch(client, part.id)) throw new DomainError('conflict', `An RFQ or purchase order email for ${part.partNo} on ${orderLabel(part.machineCode)} may already have reached the vendor. PPC must check the sending mailbox first.`)
      return withLockedState(pool, async (state, _, transaction) => {
        const now = new Date(), at = now.toISOString()
        const planned = plannedEmails(state, pendingRequest(state, id), decisions, auth.displayName).map((email) => ({ ...email, dispatchId: randomUUID(), cancellationId: email.cancel ? randomUUID() : undefined }))
        const approved = approveRevision(state, id, decisions, { id: auth.userId, name: auth.displayName }, now, (orderCode, kind, vendorCode, poRef) => {
          const email = planned.find((item) => item.orderCode === orderCode && item.cancel === kind && item.notice.recipient.vendorCode === vendorCode && (kind !== 'PO' || item.poRef === poRef))
          return email ? { id: email.cancellationId!, dispatchId: email.dispatchId } : { id: randomUUID() }
        })
        const { design, request: decided, openSlots } = approved
        const { rev } = decided
        // PPC's "drawing changed" marks count the model part's `drawing` changes.
        const events = [await record(transaction, { partId: design.id, modelCode: design.modelCode, role: 'Director', reason: decided.reason, changes: [
          { field: 'Revision request', before: `Rev ${rev} · ${decided.requestedBy}`, after: 'Approved' },
          { field: 'drawing', before: decided.base.drawing.name, after: decided.drawing.name },
          ...(['step', 'dxf'] as const).flatMap((field) => decided.base[field] || decided[field] ? [{ field, before: decided.base[field]?.name ?? '', after: decided[field]?.name ?? '' }] : []),
        ] }, auth, at)]
        for (const { order, partId, outcome, stage, changes, piecesWithdrawn } of approved.orders) {
          if (outcome === 'auto') continue
          events.push(await record(transaction, { partId, machineCode: order.code, role: 'Director', reason: decided.reason, changes: [
            { field: 'Drawing revision', before: `Rev ${rev - 1}`, after: `Rev ${rev} · ${outcome === 'reorder' ? 'Reorder' : 'Record only'}` }, ...changes,
            ...planned.filter((item) => item.orderCode === order.code).map(({ notice }) => ({ field: 'Email', before: '', after: `${notice.kind === 'REVISION' ? 'Revised drawing' : notice.kind === 'CANCEL' ? 'Cancellation' : 'Withdrawal'} to ${notice.recipient.name}` })),
          ] }, auth, at))
          if (outcome === 'reorder') {
            await supersedeUnsent(transaction, order.code, [partId])
            await syncDeliveredNotice(transaction, approved.state, order.code, now)
            for (const key of settledReturns(approved.state, state.parts.find((part) => part.id === partId)!, now)) await resolveNotices(transaction, key, now)
            // An earlier revised-drawing email that failed would tell the vendor about a drawing that is already replaced.
          } else await supersedeUnsent(transaction, order.code, [partId], ['REVISION'])
          await notify(transaction, handoffs.drawingRevised(order, { partNo: design.partNo, rev, outcome, withPieces: !!stage && STAGES_WITH_PIECES.includes(stage), piecesWithdrawn, reason: decided.reason, actor: auth.displayName }))
        }
        // A reorder closes the PO or RFQ PPC asked about: its request notice goes with it.
        await syncRequestNotices(transaction, state, approved.state)
        for (const { dispatchId, orderCode, notice, cancellationId } of planned) await insertNotice(transaction, dispatchId, orderCode, notice, cancellationId, auth, at)
        await resolveNotices(transaction, `revision-requested:${id}`)
        await notify(transaction, handoffs.revisionApproved(modelFor(state, design.modelCode), decided, openSlots))
        const withEmails: DrawingRevision = { ...decided, outcomes: decided.outcomes!.map((outcome) => {
          const emails = planned.filter((item) => item.orderCode === outcome.orderCode).map(({ dispatchId, notice }) => ({ dispatchId, kind: notice.kind, vendorName: notice.recipient.name }))
          return emails.length ? { ...outcome, emails } : outcome
        }) }
        return { state: { ...approved.state, drawingRevisions: approved.state.drawingRevisions!.map((item) => item.id === id ? withEmails : item), audit: [...events, ...state.audit] }, result: planned.map((item) => item.dispatchId) }
      }, client)
    })
    // The decision stands even if an email fails; the failure is reported and retried.
    const emails = []
    for (const dispatchId of dispatchIds) emails.push(await sendNoticeDispatch(pool, deps, dispatchId).catch(() => ({ dispatchId, status: 'failed' })))
    return { id, status: 'Approved', emails }
  })
}

/** One history entry, saved in the event log and returned for state.audit. */
async function record(client: pg.PoolClient, entry: { partId: string; modelCode?: string; machineCode?: string; role: 'Designer' | 'Director'; reason: string; changes: { field: string; before: string; after: string }[] }, auth: AuthContext, at: string): Promise<Record<string, unknown>> {
  const event = { id: randomUUID(), ...entry, actor: auth.displayName, actorId: auth.userId, at }
  await client.query(INSERT_EVENT, [event.id, entry.partId, auth.userId, auth.displayName, entry.role, entry.reason, JSON.stringify(entry.changes), at])
  return event
}
