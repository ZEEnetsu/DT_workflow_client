import { randomUUID } from 'node:crypto'
import type { FastifyPluginAsync } from 'fastify'
import type pg from 'pg'
import { z } from 'zod'
import { DomainError } from '../../../shared/domain/errors.js'
import { day, optional, reason } from '../../../shared/domain/input-schemas.js'
import { readAttachment } from '../../../shared/http/attachment-upload.js'
import { requireAny, requireAuth, requirePermission } from '../../identity/http/auth-plugin.js'
import type { AuthContext } from '../../identity/application/identity-service.js'
import { notify, resolveNotices } from '../../notifications/application/notify.js'
import { hasUncertainDispatch } from '../application/batch-mail.js'
import { MAX_PICTURE_BYTES } from '../application/import-workbook.js'
import { withoutPdfDownloads } from '../application/pdf-access.js'
import {
  assemblyCodeOf, backfillDelivery, checkVerdict, confirmReturn, DEFECTS, FINDING_KINDS, MAX_PHOTOS, needsDeliveryBackfill, recordVerdict, RETURN_STATUSES, setReworkDates, setReworkStatus,
  settledReturnKeys, startedSerials, startReorder, verdictNotices, type ChangeRow, type FindingKind, type NewPhotos,
} from '../application/quality.js'
import { onQualityBoard, ppcPartView, qualityBoard, qualityBoardPart } from '../application/quality-views.js'
import { readState, syncDeliveredNotice, withLockedState, type PartRecord, type WorkflowState } from '../application/state.js'
import { assertWorkable } from '../application/order-status.js'
import { imageType } from '../application/workbook-pictures.js'
import { deletePrivate, getPrivate, putPrivate } from '../infrastructure/private-files.js'

/** Machines of the part's order building its assembly. */
const startedOn = (state: WorkflowState, part: PartRecord) => startedSerials(state, part.machineCode, assemblyCodeOf(part.partNo))

/** Same cap as workbook pictures; the browser resizes photos well below it. */
export const MAX_PHOTO_BYTES = MAX_PICTURE_BYTES
export const INSERT_EVENT = 'insert into workflow_events(id, part_id, actor_id, actor_name, role, reason, changes, created_at) values($1,$2,$3,$4,$5,$6,$7,$8)'

const findingPayload = z.object({
  defects: z.array(z.enum(DEFECTS)).max(DEFECTS.length),
  remark: z.string().max(1000),
  keepPhotoIds: z.array(z.string().max(120)).max(MAX_PHOTOS).optional(),
}).strict()
const count = z.number().int().min(0).max(1_000_000)
/** A reason that may be left out: blank counts as not given; a given one must be words (reasonIssue), stored cleaned. */
const givenReason = z.preprocess((value) => typeof value === 'string' && !value.trim() ? '' : value, optional(reason())).optional()
const verdictPayload = z.object({
  qualityRevision: z.number().int().nonnegative(),
  counts: z.object({ ok: count, rework: count, reject: count }).strict(),
  findings: z.object({ rework: findingPayload.optional(), reject: findingPayload.optional() }).strict(),
  // Asked when a saved inspection changes; checked and cleaned whenever given.
  reason: givenReason,
}).strict()

const revision = z.number().int().nonnegative()
// The expected return day is required when the lot has rework pieces; confirmReturn checks it, and that it is not in the past.
const confirmPayload = z.object({ qualityRevision: revision, expectedDate: day('Expected return date').optional() }).strict()
// Moving rework back needs a reason; setReworkStatus asks for it.
const reworkStatusPayload = z.object({ qualityRevision: revision, status: z.enum(RETURN_STATUSES), reason: givenReason }).strict()
// An empty revised day clears it. A day set or changed may not be in the past (setReworkDates).
const reworkDatesPayload = z.object({ qualityRevision: revision, expectedDate: day('Expected return date').optional(), revisedDate: optional(day('Revised date')).optional(), reason: givenReason }).strict()
const reorderPayload = z.object({ qualityRevision: revision, revision }).strict()

/** The input standard's own words for a field (they name it), also from inside an optional field's alternatives. */
function standardMessage(issue: z.core.$ZodIssue | undefined): string | undefined {
  if (issue?.code === 'custom') return issue.message
  if (issue?.code === 'invalid_union') return issue.errors.flat().map(standardMessage).find(Boolean)
  return undefined
}

export function parseBody<T>(schema: z.ZodType<T>, body: unknown, label: string): T {
  const parsed = schema.safeParse(body)
  if (parsed.success) return parsed.data
  const issue = parsed.error.issues[0]
  throw new DomainError('invalid', standardMessage(issue) ?? `Invalid ${label}: ${issue?.path.join('.') || 'payload'}: ${issue?.message ?? 'unknown issue'}`)
}

/** Browser uploads are often named "blob"; the stored name keeps a readable stem and the sniffed type. */
const photoName = (filename: string | undefined, ext: string, index: number) => {
  const stem = (filename ?? '').replace(/\.[^.]*$/, '').replace(/[^\w\- ]+/g, '_').trim().slice(0, 80)
  return `${stem && stem !== 'blob' ? stem : `photo-${index}`}.${ext}`
}

/** The part a verdict is for: an MFG part with a drawing on an active machine. */
function inspectable(state: WorkflowState, partId: string) {
  const index = state.parts.findIndex((part) => part.id === partId)
  const part = state.parts[index]
  if (!part || part.kind !== 'MFG' || !part.drawing) throw new DomainError('not_found', 'Part not found.')
  const order = state.machines.find((machine) => machine.code === part.machineCode)
  if (!order) throw new DomainError('not_found', 'Part not found.')
  assertWorkable(order, 'inspected')
  return { index, part }
}

/** A part PPC follows up after Quality: an MFG part with a drawing (the parts on the PPC sheet) on an active machine. */
function followUp(state: WorkflowState, partId: string) {
  const index = state.parts.findIndex((part) => part.id === partId)
  const part = state.parts[index]
  if (!part || part.kind !== 'MFG' || !part.drawing) throw new DomainError('not_found', 'Part not found.')
  const order = state.machines.find((machine) => machine.code === part.machineCode)
  if (!order) throw new DomainError('not_found', 'Part not found.')
  assertWorkable(order, 'followed up')
  return { index, part }
}

/** Saves a PPC follow-up on one part with its audit event (role PPC), in the caller's workflow transaction. */
async function recordPpc(client: pg.PoolClient, state: WorkflowState, index: number, part: PartRecord, changes: ChangeRow[], reason: string, auth: AuthContext, at: string): Promise<WorkflowState> {
  const parts = [...state.parts]; parts[index] = part
  const event = { id: randomUUID(), partId: part.id, actor: auth.displayName, actorId: auth.userId, role: 'PPC', at, reason, changes }
  await client.query(INSERT_EVENT, [event.id, part.id, auth.userId, auth.displayName, event.role, reason, JSON.stringify(changes), at])
  return { ...state, parts, audit: [event, ...state.audit] }
}

/** The archived order was sent, so a number still held for a retry of it must not go to the re-order: that gets a new PO. */
function withoutReservation(state: WorkflowState, partId: string): WorkflowState {
  if (!state.poReservations?.[partId]) return state
  const { [partId]: _released, ...poReservations } = state.poReservations
  return { ...state, poReservations }
}

function findPhoto(state: WorkflowState, id: string) {
  for (const part of state.parts) for (const lot of part.quality?.lots ?? []) for (const kind of FINDING_KINDS) {
    const photo = lot.verdict?.findings[kind]?.photos.find((item) => item.id === id)
    if (photo) return photo
  }
  return undefined
}

/** Quality inspection: the board, verdicts with finding photos, and the photos themselves. */
export const qualityRoutes: FastifyPluginAsync<{ pool: pg.Pool }> = async (app, { pool }) => {
  app.get('/quality/board', { preHandler: requirePermission('quality:read') }, async (request) => {
    const auth = requireAuth(request)
    const { state } = await readState(pool)
    if (!state.parts.some((part) => onQualityBoard(state, part) && needsDeliveryBackfill(part))) return qualityBoard(state)
    // Parts marked Received before inspection tracking existed get their lot once.
    const filled = await withLockedState(pool, async (latest, _, client) => {
      const at = new Date().toISOString()
      const events: Record<string, unknown>[] = []
      const parts = []
      for (const part of latest.parts) {
        if (!onQualityBoard(latest, part)) { parts.push(part); continue }
        const result = backfillDelivery(part, { id: auth.userId, name: 'System' }, at)
        parts.push(result.part)
        if (!result.changes.length) continue
        const event = { id: randomUUID(), partId: part.id, actor: 'System', actorId: auth.userId, role: 'System', at, reason: 'Received before inspection tracking began', changes: result.changes }
        events.push(event)
        await client.query(INSERT_EVENT, [event.id, part.id, auth.userId, 'System', event.role, event.reason, JSON.stringify(event.changes), at])
      }
      const next = { ...latest, parts, audit: [...events, ...latest.audit] }
      return { state: next, result: next }
    })
    return qualityBoard(filled)
  })

  app.post('/quality/parts/:partId/lots/:lotId/verdict', { preHandler: requirePermission('quality:inspect') }, async (request) => {
    const auth = requireAuth(request)
    const { partId, lotId } = request.params as { partId: string; lotId: string }
    if (!request.isMultipart()) throw new DomainError('invalid', 'Send the inspection as multipart form data.')
    let raw: string | undefined
    const uploads: Record<FindingKind, { data: Buffer; ext: 'png' | 'jpg'; filename?: string }[]> = { rework: [], reject: [] }
    for await (const item of request.parts({ limits: { files: 2 * MAX_PHOTOS, fileSize: MAX_PHOTO_BYTES, fields: 4, fieldSize: 64 * 1024 } })) {
      if (item.type === 'field') {
        if (item.fieldname !== 'payload' || raw !== undefined || typeof item.value !== 'string') throw new DomainError('invalid', 'Send one "payload" field with the inspection.')
        if (item.valueTruncated) throw new DomainError('invalid', 'The inspection payload is too large.')
        raw = item.value
        continue
      }
      const kind = /^photo:(rework|reject)$/.exec(item.fieldname)?.[1] as FindingKind | undefined
      if (!kind) throw new DomainError('invalid', 'Photos go in the "photo:rework" or "photo:reject" field.')
      const data = await readAttachment(item, MAX_PHOTO_BYTES)
      const type = imageType(data)
      if (!type) throw new DomainError('invalid', 'Photos must be PNG or JPEG pictures.')
      uploads[kind].push({ data, ext: type.ext, filename: item.filename })
    }
    if (raw === undefined) throw new DomainError('invalid', 'The inspection payload is missing.')
    let json: unknown
    try { json = JSON.parse(raw) } catch { throw new DomainError('invalid', 'The inspection payload is not valid JSON.') }
    const parsed = verdictPayload.safeParse(json)
    if (!parsed.success) {
      const issue = parsed.error.issues[0]
      throw new DomainError('invalid', `Invalid inspection: ${issue?.path.join('.') || 'payload'}: ${issue?.message ?? 'unknown issue'}`)
    }
    const input = parsed.data
    // Validate before storing anything. Photos are stored before taking the workflow lock: each upload
    // can take seconds, and every other workflow write waits while the lock is held.
    const { state: current } = await readState(pool)
    checkVerdict(inspectable(current, partId).part, lotId, input, { rework: uploads.rework.length, reject: uploads.reject.length })
    const photos: NewPhotos = { rework: [], reject: [] }
    const stored: string[] = []
    try {
      const attachedAt = new Date().toISOString()
      for (const kind of FINDING_KINDS) for (const [position, upload] of uploads[kind].entries()) {
        const key = await putPrivate(upload.data, 'attachments', upload.ext)
        stored.push(key)
        photos[kind]!.push({ id: key.split('/')[1], name: photoName(upload.filename, upload.ext, position + 1), type: 'IMAGE', attachedAt })
      }
      return await withLockedState(pool, async (state, _, client) => {
        // The part may have changed during the uploads; recordVerdict checks the verdict again.
        const { index, part } = inspectable(state, partId)
        const now = new Date(), at = now.toISOString()
        const actor = { id: auth.userId, name: auth.displayName }
        // The inspector saw remarks with links withheld; sending one back unchanged keeps the stored text.
        // An issue settles once the OK pieces cover the machines building its assembly.
        const outcome = recordVerdict(part, lotId, input, photos, actor, at, { shown: (remark) => withoutPdfDownloads(remark, auth), started: startedOn(state, part) })
        if (!outcome.changed) return { state, result: { part: qualityBoardPart(state, part) } }
        const parts = [...state.parts]; parts[index] = outcome.part
        const reason = input.reason?.trim() ?? ''
        const event = { id: randomUUID(), partId: part.id, actor: auth.displayName, actorId: auth.userId, role: 'Quality', at, reason, changes: outcome.changes }
        await client.query(INSERT_EVENT, [event.id, part.id, auth.userId, auth.displayName, event.role, reason, JSON.stringify(outcome.changes), at])
        const next: WorkflowState = { ...state, parts, audit: [event, ...state.audit] }
        const notices = verdictNotices(state, next, part.id, outcome, now)
        if (notices.length) await notify(client, notices, { refresh: true })
        // A verdict edited down to no returns may leave PPC nothing to confirm on the machine.
        if (!outcome.returned) for (const key of settledReturnKeys(next, part.machineCode, now)) await resolveNotices(client, key, now)
        return { state: next, result: { part: qualityBoardPart(next, outcome.part) } }
      })
    } catch (error) {
      // The verdict was not saved, so nothing refers to its photos.
      await Promise.allSettled(stored.map((key) => deletePrivate(key)))
      throw error
    }
  })

  // ---- PPC follow-up: confirm returns, track rework at the vendor, re-order. No vendor email is sent. ----

  app.post('/quality/parts/:partId/lots/:lotId/confirm', { preHandler: requirePermission('quality.returns:write') }, async (request) => {
    const auth = requireAuth(request)
    const { partId, lotId } = request.params as { partId: string; lotId: string }
    const input = parseBody(confirmPayload, request.body, 'confirmation')
    return withLockedState(pool, async (state, _, client) => {
      const { index, part } = followUp(state, partId)
      const now = new Date(), at = now.toISOString()
      // Rejects never grow a re-order whose email may already be with the vendor.
      const outcome = confirmReturn(part, lotId, input, { id: auth.userId, name: auth.displayName }, at, { mailPending: await hasUncertainDispatch(client, part.id), started: startedOn(state, part), dueFrom: now })
      let next = await recordPpc(client, state, index, outcome.part, outcome.changes, '', auth, at)
      if (outcome.archived) next = withoutReservation(next, part.id)
      // Nothing left to confirm on the machine closes its "Quality returns" notices.
      for (const key of settledReturnKeys(next, part.machineCode, now)) await resolveNotices(client, key, now)
      return { state: next, result: { part: ppcPartView(outcome.part) } }
    })
  })

  app.post('/quality/parts/:partId/reworks/:reworkId/status', { preHandler: requirePermission('quality.returns:write') }, async (request) => {
    const auth = requireAuth(request)
    const { partId, reworkId } = request.params as { partId: string; reworkId: string }
    const input = parseBody(reworkStatusPayload, request.body, 'rework status')
    return withLockedState(pool, async (state, _, client) => {
      const { index, part } = followUp(state, partId)
      const now = new Date(), at = now.toISOString()
      const outcome = setReworkStatus(part, reworkId, input, { id: auth.userId, name: auth.displayName }, at, { started: startedOn(state, part) })
      const next = await recordPpc(client, state, index, outcome.part, outcome.changes, input.reason?.trim() ?? '', auth, at)
      // Returned pieces are a delivery for Quality; taking them back withdraws it.
      if (outcome.created || outcome.voided) await syncDeliveredNotice(client, next, part.machineCode, now)
      return { state: next, result: { part: ppcPartView(outcome.part) } }
    })
  })

  app.post('/quality/parts/:partId/reworks/:reworkId/dates', { preHandler: requirePermission('quality.returns:write') }, async (request) => {
    const auth = requireAuth(request)
    const { partId, reworkId } = request.params as { partId: string; reworkId: string }
    const input = parseBody(reworkDatesPayload, request.body, 'rework dates')
    return withLockedState(pool, async (state, _, client) => {
      const { index, part } = followUp(state, partId)
      const outcome = setReworkDates(part, reworkId, input, { dueFrom: new Date() })
      if (!outcome.changes.length) return { state, result: { part: ppcPartView(part) } }
      const next = await recordPpc(client, state, index, outcome.part, outcome.changes, input.reason?.trim() ?? '', auth, new Date().toISOString())
      return { state: next, result: { part: ppcPartView(outcome.part) } }
    })
  })

  app.post('/quality/parts/:partId/reorder', { preHandler: requirePermission('quality.returns:write') }, async (request) => {
    const auth = requireAuth(request)
    const { partId } = request.params as { partId: string }
    const input = parseBody(reorderPayload, request.body, 're-order')
    return withLockedState(pool, async (state, _, client) => {
      const { index, part } = followUp(state, partId)
      const at = new Date().toISOString()
      const outcome = startReorder(part, input, { id: auth.userId, name: auth.displayName }, at, { mailPending: await hasUncertainDispatch(client, part.id) })
      let next = await recordPpc(client, state, index, outcome.part, outcome.changes, '', auth, at)
      if (outcome.archived) next = withoutReservation(next, part.id)
      return { state: next, result: { part: ppcPartView(outcome.part) } }
    })
  })

  app.get('/quality/photos/:id', { preHandler: requireAny('quality:read', 'quality.returns:write') }, async (request, reply) => {
    const { id } = request.params as { id: string }
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(png|jpg)$/.test(id)) throw new DomainError('not_found', 'Photo not found.')
    const { state } = await readState(pool)
    if (!findPhoto(state, id)) throw new DomainError('not_found', 'Photo not found.')
    const buffer = await getPrivate(`attachments/${id}`)
    const type = imageType(buffer)
    if (!type) throw new DomainError('not_found', 'Photo not found.')
    reply.header('Content-Type', type.mime)
    reply.header('Content-Disposition', 'inline')
    // A photo id never changes content, so the browser may keep it.
    reply.header('Cache-Control', 'private, max-age=31536000, immutable')
    reply.header('X-Content-Type-Options', 'nosniff')
    return reply.send(buffer)
  })
}
