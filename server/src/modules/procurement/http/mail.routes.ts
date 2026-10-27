import type { FastifyPluginAsync, FastifyRequest } from 'fastify'
import { MAX_CAD_BYTES, MAX_DRAWING_BYTES, prepareAttachment, readAttachment } from '../../../shared/http/attachment-upload.js'
import { requirePermission } from '../../identity/http/auth-plugin.js'
import type { Permission } from '../../identity/domain/access.js'
import { invalidRequest, orderSchema, parsePayload, rfqSchema, sendOrderEmail, sendRfqEmails, type MailDeps, type Uploads } from '../application/send-mail.js'

export const MAX_FILE_BYTES = 25 * 1024 * 1024
const uploadKinds = { drawing: 'PDF', step: 'STEP', dxf: 'DXF' } as const

export interface MailRoutesOptions {
  deps: MailDeps
  fromName: string
  /** Until the app has a login screen this stays false and the routes are open, as agreed. */
  requiresAuth: boolean
}

// Only direct multipart uploads are prepared here; already-stored workflow attachments keep their bytes.
async function readMailForm(request: FastifyRequest) {
  if (!request.isMultipart()) throw invalidRequest('Send the request as multipart/form-data.')
  const uploads: Uploads = {}
  const names: Partial<Record<keyof typeof uploadKinds, string>> = {}
  let payload: unknown
  for await (const part of request.parts({ limits: { fileSize: Math.max(MAX_DRAWING_BYTES, MAX_CAD_BYTES), files: 3 } })) {
    if (part.type === 'file') {
      if (!Object.hasOwn(uploadKinds, part.fieldname)) throw invalidRequest(`Unexpected file field "${part.fieldname}".`)
      const field = part.fieldname as keyof typeof uploadKinds
      if (uploads[field]) throw invalidRequest(`Send only one ${field} file.`)
      const name = part.filename.normalize('NFC').trim()
      const buffer = await readAttachment(part, field === 'drawing' ? MAX_DRAWING_BYTES : MAX_CAD_BYTES)
      const prepared = await prepareAttachment(uploadKinds[field], name, buffer)
      uploads[field] = prepared.data
      if (field === 'drawing') uploads.drawingSizes = { originalBytes: prepared.originalBytes ?? buffer.length, storedBytes: prepared.storedBytes ?? prepared.data.length }
      names[field] = name
    } else if (part.fieldname === 'payload') {
      payload = part.value
    }
  }
  return { payload, uploads, names }
}

function checkUploadNames(files: { drawing: { name: string }; step?: { name: string }; dxf?: { name: string } }, names: Partial<Record<keyof typeof uploadKinds, string>>) {
  for (const [field, name] of Object.entries(names) as [keyof typeof uploadKinds, string][]) {
    if (files[field]?.name.normalize('NFC').trim() !== name) throw invalidRequest(`The ${field} filename must match its uploaded file.`)
  }
}

/** RFQ and purchase-order emails. Mounted at /api/mail. */
export const mailRoutes: FastifyPluginAsync<MailRoutesOptions> = async (app, { deps, fromName, requiresAuth }) => {
  const guard = (permission: Permission) => requiresAuth ? { preHandler: requirePermission(permission) } : {}

  app.get('/status', { schema: { tags: ['mail'], summary: 'Mail mode (preview or Gmail) and test redirect' } }, async () => ({
    mode: deps.mode, from: fromName, redirectTo: deps.redirectTo ?? null, fromAddress: deps.fromAddress ?? null, account: await deps.sender?.() ?? null, ready: true, requiresAuth,
  }))

  app.post('/rfq', {
    ...guard('rfq:send'),
    schema: { tags: ['mail'], summary: 'Email a request for quotation to up to five vendors (multipart: payload, drawing). CAD uploads are validated but only sent with the purchase order.', consumes: ['multipart/form-data'] },
  }, async (request) => {
    const { payload, uploads, names } = await readMailForm(request)
    const input = parsePayload(rfqSchema, payload)
    checkUploadNames(input.files, names)
    return sendRfqEmails(deps, input, uploads)
  })

  app.post('/order', {
    ...guard('orders:send'),
    schema: { tags: ['mail'], summary: 'Email a purchase order to the winning vendor (multipart: payload, drawing, optional step and dxf)', consumes: ['multipart/form-data'] },
  }, async (request) => {
    const { payload, uploads, names } = await readMailForm(request)
    const input = parsePayload(orderSchema, payload)
    checkUploadNames(input.files, names)
    return sendOrderEmail(deps, input, uploads)
  })
}
