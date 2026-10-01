import { useEffect, useState } from 'react'
import { attachmentBlob } from './storage'
import type { Attachment, DemoUser, MailResponse, Part, Vendor } from '../domain/types'

export interface MailStatus {
  state: 'loading' | 'ready' | 'offline'
  mode?: 'google' | 'preview'
  redirectTo?: string | null
}

const OFFLINE = 'The mail server is not running. Start it with `pnpm dev` in the server folder.'

async function post(path: string, form: FormData): Promise<MailResponse> {
  let response: Response
  try {
    response = await fetch(path, { method: 'POST', body: form })
  } catch {
    throw new Error(OFFLINE)
  }
  const body = await response.json().catch(() => null)
  if (!response.ok) throw new Error(body?.error ?? (response.status >= 500 ? OFFLINE : `Mail request failed (${response.status}).`))
  return body as MailResponse
}

// Sends the files themselves as well as any stored Drive id, so the server can re-upload a missing copy.
async function mailForm(part: Part, sender: DemoUser, extra: Record<string, unknown>): Promise<FormData> {
  if (!part.drawing) throw new Error('The PDF drawing is required.')
  const form = new FormData()
  const fileRef = (attachment: Attachment) => ({ name: attachment.name, fileId: attachment.driveFileId })
  form.append('payload', JSON.stringify({
    part: {
      machineCode: part.machineCode, partNo: part.partNo, partName: part.partName, assemblyName: part.assemblyName,
      quantity: part.quantity, material: part.material, hardening: part.hardening, surfaceTreatment: part.surfaceTreatment,
    },
    files: { drawing: fileRef(part.drawing), step: part.step && fileRef(part.step) },
    sender: { name: sender.name, role: sender.role },
    ...extra,
  }))
  form.append('drawing', await attachmentBlob(part.drawing), part.drawing.name)
  if (part.step) form.append('step', await attachmentBlob(part.step), part.step.name)
  return form
}

const recipient = (vendor: Vendor) => ({ vendorCode: vendor.code, name: vendor.name, email: vendor.email })

export async function sendRfqMail(part: Part, vendors: Vendor[], sender: DemoUser): Promise<MailResponse> {
  return post('/api/mail/rfq', await mailForm(part, sender, { recipients: vendors.map(recipient) }))
}

export async function sendOrderMail(part: Part, vendor: Vendor, sender: DemoUser, order: { poNumber: string; price: string; expectedDate: string }): Promise<MailResponse> {
  return post('/api/mail/order', await mailForm(part, sender, { recipient: recipient(vendor), order: { ...order, quantity: part.quantity } }))
}

/** Mail server mode for the page notice; checked once per page visit. */
export function useMailStatus(): MailStatus {
  const [status, setStatus] = useState<MailStatus>({ state: 'loading' })
  useEffect(() => {
    let live = true
    fetch('/api/mail/status')
      .then((response) => response.ok ? response.json() : Promise.reject(new Error('offline')))
      .then((body) => { if (live) setStatus({ state: 'ready', mode: body.mode, redirectTo: body.redirectTo }) })
      .catch(() => { if (live) setStatus({ state: 'offline' }) })
    return () => { live = false }
  }, [])
  return status
}

export function mailStatusText(status: MailStatus): string {
  if (status.state === 'loading') return 'Checking the mail server…'
  if (status.state === 'offline') return 'Mail server offline: start it with `pnpm dev` in the server folder to send emails.'
  const redirect = status.redirectTo ? ` Test switch on: every email goes to ${status.redirectTo}.` : ''
  return status.mode === 'google'
    ? `Emails are sent through Gmail with drawings shared from Google Drive.${redirect}`
    : `Preview mode: emails are saved in server/outbox and not delivered.${redirect}`
}
