import type pg from 'pg'
import { DomainError } from '../../../shared/domain/errors.js'
import type { AuthContext } from '../../identity/application/identity-service.js'
import { notify, resolveNotices } from '../../notifications/application/notify.js'
import { dispatchReminder } from '../../notifications/domain/reminders.js'
import { emailIssue } from '../../../shared/domain/input-rules.js'
import { logMailFailure, MAIL_FAILURE, shareDrawings, storeDrawings, type MailDeps } from '../../procurement/application/send-mail.js'
import { vendorNoticeEmail, type EmailContent, type FileLink, type NoticeKind } from '../../procurement/domain/email-templates.js'
import { logoImage, referencedImages } from '../../procurement/infrastructure/email-images.js'
import type { MailThread } from '../../procurement/application/ports.js'
import { getPrivate } from '../infrastructure/private-files.js'
import { knownRejection, threadRoot, withDispatchLock } from './batch-mail.js'
import { cancellableFlow, withEmailStatus, type CancelKind } from './cancellation.js'
import { orderQuantity, orderRefOf, pendingPieces, sentFlowsOf } from './quality.js'
import type { OpenVendorWork, RevisionFiles } from './drawing-revision.js'
import { withLockedState, withWorkflowLock, type AttachmentRecord, type PartRecord, type WorkflowState } from './state.js'

/**
 * The Director's notices to a vendor: 'CANCEL' for a purchase order, 'WITHDRAW' for an RFQ, and 'REVISION' for a
 * revised drawing on one that stays open. What the notice tells has already committed, so these never go through the RFQ/PO batch flow (batch-mail.ts): each send, retry
 * and mailbox review here touches only its dispatch row, state.emails, the archived email status and `mail:` notices.
 */

export const NOTICE_KINDS = ['CANCEL', 'WITHDRAW', 'REVISION'] as const
/** Automatic retries stop after this many attempts in all; Retry by hand still works. */
export const NOTICE_MAX_ATTEMPTS = 3
/** A notice still 'prepared' this long after its cancellation was never attempted (the server stopped). */
export const STALE_PREPARED_MS = 10 * 60_000
export const noticeKindOf = (kind: CancelKind): NoticeKind | undefined => kind === 'PO' ? 'CANCEL' : kind === 'RFQ' ? 'WITHDRAW' : undefined

interface NoticeLine { partId: string; partNo: string; partName: string; assemblyName: string; quantity: number }
export interface NoticeSnapshot {
  actorId: string; actorName: string; recipient: { vendorCode: string; name: string; email: string }
  lines: NoticeLine[]; cancellationId?: string; content: EmailContent; preparedAt: string
  revision?: RevisionNotice
}
/** A revised drawing for an open RFQ or purchase order, sent as a reply in that document's own thread. */
interface RevisionNotice {
  rev: number; document: 'RFQ' | 'ORDER'; cadWithdrawn: boolean; note?: string
  /** A purchase order's vendor also gets the CAD files; an RFQ shares the PDF alone. */
  files: RevisionFiles
  /** The email this one answers, when it is on record. */
  original?: { id: string; subject: string }
  thread?: MailThread
  links?: FileLink[]
}
interface NoticeOutcome { attempts: number; to?: string; mode?: MailDeps['mode']; sentAt?: string; messageId?: string; error?: string }
export interface NoticeDispatch { id: string; machine_code: string; kind: NoticeKind; vendor_code: string; status: string; po_number: string | null; data: NoticeSnapshot; outcome: NoticeOutcome | null }
export interface NoticeResult { dispatchId: string; status: string; to?: string; sentAt?: string; messageId?: string; error?: string }
export type NoticeMail = Pick<MailDeps, 'mailer' | 'mode' | 'redirectTo' | 'drive'>

const validEmail = (value: unknown): value is string => typeof value === 'string' && !!value && !emailIssue(value)
const resultOf = (dispatch: NoticeDispatch): NoticeResult => ({ dispatchId: dispatch.id, status: dispatch.status, ...(dispatch.outcome?.to ? { to: dispatch.outcome.to } : {}), ...(dispatch.outcome?.sentAt ? { sentAt: dispatch.outcome.sentAt } : {}), ...(dispatch.outcome?.messageId ? { messageId: dispatch.outcome.messageId } : {}), ...(dispatch.outcome?.error ? { error: dispatch.outcome.error } : {}) })

/**
 * The notice for cancelling `partIds` with one vendor, worked out from the parts before the cancellation applies,
 * so the Director's preview is exactly what the vendor gets. A purchase order is cancelled one PO at a time; its
 * other open lines stay on order and the email says so.
 */
export function prepareNotice(state: WorkflowState, machineCode: string, input: { kind: CancelKind; vendorCode: string; poNumber?: string; partIds: string[]; note?: string }, sender: string) {
  const kind = noticeKindOf(input.kind)
  if (!kind) throw new DomainError('invalid', 'Cancelling a chosen vendor before the order went out sends no email.')
  if (!input.partIds.length || new Set(input.partIds).size !== input.partIds.length) throw new DomainError('invalid', 'Choose the parts to cancel.')
  const picked = input.partIds.map((id) => {
    const part = state.parts.find((item) => item.id === id && item.machineCode === machineCode)
    if (!part) throw new DomainError('not_found', 'Part not found on this order.')
    return { part, flow: cancellableFlow(part, input.kind, input.vendorCode, input.poNumber) }
  })
  const refs = new Set(picked.map(({ flow }) => orderRefOf(flow)))
  if (kind === 'CANCEL' && refs.size !== 1) throw new DomainError('invalid', 'Cancel one purchase order at a time.')
  const poNumber = kind === 'CANCEL' ? picked[0].flow.poNumber : undefined
  const ref = [...refs][0]
  // Other lines of the same purchase order, the split-off ones (partial ordering) included, stay on order.
  const remaining = kind === 'CANCEL' ? state.parts.filter((part) => part.machineCode === machineCode && !input.partIds.includes(part.id)
    && sentFlowsOf(part).some((flow) => flow.winningVendorCode === input.vendorCode && orderRefOf(flow) === ref && flow.deliveryStatus !== 'Received')).length : 0
  const vendor = state.vendors.find((item) => item.code === input.vendorCode)
  const recipient = { vendorCode: input.vendorCode, name: String(vendor?.name ?? input.vendorCode), email: String(vendor?.email ?? '') }
  const lines: NoticeLine[] = picked.map(({ part, flow }) => ({ partId: part.id, partNo: part.partNo, partName: part.partName, assemblyName: part.assemblyName, quantity: input.kind === 'PO' ? pendingPieces(part, flow) : orderQuantity(part) }))
  const note = input.note?.trim() || undefined
  const content = vendorNoticeEmail({ kind, machineCode, vendorName: recipient.name, lines, sender: { name: sender, role: 'Director' }, poNumber, note, remaining })
  return { kind, content, lines, recipient, ...(poNumber ? { poNumber } : {}) }
}

const TEST_PREFIX = /^\[TEST for [^\]]*\] /
const revisionContent = (machineCode: string, vendorName: string, lines: NoticeLine[], sender: string, poNumber: string | undefined, revision: RevisionNotice) => vendorNoticeEmail({
  kind: 'REVISION', machineCode, vendorName, lines: lines.map((line) => ({ ...line, ...(revision.links ? { links: revision.links } : {}) })), sender: { name: sender, role: 'Director' },
  poNumber, note: revision.note, rev: revision.rev, cadWithdrawn: revision.cadWithdrawn, replyTo: revision.original?.subject,
})

/**
 * The email that brings a revised drawing to a vendor working to the old one. It keeps the purchase order's number
 * and changes nothing on the order. `part` is the order's copy before the revision applies.
 */
export function prepareRevisionNotice(state: WorkflowState, part: PartRecord, work: OpenVendorWork, rev: number, files: RevisionFiles, note: string | undefined, sender: string) {
  const vendor = state.vendors.find((item) => item.code === work.vendorCode)
  const recipient = { vendorCode: work.vendorCode, name: work.vendorName, email: String(vendor?.email ?? '') }
  const order = work.kind === 'ORDER'
  const sent = state.emails.find((email) => email.kind === work.kind && email.vendorCode === work.vendorCode && Array.isArray(email.partIds) && email.partIds.includes(part.id) && (!order || email.poNumber === work.poNumber))
  const original = sent && typeof sent.subject === 'string' ? { id: String(sent.id), subject: sent.subject.replace(TEST_PREFIX, '') } : undefined
  // Gmail's id of the first email is also its thread's id; a reference typed in a mailbox review is not one.
  const gmailThreadId = sent?.mode === 'google' && /^[0-9a-f]{12,}$/i.test(String(sent.messageId ?? '')) ? String(sent.messageId) : undefined
  const revision: RevisionNotice = {
    rev, document: work.kind, cadWithdrawn: order && ((!!part.step && !files.step) || (!!part.dxf && !files.dxf)), ...(note?.trim() ? { note: note.trim() } : {}),
    files: order ? files : { drawing: files.drawing },
    ...(original ? { original, thread: { root: threadRoot(original.id), reply: true, ...(gmailThreadId ? { gmailThreadId } : {}) } } : {}),
  }
  const lines: NoticeLine[] = [{ partId: part.id, partNo: part.partNo, partName: part.partName, assemblyName: part.assemblyName, quantity: work.quantity ?? orderQuantity(part) }]
  // The file links exist only once the files are shared, at sending; the preview shows where they go.
  const shown: FileLink[] = filesOf(revision.files).map(({ label, file }) => ({ label, name: file.name, url: '#' }))
  const content = revisionContent(part.machineCode, recipient.name, lines, sender, work.poNumber, { ...revision, links: shown })
  return { kind: 'REVISION' as const, content, lines, recipient, revision, ...(work.poNumber ? { poNumber: work.poNumber } : {}) }
}
const filesOf = (files: RevisionFiles) => ([['Drawing (PDF)', files.drawing], ['3D model (STEP)', files.step], ['CAD drawing (DXF)', files.dxf]] as [string, AttachmentRecord | undefined][]).flatMap(([label, file]) => file ? [{ label, file }] : [])

/** Uploads and shares the revised files and writes their links into the email, saved before it is sent. */
async function prepareRevisionFiles(client: pg.PoolClient, deps: NoticeMail, dispatch: NoticeDispatch) {
  const revision = dispatch.data.revision
  if (!revision) return
  const { drawing, step, dxf } = revision.files
  const bytes = (file?: AttachmentRecord) => file ? getPrivate(`attachments/${file.id}`) : undefined
  const ref = (file: AttachmentRecord) => ({ name: file.name, ...(file.driveFileId ? { fileId: file.driveFileId } : {}) })
  const { stored, links } = await storeDrawings(deps, { drawing: ref(drawing), ...(step ? { step: ref(step) } : {}), ...(dxf ? { dxf: ref(dxf) } : {}) }, { drawing: await bytes(drawing), step: await bytes(step), dxf: await bytes(dxf) })
  revision.files = { drawing: { ...drawing, driveFileId: stored.drawing.fileId }, ...(step ? { step: { ...step, driveFileId: stored.step!.fileId } } : {}), ...(dxf ? { dxf: { ...dxf, driveFileId: stored.dxf!.fileId } } : {}) }
  revision.links = links
  dispatch.data.content = revisionContent(dispatch.machine_code, dispatch.data.recipient.name, dispatch.data.lines, dispatch.data.actorName, dispatch.po_number ?? undefined, revision)
  // Saved now, so a retry reuses the stored files.
  await client.query('update workflow_mail_dispatches set data=$2 where id=$1', [dispatch.id, JSON.stringify(dispatch.data)])
}

/** Emails with these parts that did not go out yet are obsolete: a later send prepares fresh ones. */
export async function supersedeUnsent(client: pg.PoolClient, machineCode: string, partIds: readonly string[], kinds: readonly ('RFQ' | 'ORDER' | 'REVISION')[] = ['RFQ', 'ORDER', 'REVISION']) {
  for (const kind of kinds) {
    const { rows } = await client.query<{ id: string; status: string; data: { lines: { partId: string }[] } }>("select * from workflow_mail_dispatches where machine_code=$1 and kind=$2 and status in ('prepared','failed','sending','uncertain') order by created_at", [machineCode, kind])
    for (const row of rows) {
      if (!['prepared', 'failed'].includes(row.status) || !row.data.lines.some((line) => partIds.includes(line.partId))) continue
      await client.query('update workflow_mail_dispatches set status=$2 where id=$1', [row.id, 'superseded'])
      await resolveNotices(client, `mail:${row.id}`)
    }
  }
}

/** Records the notice as 'prepared' inside the transaction of what it tells; the send follows after commit. */
export async function insertNotice(client: pg.PoolClient, id: string, machineCode: string, notice: ReturnType<typeof prepareNotice> | ReturnType<typeof prepareRevisionNotice>, cancellationId: string | undefined, auth: AuthContext, at: string) {
  const data: NoticeSnapshot = { actorId: auth.userId, actorName: auth.displayName, recipient: notice.recipient, lines: notice.lines, ...(cancellationId ? { cancellationId } : {}), content: notice.content, preparedAt: at, ...('revision' in notice ? { revision: notice.revision } : {}) }
  await client.query('insert into workflow_mail_dispatches(id,machine_code,kind,vendor_code,status,po_number,data) values($1,$2,$3,$4,$5,$6,$7)', [id, machineCode, notice.kind, notice.recipient.vendorCode, 'prepared', notice.poNumber ?? null, JSON.stringify(data)])
}

async function loadNotice(client: pg.PoolClient, id: string) {
  const { rows } = await client.query<NoticeDispatch>('select * from workflow_mail_dispatches where id=$1', [id])
  const dispatch = rows[0]
  if (!dispatch || !(NOTICE_KINDS as readonly string[]).includes(dispatch.kind)) throw new DomainError('not_found', 'Vendor email not found.')
  return dispatch
}

/** Writes the outcome: the dispatch row, the archived entries' email status, and on success the email record. */
async function settle(pool: pg.Pool, client: pg.PoolClient | undefined, dispatch: NoticeDispatch, status: 'sent' | 'failed' | 'uncertain', outcome: NoticeOutcome, mode?: MailDeps['mode'], redirectTo?: string) {
  await withLockedState(pool, async (state, _, transaction) => {
    await transaction.query('update workflow_mail_dispatches set status=$2,outcome=$3 where id=$1', [dispatch.id, status, JSON.stringify(outcome)])
    const ids = new Set(dispatch.data.lines.map((line) => line.partId))
    const shared = status === 'sent' ? dispatch.data.revision?.files : undefined
    // Later emails of the order reuse the revised files this one stored.
    const withDrive = (part: PartRecord): PartRecord => !shared ? part : { ...part, ...Object.fromEntries((['drawing', 'step', 'dxf'] as const).flatMap((field) => part[field] && part[field].id === shared[field]?.id ? [[field, { ...part[field], driveFileId: shared[field]!.driveFileId }]] : [])) }
    const parts = state.parts.map((part) => ids.has(part.id) ? withDrive(withEmailStatus(part, dispatch.id, status)) : part)
    const info = { id: dispatch.id, machineCode: dispatch.machine_code, kind: dispatch.kind, vendorName: dispatch.data.recipient.name, status, parts: dispatch.data.lines.length, ...(dispatch.po_number ? { poNumber: dispatch.po_number } : {}) }
    if (status !== 'sent') {
      await notify(transaction, dispatchReminder(info), { refresh: true })
      return { state: { ...state, parts }, result: undefined }
    }
    await resolveNotices(transaction, `mail:${dispatch.id}`)
    const { content, recipient, lines, revision } = dispatch.data
    const files = revision ? filesOf(revision.files) : []
    const email = {
      id: dispatch.id, kind: dispatch.kind, partIds: lines.map((line) => line.partId), vendorCode: dispatch.vendor_code, machineCode: dispatch.machine_code, vendorName: recipient.name,
      lines: lines.map(({ partId, partNo, partName, assemblyName, quantity }) => ({ partId, partNo, partName, assemblyName, quantity })), ...(dispatch.po_number ? { poNumber: dispatch.po_number } : {}),
      subject: content.subject, body: content.text, html: content.html, attachmentNames: files.map(({ file }) => file.name), actor: dispatch.data.actorName, at: outcome.sentAt, to: outcome.to, messageId: outcome.messageId,
      mode: mode ?? outcome.mode, ...(redirectTo ? { redirectedTo: redirectTo } : {}),
      ...(revision ? { rev: revision.rev, document: revision.document, links: (revision.links ?? []).map((link) => ({ label: `${lines[0].partNo} · ${link.label}`, url: link.url })), ...(revision.original ? { replyTo: revision.original.id } : {}) } : {}),
    }
    return { state: { ...state, parts, emails: [email, ...state.emails] }, result: undefined }
  }, client)
}

/**
 * Sends (or retries) one notice under its own per-email lock, never the workflow lock, so other work goes on while
 * the mail service answers. It claims the email by moving it from 'prepared' or 'failed' to 'sending' before handing
 * it to the mailer, so concurrent retries and a lost provider response never mail the vendor twice. A 4xx rejection
 * is 'failed' (safe to retry); any other error is 'uncertain' until a mailbox review. People see a plain message;
 * the provider's own text goes to the server log.
 */
export async function sendNoticeDispatch(pool: pg.Pool, deps: NoticeMail, id: string): Promise<NoticeResult> {
  return withDispatchLock(pool, id, async (client) => {
    const dispatch = await loadNotice(client, id)
    if (!['prepared', 'failed'].includes(dispatch.status)) return resultOf(dispatch)
    const attempts = (dispatch.outcome?.attempts ?? 0) + 1
    const { recipient } = dispatch.data
    if (!validEmail(recipient.email)) {
      const outcome = { attempts, error: `${recipient.name} has no valid email address in the vendor directory.` }
      await settle(pool, undefined, dispatch, 'failed', outcome)
      return resultOf({ ...dispatch, status: 'failed', outcome })
    }
    const to = deps.redirectTo ?? recipient.email
    let step: 'store' | 'share' = 'store'
    try {
      await prepareRevisionFiles(client, deps, dispatch)
      step = 'share'
      if (dispatch.data.revision) await shareDrawings(deps, filesOf(dispatch.data.revision.files).map(({ file }) => file.driveFileId!), to)
    } catch (error) {
      logMailFailure(`${step} for ${dispatch.kind} notice ${id}`, error)
      const outcome = { attempts, to, mode: deps.mode, error: error instanceof DomainError ? error.message : step === 'share' && !deps.redirectTo ? MAIL_FAILURE.linkShare : MAIL_FAILURE[step] }
      await settle(pool, undefined, dispatch, 'failed', outcome)
      return resultOf({ ...dispatch, status: 'failed', outcome })
    }
    const { content, revision } = dispatch.data
    // A test copy answers the test copy of the original, so its subject is "Re: [TEST for …] …".
    const prefix = deps.redirectTo ? `[TEST for ${recipient.email}] ` : ''
    const mail = { ...content, subject: revision?.original ? `Re: ${prefix}${revision.original.subject}` : `${prefix}${content.subject}` }
    const claimed = await client.query('update workflow_mail_dispatches set status=$2,outcome=$3 where id=$1 and status in ($4,$5)', [id, 'sending', JSON.stringify({ attempts, to, mode: deps.mode }), 'prepared', 'failed'])
    if (!claimed.rowCount) return resultOf(await loadNotice(client, id))
    let messageId: string
    try {
      ({ messageId } = await deps.mailer.send({ to, ...mail, images: referencedImages(mail.html, [logoImage()]), ...(revision?.thread ? { thread: revision.thread } : {}) }))
    } catch (error) {
      logMailFailure(`sending ${dispatch.kind} notice ${id}`, error)
      const status = knownRejection(error) ? 'failed' : 'uncertain'
      const outcome = { attempts, to, mode: deps.mode, error: status === 'uncertain' ? 'Delivery is uncertain. Check the sending mailbox before resending.' : MAIL_FAILURE.rejected }
      await settle(pool, undefined, dispatch, status, outcome)
      return resultOf({ ...dispatch, status, outcome })
    }
    // If this write fails after the provider accepted the message, the durable 'sending' prevents a duplicate.
    const outcome = { attempts, to, mode: deps.mode, sentAt: new Date().toISOString(), messageId }
    await settle(pool, undefined, { ...dispatch, data: { ...dispatch.data, content: mail } }, 'sent', outcome, deps.mode, deps.redirectTo)
    return resultOf({ ...dispatch, status: 'sent', outcome })
  })
}

/** Only a mailbox review settles a notice whose provider response was lost: sent, or not sent and ready to retry. */
export async function reconcileNoticeDispatch(pool: pg.Pool, id: string, delivery: 'sent' | 'not-sent', auth: AuthContext, messageId?: string): Promise<NoticeResult> {
  return withWorkflowLock(pool, async (client) => {
    const dispatch = await loadNotice(client, id)
    if (!['sending', 'uncertain'].includes(dispatch.status)) throw new DomainError('conflict', 'Only an email whose delivery is uncertain needs a mailbox review.')
    const attempts = dispatch.outcome?.attempts ?? 1
    const base = { attempts, ...(dispatch.outcome?.to ? { to: dispatch.outcome.to } : {}), ...(dispatch.outcome?.mode ? { mode: dispatch.outcome.mode } : {}) }
    const outcome: NoticeOutcome = delivery === 'sent'
      ? { ...base, sentAt: new Date().toISOString(), messageId: messageId?.trim() || `mailbox review by ${auth.displayName}` }
      : { ...base, error: 'Confirmed not sent after mailbox review. Ready to retry.' }
    const status = delivery === 'sent' ? 'sent' : 'failed'
    const redirected = dispatch.outcome?.to && dispatch.outcome.to !== dispatch.data.recipient.email ? dispatch.outcome.to : undefined
    await settle(pool, client, dispatch, status, outcome, undefined, redirected)
    return resultOf({ ...dispatch, status, outcome })
  })
}

/** Notices the job should try again: failed (or never attempted) and still under the attempt limit. */
export const noticeRetryDue = (dispatch: Pick<NoticeDispatch, 'status' | 'data' | 'outcome'>, now: Date) =>
  (dispatch.outcome?.attempts ?? 0) < NOTICE_MAX_ATTEMPTS && (dispatch.status === 'failed' || (dispatch.status === 'prepared' && now.getTime() - Date.parse(dispatch.data.preparedAt) >= STALE_PREPARED_MS))

/** The reminder job's bounded automatic retry of the Director's notices to vendors. */
export async function retryNoticeDispatches(pool: pg.Pool, deps: NoticeMail, now = new Date()) {
  const due: string[] = []
  for (const kind of NOTICE_KINDS) {
    const { rows } = await pool.query<NoticeDispatch>("select * from workflow_mail_dispatches where kind=$1 and status in ('prepared','failed','sending','uncertain')", [kind])
    for (const row of rows) if (noticeRetryDue(row, now)) due.push(row.id)
  }
  let sent = 0, failed = 0
  for (const id of due) {
    const result = await sendNoticeDispatch(pool, deps, id).catch(() => undefined)
    if (result?.status === 'sent') sent++
    else failed++
  }
  return { sent, failed }
}
