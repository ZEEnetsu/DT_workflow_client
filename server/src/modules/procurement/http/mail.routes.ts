import type { FastifyPluginAsync, FastifyRequest } from 'fastify'
import { MAX_DRAWING_BYTES, readAttachment } from '../../../shared/http/attachment-upload.js'
import { requirePermission } from '../../identity/http/auth-plugin.js'
import type { Permission } from '../../identity/domain/access.js'
import { invalidRequest, orderSchema, parsePayload, rfqSchema, sendOrderEmail, sendRfqEmails, type MailDeps, type Uploads } from '../application/send-mail.js'

export const MAX_FILE_BYTES = 25 * 1024 * 1024
const accepted: Record<string, RegExp> = { drawing: /\.pdf$/i, step: /\.(step|stp)$/i }

export interface MailRoutesOptions {
  deps: MailDeps
  fromName: string
  /** Until the app has a login screen this stays false and the routes are open, as agreed. */
  requiresAuth: boolean
}

// Reads the multipart form: a JSON `payload` field plus the `drawing` (PDF) and optional `step` files.
async function readMailForm(request: FastifyRequest): Promise<{ payload: unknown; uploads: Uploads }> {
  if (!request.isMultipart()) throw invalidRequest('Send the request as multipart/form-data.')
  const uploads: Uploads = {}
  let payload: unknown
  for await (const part of request.parts({ limits: { fileSize: MAX_DRAWING_BYTES, files: 2 } })) {
    if (part.type === 'file') {
      const pattern = accepted[part.fieldname]
      if (!pattern) throw invalidRequest(`Unexpected file field "${part.fieldname}".`)
      if (!pattern.test(part.filename)) throw invalidRequest(part.fieldname === 'drawing' ? 'The drawing must be a .pdf file.' : 'The 3D model must be a .step or .stp file.')
      uploads[part.fieldname as keyof Uploads] = await readAttachment(part)
    } else if (part.fieldname === 'payload') {
      payload = part.value
    }
  }
  return { payload, uploads }
}

/** RFQ and purchase-order emails. Mounted at /api/mail. */
export const mailRoutes: FastifyPluginAsync<MailRoutesOptions> = async (app, { deps, fromName, requiresAuth }) => {
  const guard = (permission: Permission) => requiresAuth ? { preHandler: requirePermission(permission) } : {}

  app.get('/status', { schema: { tags: ['mail'], summary: 'Mail mode (preview or Gmail) and test redirect' } }, async () => ({
    mode: deps.mode, from: fromName, redirectTo: deps.redirectTo ?? null, fromAddress: deps.fromAddress ?? null, account: await deps.sender?.() ?? null, ready: true, requiresAuth,
  }))

  app.post('/rfq', {
    ...guard('rfq:send'),
    schema: { tags: ['mail'], summary: 'Email a request for quotation to up to five vendors (multipart: payload, drawing). A STEP upload is ignored; it is sent with the purchase order.', consumes: ['multipart/form-data'] },
  }, async (request) => {
    const { payload, uploads } = await readMailForm(request)
    return sendRfqEmails(deps, parsePayload(rfqSchema, payload), uploads)
  })

  app.post('/order', {
    ...guard('orders:send'),
    schema: { tags: ['mail'], summary: 'Email a purchase order to the winning vendor (multipart: payload, drawing, step)', consumes: ['multipart/form-data'] },
  }, async (request) => {
    const { payload, uploads } = await readMailForm(request)
    return sendOrderEmail(deps, parsePayload(orderSchema, payload), uploads)
  })
}
