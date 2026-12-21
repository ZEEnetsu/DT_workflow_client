import cookie from '@fastify/cookie'
import multipart from '@fastify/multipart'
import rateLimit from '@fastify/rate-limit'
import swagger from '@fastify/swagger'
import swaggerUi from '@fastify/swagger-ui'
import Fastify, { type FastifyServerOptions } from 'fastify'
import { jsonSchemaTransform, serializerCompiler, validatorCompiler, type ZodTypeProvider } from 'fastify-type-provider-zod'
import type { Config } from './config.js'
import { DomainError } from './shared/domain/errors.js'
import { registerErrorHandler } from './shared/http/errors.js'
import type { IdentityService } from './modules/identity/application/identity-service.js'
import type pg from 'pg'
import { projectRoutes } from './modules/workflow/http/projects.routes.js'
import { workflowRoutes } from './modules/workflow/http/routes.js'
import { vendorRoutes } from './modules/workflow/http/vendor.routes.js'
import { machinistRoutes } from './modules/workflow/http/machinist.routes.js'
import { employeeRoutes } from './modules/workflow/http/employee.routes.js'
import { machinePlanRoutes } from './modules/workflow/http/machine-plan.routes.js'
import { shopFloorRoutes } from './modules/workflow/http/shop-floor.routes.js'
import { qualityRoutes } from './modules/workflow/http/quality.routes.js'
import { assemblyRoutes } from './modules/workflow/http/assembly.routes.js'
import { cancellationRoutes } from './modules/workflow/http/cancellation.routes.js'
import { revisionRoutes } from './modules/workflow/http/revision.routes.js'
import { exportRoutes } from './modules/workflow/http/export.routes.js'
import { notificationRoutes } from './modules/notifications/http/routes.js'
import { secureMailRoutes } from './modules/workflow/http/secure-mail.routes.js'
import { stdRoutes } from './modules/workflow/http/std.routes.js'
import { developerRoutes } from './modules/identity/http/developer.routes.js'
import { deviceRoutes } from './modules/identity/http/device.routes.js'
import { authPlugin, SESSION_COOKIE } from './modules/identity/http/auth-plugin.js'
import { authRoutes } from './modules/identity/http/auth.routes.js'
import type { MailDeps, PurchaseMailDeps } from './modules/procurement/application/send-mail.js'
import { MAX_FILE_BYTES, mailRoutes } from './modules/procurement/http/mail.routes.js'
import { createPdfPages, type PdfPages } from './modules/workflow/infrastructure/pdf-pages.js'
import { withoutPdfDownloads } from './modules/workflow/application/pdf-access.js'
import { employeeDirectory } from './modules/workflow/application/employee-directory.js'

export interface AppDeps {
  config: Config
  mail: MailDeps
  purchaseMail: PurchaseMailDeps
  /** Null when no database is configured: account routes answer 503 and mail still works. */
  identity: IdentityService | null
  pool?: pg.Pool | null
  logger?: FastifyServerOptions['logger']
  pdfPages?: PdfPages
}

/** Composition root: shared plugins, then each module's routes. */
export async function buildApp({ config, mail, purchaseMail, identity, pool, logger = false, pdfPages = createPdfPages() }: AppDeps) {
  const app = Fastify({ logger, trustProxy: config.trustProxy }).withTypeProvider<ZodTypeProvider>()
  app.setValidatorCompiler(validatorCompiler)
  app.setSerializerCompiler(serializerCompiler)
  registerErrorHandler(app)

  await app.register(cookie)
  await app.register(multipart, { limits: { fileSize: MAX_FILE_BYTES, files: 3 } })
  await app.register(rateLimit, { global: false })
  await app.register(swagger, {
    openapi: {
      info: { title: 'Denso Tech workflow API', version: '0.1.0', description: 'Sign in with POST /api/auth/login; the session cookie authorises the other calls.' },
      tags: [
        { name: 'auth', description: 'Sign-in, session and own account' },
        { name: 'developer', description: 'Accounts, devices, sign-in rules, security settings and log (Developer)' },
        { name: 'device', description: 'Device checks a browser makes about itself' },
        { name: 'mail', description: 'RFQ and purchase-order emails (PPC)' },
      ],
      components: { securitySchemes: { session: { type: 'apiKey', in: 'cookie', name: SESSION_COOKIE } } },
      security: [{ session: [] }],
    },
    transform: jsonSchemaTransform,
  })
  if (config.apiDocsEnabled) {
    await app.register(swaggerUi, { routePrefix: '/api/docs' })
    app.get('/api/openapi.json', { schema: { hide: true } }, async () => app.swagger())
  }
  app.get('/api/health/live', { schema: { hide: true } }, async () => ({ status: 'ok' }))
  app.get('/api/health/ready', { schema: { hide: true } }, async (_, reply) => {
    reply.header('Cache-Control', 'no-store')
    if (!pool || !identity) return reply.status(503).send({ status: 'unavailable' })
    try {
      const query = {
        text: "select to_regclass('public.users') is not null and to_regclass('public.workflow_state') is not null and to_regclass('public.workflow_mail_dispatches') is not null as ready",
        query_timeout: 3000,
      }
      const result = await pool.query<{ ready: boolean }>(query)
      if (!result.rows[0]?.ready) return reply.status(503).send({ status: 'unavailable' })
      return { status: 'ok' }
    } catch { return reply.status(503).send({ status: 'unavailable' }) }
  })

  // ---- identity: who you are and what you may do ----
  await app.register(authPlugin, { identity, cookieSecure: config.identity.cookieSecure, allowedOrigins: config.identity.allowedOrigins, allowLoopbackOrigins: config.identity.allowLoopbackOrigins })
  // All read/write/mail responses use the same policy, including retries and error responses.
  app.addHook('onSend', async (request, reply, payload) => {
    const route = request.routeOptions.url ?? ''
    if (request.auth && !request.auth.permissions.includes('drawings:download') &&
      (route === '/api/workspace' || route === '/api/parts/batch' || route.startsWith('/api/mail/') || route.startsWith('/api/quality/') || route.startsWith('/api/assembly/')) &&
      typeof payload === 'string' && String(reply.getHeader('content-type')).includes('application/json')) {
      return JSON.stringify(withoutPdfDownloads(JSON.parse(payload), request.auth))
    }
    return payload
  })
  // Staff logins follow their employee records, which the workflow keeps.
  if (identity && pool) identity.useEmployees(employeeDirectory(pool))
  if (identity) {
    await app.register(authRoutes, { prefix: '/api/auth', identity, cookieSecure: config.identity.cookieSecure })
    await app.register(deviceRoutes, { prefix: '/api/device', identity })
    await app.register(developerRoutes, { prefix: '/api/developer', identity })
  } else {
    const unavailable = async () => { throw new DomainError('unavailable', 'Accounts need a database: set DATABASE_URL in server/.env, then run pnpm db:create, db:migrate and db:seed.') }
    app.all('/api/auth/*', { schema: { hide: true } }, unavailable)
    app.all('/api/device/*', { schema: { hide: true } }, unavailable)
    app.all('/api/developer/*', { schema: { hide: true } }, unavailable)
  }

  // ---- procurement: RFQ and order emails ----
  if (pool && identity) await app.register(secureMailRoutes, { prefix: '/api/mail', pool, deps: mail, fromName: config.mail.fromName })
  else await app.register(mailRoutes, { prefix: '/api/mail', deps: mail, fromName: config.mail.fromName, requiresAuth: identity ? config.mail.requiresAuth : true })
  if (pool && identity) {
    await app.register(workflowRoutes, { prefix: '/api', pool, pdfPages })
    await app.register(stdRoutes, { prefix: '/api', pool, identity, deps: purchaseMail })
    await app.register(vendorRoutes, { prefix: '/api', pool })
    await app.register(machinistRoutes, { prefix: '/api', pool })
    await app.register(employeeRoutes, { prefix: '/api', pool, identity })
    await app.register(machinePlanRoutes, { prefix: '/api', pool })
    await app.register(shopFloorRoutes, { prefix: '/api', pool })
    await app.register(projectRoutes, { prefix: '/api', pool })
    await app.register(qualityRoutes, { prefix: '/api', pool })
    await app.register(assemblyRoutes, { prefix: '/api', pool })
    await app.register(revisionRoutes, { prefix: '/api', pool, deps: mail })
    await app.register(cancellationRoutes, { prefix: '/api', pool, deps: mail })
    await app.register(exportRoutes, { prefix: '/api', pool })
    await app.register(notificationRoutes, { prefix: '/api/notifications', pool })
  }

  return app
}
