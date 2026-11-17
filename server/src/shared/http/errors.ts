import type { FastifyError, FastifyInstance } from 'fastify'
import { hasZodFastifySchemaValidationErrors } from 'fastify-type-provider-zod'
import { ZodError } from 'zod'
import { DomainError, STATUS_BY_CODE } from '../domain/errors.js'

/** Every error leaves as `{ error, code }` JSON; only unexpected failures hide their details. */
export function registerErrorHandler(app: FastifyInstance) {
  app.setErrorHandler((error: FastifyError, request, reply) => {
    if (error instanceof DomainError) return reply.status(STATUS_BY_CODE[error.code]).send({ error: error.message, code: error.code })
    if (error instanceof ZodError) return reply.status(400).send({ error: `Invalid request: ${error.issues.map((issue) => `${issue.path.join('.') || 'body'} ${issue.message}`).join('; ')}`, code: 'invalid' })
    if (hasZodFastifySchemaValidationErrors(error)) {
      const issues = error.validation.map((issue) => ({ path: issue.instancePath || '/', message: issue.message ?? 'Invalid value' }))
      return reply.status(400).send({ error: `Invalid request: ${issues.map((issue) => `${issue.path} ${issue.message}`).join('; ')}`, code: 'invalid', issues })
    }
    if (error.code === 'FST_REQ_FILE_TOO_LARGE') return reply.status(400).send({ error: 'Files must be 25 MB or smaller.', code: 'invalid' })
    if (error.statusCode === 429) return reply.status(429).send({ error: 'Too many attempts. Wait a minute and try again.', code: 'rate_limited' })
    if (error.statusCode && error.statusCode < 500) return reply.status(error.statusCode).send({ error: error.message, code: 'invalid' })
    request.log.error(error)
    return reply.status(500).send({ error: 'Something went wrong on the server.', code: 'internal' })
  })
  app.setNotFoundHandler((_request, reply) => reply.status(404).send({ error: 'Not found.', code: 'not_found' }))
}
