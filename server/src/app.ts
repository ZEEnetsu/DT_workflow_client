import path from 'node:path'
import express, { type ErrorRequestHandler, type Request } from 'express'
import multer from 'multer'
import type { Config } from './config.js'
import { orderSchema, parsePayload, RequestError, rfqSchema, sendOrderEmail, sendRfqEmails, type MailDeps, type Uploads } from './mail/service.js'

const MAX_FILE_BYTES = 25 * 1024 * 1024
const accepted: Record<string, RegExp> = { drawing: /\.pdf$/i, step: /\.(step|stp)$/i }

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_FILE_BYTES, files: 2 },
  fileFilter: (_request, file, done) => {
    if (accepted[file.fieldname]?.test(file.originalname)) done(null, true)
    else done(new RequestError(file.fieldname === 'drawing' ? 'The drawing must be a .pdf file.' : file.fieldname === 'step' ? 'The 3D model must be a .step or .stp file.' : `Unexpected file field "${file.fieldname}".`))
  },
}).fields([{ name: 'drawing', maxCount: 1 }, { name: 'step', maxCount: 1 }])

function uploadsOf(request: Request): Uploads {
  const files = (request.files ?? {}) as Record<string, Express.Multer.File[]>
  return { drawing: files.drawing?.[0]?.buffer, step: files.step?.[0]?.buffer }
}

export function createApp(deps: MailDeps, config: Pick<Config, 'fromName' | 'outboxDir'>) {
  const app = express()
  app.disable('x-powered-by')

  app.get('/api/mail/status', (_request, response) => {
    response.json({ mode: deps.mode, from: config.fromName, redirectTo: deps.redirectTo ?? null, ready: true })
  })

  app.post('/api/mail/rfq', upload, async (request, response) => {
    const input = parsePayload(rfqSchema, request.body?.payload)
    response.json(await sendRfqEmails(deps, input, uploadsOf(request)))
  })

  app.post('/api/mail/order', upload, async (request, response) => {
    const input = parsePayload(orderSchema, request.body?.payload)
    response.json(await sendOrderEmail(deps, input, uploadsOf(request)))
  })

  // Preview mode serves stored drawings so links in preview emails open locally.
  if (deps.mode === 'preview') app.use('/preview-files', express.static(path.join(config.outboxDir, 'files'), { fallthrough: false, index: false }))

  const handleError: ErrorRequestHandler = (error, _request, response, _next) => {
    if (error instanceof RequestError) return void response.status(400).json({ error: error.message })
    if (error instanceof multer.MulterError) {
      return void response.status(400).json({ error: error.code === 'LIMIT_FILE_SIZE' ? 'Files must be 25 MB or smaller.' : error.message })
    }
    if ((error as { status?: number }).status === 404) return void response.status(404).json({ error: 'Not found.' })
    console.error(error)
    response.status(502).json({ error: error instanceof Error ? error.message : 'The mail service failed.' })
  }
  app.use(handleError)
  return app
}
