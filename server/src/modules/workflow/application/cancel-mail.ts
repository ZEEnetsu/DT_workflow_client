import type pg from 'pg'
import { DomainError } from '../../../shared/domain/errors.js'
import type { AuthContext } from '../../identity/application/identity-service.js'
import { notify, resolveNotices } from '../../notifications/application/notify.js'
import { dispatchReminder } from '../../notifications/domain/reminders.js'
import { emailIssue } from '../../../shared/domain/input-rules.js'
import { logMailFailure, MAIL_FAILURE, type MailDeps } from '../../procurement/application/send-mail.js'
import { vendorNoticeEmail, type EmailContent, type NoticeKind } from '../../procurement/domain/email-templates.js'
import { logoImage, referencedImages } from '../../procurement/infrastructure/email-images.js'
import { knownRejection, withDispatchLock } from './batch-mail.js'
import { cancellableFlow, withEmailStatus, type CancelKind } from './cancellation.js'
import { orderQuantity, orderRefOf, pendingPieces, vendorFlowOf } from './quality.js'
import { withLockedState, withWorkflowLock, type WorkflowState } from './state.js'

/**
 * The vendor's email after a cancellation: 'CANCEL' for a purchase order, 'WITHDRAW' for an RFQ. The cancellation
 * itself has already committed, so these never go through the RFQ/PO batch flow (batch-mail.ts): each send, retry
 * and mailbox review here touches only its dispatch row, state.emails, the archived email status and `mail:` notices.
 */

export const NOTICE_KINDS = ['CANCEL', 'WITHDRAW'] as const
/** Automatic retries stop after this many attempts in all; Retry by hand still works. */
export const NOTICE_MAX_ATTEMPTS = 3
/** A notice still 'prepared' this long after its cancellation was never attempted (the server stopped). */
export const STALE_PREPARED_MS = 10 * 60_000
export const noticeKindOf = (kind: CancelKind): NoticeKind | undefined => kind === 'PO' ? 'CANCEL' : kind === 'RFQ' ? 'WITHDRAW' : undefined

interface NoticeLine { partId: string; partNo: string; partName: string; assemblyName: string; quantity: number }
export interface NoticeSnapshot {
  actorId: string; actorName: string; recipient: { vendorCode: string; name: string; email: string }
  lines: NoticeLine[]; cancellationId: string; content: EmailContent; preparedAt: string
}
interface NoticeOutcome { attempts: number; to?: string; mode?: MailDeps['mode']; sentAt?: string; messageId?: string; error?: string }
export interface NoticeDispatch { id: string; machine_code: string; kind: NoticeKind; vendor_code: string; status: string; po_number: string | null; data: NoticeSnapshot; outcome: NoticeOutcome | null }
export interface NoticeResult { dispatchId: string; status: string; to?: string; sentAt?: string; messageId?: string; error?: string }
type NoticeMail = Pick<MailDeps, 'mailer' | 'mode' | 'redirectTo'>

const validEmail = (value: unknown): value is string => typeof value === 'string' && !!value && !emailIssue(value)
const resultOf = (dispatch: NoticeDispatch): NoticeResult => ({ dispatchId: dispatch.id, status: dispatch.status, ...(dispatch.outcome?.to ? { to: dispatch.outcome.to } : {}), ...(dispatch.outcome?.sentAt ? { sentAt: dispatch.outcome.sentAt } : {}), ...(dispatch.outcome?.messageId ? { messageId: dispatch.outcome.messageId } : {}), ...(dispatch.outcome?.error ? { error: dispatch.outcome.error } : {}) })

/**
 * The notice for cancelling `partIds` with one vendor, worked out from the parts before the cancellation applies,
 * so the Director's preview is exactly what the vendor gets. A purchase order is cancelled one PO at a time; its
 * other open lines stay on order and the email says so.
 */
export function prepareNotice(state: WorkflowState, machineCode: string, input: { kind: CancelKind; vendorCode: string; partIds: string[]; note?: string }, sender: string) {
  const kind = noticeKindOf(input.kind)
  if (!kind) throw new DomainError('invalid', 'Cancelling a chosen vendor before the order went out sends no email.')
  if (!input.partIds.length || new Set(input.partIds).size !== input.partIds.length) throw new DomainError('invalid', 'Choose the parts to cancel.')
  const parts = input.partIds.map((id) => {
    const part = state.parts.find((item) => item.id === id && item.machineCode === machineCode)
    if (!part) throw new DomainError('not_found', 'Part not found on this order.')
    cancellableFlow(part, input.kind, input.vendorCode)
    return part
  })
  const refs = new Set(parts.map((part) => orderRefOf(vendorFlowOf(part)!)))
  if (kind === 'CANCEL' && refs.size !== 1) throw new DomainError('invalid', 'Cancel one purchase order at a time.')
  const poNumber = kind === 'CANCEL' ? vendorFlowOf(parts[0])!.poNumber : undefined
  const ref = [...refs][0]
  const remaining = kind === 'CANCEL' ? state.parts.filter((part) => {
    const flow = part.machineCode === machineCode && !input.partIds.includes(part.id) ? vendorFlowOf(part) : undefined
    return !!flow?.orderSentAt && flow.winningVendorCode === input.vendorCode && orderRefOf(flow) === ref && flow.deliveryStatus !== 'Received'
  }).length : 0
  const vendor = state.vendors.find((item) => item.code === input.vendorCode)
  const recipient = { vendorCode: input.vendorCode, name: String(vendor?.name ?? input.vendorCode), email: String(vendor?.email ?? '') }
  const lines: NoticeLine[] = parts.map((part) => ({ partId: part.id, partNo: part.partNo, partName: part.partName, assemblyName: part.assemblyName, quantity: input.kind === 'PO' ? pendingPieces(part) : orderQuantity(part) }))
  const note = input.note?.trim() || undefined
  const content = vendorNoticeEmail({ kind, machineCode, vendorName: recipient.name, lines, sender: { name: sender, role: 'Director' }, poNumber, note, remaining })
  return { kind, content, lines, recipient, ...(poNumber ? { poNumber } : {}) }
}

/** Records the notice as 'prepared' inside the cancellation's transaction; the send follows after commit. */
export async function insertNotice(client: pg.PoolClient, id: string, machineCode: string, notice: ReturnType<typeof prepareNotice>, cancellationId: string, auth: AuthContext, at: string) {
  const data: NoticeSnapshot = { actorId: auth.userId, actorName: auth.displayName, recipient: notice.recipient, lines: notice.lines, cancellationId, content: notice.content, preparedAt: at }
  await client.query('insert into workflow_mail_dispatches(id,machine_code,kind,vendor_code,status,po_number,data) values($1,$2,$3,$4,$5,$6,$7)', [id, machineCode, notice.kind, notice.recipient.vendorCode, 'prepared', notice.poNumber ?? null, JSON.stringify(data)])
}

async function loadNotice(client: pg.PoolClient, id: string) {
  const { rows } = await client.query<NoticeDispatch>('select * from workflow_mail_dispatches where id=$1', [id])
  const dispatch = rows[0]
  if (!dispatch || !(NOTICE_KINDS as readonly string[]).includes(dispatch.kind)) throw new DomainError('not_found', 'Cancellation email not found.')
  return dispatch
}

/** Writes the outcome: the dispatch row, the archived entries' email status, and on success the email record. */
async function settle(pool: pg.Pool, client: pg.PoolClient | undefined, dispatch: NoticeDispatch, status: 'sent' | 'failed' | 'uncertain', outcome: NoticeOutcome, mode?: MailDeps['mode'], redirectTo?: string) {
  await withLockedState(pool, async (state, _, transaction) => {
    await transaction.query('update workflow_mail_dispatches set status=$2,outcome=$3 where id=$1', [dispatch.id, status, JSON.stringify(outcome)])
    const ids = new Set(dispatch.data.lines.map((line) => line.partId))
    const parts = state.parts.map((part) => ids.has(part.id) ? withEmailStatus(part, dispatch.id, status) : part)
    const info = { id: dispatch.id, machineCode: dispatch.machine_code, kind: dispatch.kind, vendorName: dispatch.data.recipient.name, status, parts: dispatch.data.lines.length, ...(dispatch.po_number ? { poNumber: dispatch.po_number } : {}) }
    if (status !== 'sent') {
      await notify(transaction, dispatchReminder(info), { refresh: true })
      return { state: { ...state, parts }, result: undefined }
    }
    await resolveNotices(transaction, `mail:${dispatch.id}`)
    const { content, recipient, lines } = dispatch.data
    const email = {
      id: dispatch.id, kind: dispatch.kind, partIds: lines.map((line) => line.partId), vendorCode: dispatch.vendor_code, machineCode: dispatch.machine_code, vendorName: recipient.name,
      lines: lines.map(({ partId, partNo, partName, assemblyName, quantity }) => ({ partId, partNo, partName, assemblyName, quantity })), ...(dispatch.po_number ? { poNumber: dispatch.po_number } : {}),
      subject: content.subject, body: content.text, html: content.html, attachmentNames: [], actor: dispatch.data.actorName, at: outcome.sentAt, to: outcome.to, messageId: outcome.messageId,
      mode: mode ?? outcome.mode, ...(redirectTo ? { redirectedTo: redirectTo } : {}),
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
    const { recipient, content } = dispatch.data
    if (!validEmail(recipient.email)) {
      const outcome = { attempts, error: `${recipient.name} has no valid email address in the vendor directory.` }
      await settle(pool, undefined, dispatch, 'failed', outcome)
      return resultOf({ ...dispatch, status: 'failed', outcome })
    }
    const to = deps.redirectTo ?? recipient.email
    const mail = { ...content, subject: deps.redirectTo ? `[TEST for ${recipient.email}] ${content.subject}` : content.subject }
    const claimed = await client.query('update workflow_mail_dispatches set status=$2,outcome=$3 where id=$1 and status in ($4,$5)', [id, 'sending', JSON.stringify({ attempts, to, mode: deps.mode }), 'prepared', 'failed'])
    if (!claimed.rowCount) return resultOf(await loadNotice(client, id))
    let messageId: string
    try {
      ({ messageId } = await deps.mailer.send({ to, ...mail, images: referencedImages(mail.html, [logoImage()]) }))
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

/** The reminder job's bounded automatic retry of cancellation emails. */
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
