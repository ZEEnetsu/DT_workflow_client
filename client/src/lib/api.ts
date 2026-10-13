import { useEffect, useState } from 'react'
import type { BatchMailResponse, BatchMailResult, DemoUser, MailResponse, Part, Vendor } from '../domain/types'

export interface MailStatus {
  state: 'loading' | 'ready' | 'offline'
  mode?: 'google' | 'preview' | 'simulated'
  redirectTo?: string | null
  /** The Gmail account that actually sends (the account that approved the server's Google token). */
  account?: string | null
  fromAddress?: string | null
}

const OFFLINE = 'The mail server is not running. Start it with `pnpm dev` in the project folder.'

async function post(path: string, partId: string): Promise<MailResponse> {
  let response: Response
  try {
    response = await fetch(path, { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ partId }) })
  } catch {
    throw new Error(OFFLINE)
  }
  const body = await response.json().catch(() => null)
  if (!response.ok) throw new Error(body?.error ?? (response.status >= 500 ? OFFLINE : `Mail request failed (${response.status}).`))
  return body as MailResponse
}

export async function sendRfqMail(part: Part, _vendors: Vendor[], _sender: DemoUser): Promise<MailResponse> {
  return post('/api/mail/rfq', part.id)
}

// The server numbers the purchase order and reads price and delivery from the saved quotation.
export async function sendOrderMail(part: Part): Promise<MailResponse> {
  return post('/api/mail/order', part.id)
}

/** `onlyPartIds` sends just those parts (a direct bulk order); otherwise every ready part on the machine. */
export async function sendBatchMail(kind: 'rfq' | 'order', machineCode: string, requestId: string, excludedPartIds: string[], onlyPartIds?: string[]): Promise<BatchMailResponse> {
  const response = await fetch(`/api/mail/${kind}/batch`, { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ machineCode, requestId, excludedPartIds, ...(onlyPartIds?.length ? { onlyPartIds } : {}) }), signal: AbortSignal.timeout(60_000) })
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
export function useMailStatus(): MailStatus {
  const [status, setStatus] = useState<MailStatus>({ state: 'loading' })
  useEffect(() => {
    let live = true
    let retry: number | undefined
    const check = () => fetch('/api/mail/status')
      .then((response) => response.ok ? response.json() : Promise.reject(new Error('offline')))
      .then((body) => { if (live) setStatus({ state: 'ready', mode: body.mode, redirectTo: body.redirectTo, account: body.account, fromAddress: body.fromAddress }) })
      .catch(() => {
        if (!live) return
        setStatus({ state: 'offline' })
        retry = window.setTimeout(check, OFFLINE_RETRY_MS)
      })
    check()
    return () => { live = false; window.clearTimeout(retry) }
  }, [])
  return status
}

export const MAIL_OFFLINE_REASON = 'Mail server offline: run `pnpm dev` in the project folder'

/** Why a send button is disabled, or undefined when it can send. Checked in order of what to fix first. */
export function sendBlocker(status: MailStatus, ...checks: [blocked: boolean, reason: string][]): string | undefined {
  if (status.state === 'offline') return MAIL_OFFLINE_REASON
  if (status.state === 'loading') return 'Checking the mail server…'
  return checks.find(([blocked]) => blocked)?.[1]
}

/** A short badge when emails would not reach vendors as usual; nothing while sending normally. */
export function mailNotice(status: MailStatus): { tone: 'red' | 'amber'; text: string } | null {
  if (status.state === 'offline') return { tone: 'red', text: MAIL_OFFLINE_REASON }
  if (status.state !== 'ready') return null
  if (status.mode === 'simulated') return { tone: 'amber', text: 'Simulated sends: nothing is delivered' }
  if (status.mode === 'preview') return { tone: 'amber', text: 'Preview mode: emails are not delivered' }
  return status.redirectTo ? { tone: 'amber', text: `Test mode: every email goes to ${status.redirectTo}` } : null
}

/** Shown next to the send controls while the server's test redirect is on, so nobody mistakes test sends for real ones. */
export const testModeText = (status: MailStatus) => status.state === 'ready' && status.redirectTo && status.mode !== 'simulated' ? `Test mode: every email goes to ${status.redirectTo}` : null
