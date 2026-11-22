import { useEffect, useState } from 'react'
import type { BatchMailResponse, BatchMailResult } from '../domain/types'
import type { VendorMailTerms } from '../domain/vendor-terms'
type TermsByVendor = Record<string, VendorMailTerms>

export interface MailStatus {
  /** 'forbidden': the server answered, but this account may not email vendors. */
  state: 'loading' | 'ready' | 'offline' | 'forbidden'
  mode?: 'google' | 'preview' | 'simulated'
  redirectTo?: string | null
  /** The Gmail account that actually sends (the account that approved the server's Google token). */
  account?: string | null
  fromAddress?: string | null
}

const OFFLINE = 'The mail server is not running. Start it with `pnpm dev` in the project folder.'

/**
 * A row's Send goes through the same protected dispatch as Send all pending, so it answers the same way;
 * `poNumber` is the purchase order that carries the part.
 */
export type RowMailResponse = BatchMailResponse & { poNumber?: string }

async function post(path: string, partId: string, requestId: string, termsByVendor?: TermsByVendor): Promise<RowMailResponse> {
  let response: Response
  try {
    response = await fetch(path, { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ partId, requestId, termsByVendor }), signal: AbortSignal.timeout(60_000) })
  } catch {
    throw new Error(OFFLINE)
  }
  const body = await response.json().catch(() => null)
  if (!response.ok) throw new Error(body?.error ?? (response.status >= 500 ? OFFLINE : `Mail request failed (${response.status}).`))
  return body as RowMailResponse
}

/** `requestId` stays the same when the same send is retried after a lost reply, so the server never sends twice. */
export async function sendRfqMail(partId: string, requestId: string, termsByVendor?: TermsByVendor): Promise<RowMailResponse> {
  return post('/api/mail/rfq', partId, requestId, termsByVendor)
}

// The server numbers the purchase order and reads price and delivery from the saved quotation.
export async function sendOrderMail(partId: string, requestId: string, termsByVendor?: TermsByVendor): Promise<RowMailResponse> {
  return post('/api/mail/order', partId, requestId, termsByVendor)
}

/** How the server delivered, for the message after a send: nothing while sending normally. */
export function deliveryNote(response: { mode: BatchMailResponse['mode']; redirectedTo?: string | null }): string {
  if (response.mode === 'simulated') return ' (simulated: no email left the server)'
  if (response.mode === 'preview') return ' (preview: saved in server/outbox, not delivered)'
  return response.redirectedTo ? ` (test: delivered to ${response.redirectedTo}, not the vendors)` : ''
}

/** `onlyPartIds` sends just those parts (a direct bulk order); otherwise every ready part on the machine. */
export async function sendBatchMail(kind: 'rfq' | 'order', machineCode: string, requestId: string, excludedPartIds: string[], onlyPartIds?: string[], termsByVendor?: TermsByVendor): Promise<BatchMailResponse> {
  const response = await fetch(`/api/mail/${kind}/batch`, { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ machineCode, requestId, excludedPartIds, ...(onlyPartIds?.length ? { onlyPartIds } : {}), termsByVendor }), signal: AbortSignal.timeout(60_000) })
  const body = await response.json().catch(() => null)
  if (!response.ok) throw new Error(body?.error ?? `Mail request failed (${response.status}).`)
  return body as BatchMailResponse
}

export async function reconcileMail(dispatchId: string, delivery: 'sent' | 'not-sent', messageId?: string): Promise<BatchMailResult> {
  const response = await fetch(`/api/mail/dispatches/${dispatchId}/reconcile`, { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ delivery, mailboxChecked: true, messageId }) })
  const body = await response.json()
  if (!response.ok) throw new Error(body.error ?? 'Could not record the mailbox review.')
  return body as BatchMailResult
}

const OFFLINE_RETRY_MS = 10_000

/** Mail server mode for the page. While offline it checks again every 10 s, so starting the server re-enables sending. */
export function useMailStatus(path = '/api/mail/status'): MailStatus {
  const [status, setStatus] = useState<MailStatus>({ state: 'loading' })
  useEffect(() => {
    let live = true
    let retry: number | undefined
    const check = () => fetch(path)
      .then((response) => {
        if (response.ok) return response.json()
        // The server is up but this account may not send mail: nothing to wait for.
        if (response.status === 401 || response.status === 403) { if (live) setStatus({ state: 'forbidden' }); return null }
        return Promise.reject(new Error('offline'))
      })
      .then((body) => { if (live && body) setStatus({ state: 'ready', mode: body.mode, redirectTo: body.redirectTo, account: body.account, fromAddress: body.fromAddress }) })
      .catch(() => {
        if (!live) return
        setStatus({ state: 'offline' })
        retry = window.setTimeout(check, OFFLINE_RETRY_MS)
      })
    check()
    return () => { live = false; window.clearTimeout(retry) }
  }, [path])
  return status
}

export const MAIL_OFFLINE_REASON = 'Mail server offline: run `pnpm dev` in the project folder'
export const MAIL_FORBIDDEN_REASON = "You can't send mail: your account may not email vendors"

/** Why a send button is disabled, or undefined when it can send. Checked in order of what to fix first. */
export function sendBlocker(status: MailStatus, ...checks: [blocked: boolean, reason: string][]): string | undefined {
  if (status.state === 'offline') return MAIL_OFFLINE_REASON
  if (status.state === 'forbidden') return MAIL_FORBIDDEN_REASON
  if (status.state === 'loading') return 'Checking the mail server…'
  return checks.find(([blocked]) => blocked)?.[1]
}

/** A short badge when emails would not reach vendors as usual; nothing while sending normally. */
export function mailNotice(status: MailStatus): { tone: 'red' | 'amber'; text: string } | null {
  if (status.state === 'offline') return { tone: 'red', text: MAIL_OFFLINE_REASON }
  if (status.state === 'forbidden') return { tone: 'amber', text: "You can't send mail" }
  if (status.state !== 'ready') return null
  if (status.mode === 'simulated') return { tone: 'amber', text: 'Simulated sends: nothing is delivered' }
  if (status.mode === 'preview') return { tone: 'amber', text: 'Preview mode: emails are not delivered' }
  return status.redirectTo ? { tone: 'amber', text: `Test mode: every email goes to ${status.redirectTo}` } : null
}

/** Shown next to the send controls while the server's test redirect is on, so nobody mistakes test sends for real ones. */
export const testModeText = (status: MailStatus) => status.state === 'ready' && status.redirectTo && status.mode !== 'simulated' ? `Test mode: every email goes to ${status.redirectTo}` : null
