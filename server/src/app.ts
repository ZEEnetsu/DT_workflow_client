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
import { secureMailRoutes } from './modules/workflow/http/secure-mail.routes.js'
import { adminUsersRoutes } from './modules/identity/http/admin-users.routes.js'
import { authPlugin, SESSION_COOKIE } from './modules/identity/http/auth-plugin.js'
import { authRoutes } from './modules/identity/http/auth.routes.js'
import type { MailDeps } from './modules/procurement/application/send-mail.js'
import { MAX_FILE_BYTES, mailRoutes } from './modules/procurement/http/mail.routes.js'

export interface AppDeps {
  config: Config
  mail: MailDeps
  /** Null when no database is configured: account routes answer 503 and mail still works. */
  identity: IdentityService | null
  pool?: pg.Pool | null
  logger?: FastifyServerOptions['logger']
}

/** Composition root: shared plugins, then each module's routes. */
export async function buildApp({ config, mail, identity, pool, logger = false }: AppDeps) {
  const app = Fastify({ logger }).withTypeProvider<ZodTypeProvider>()
  app.setValidatorCompiler(validatorCompiler)
  app.setSerializerCompiler(serializerCompiler)
  registerErrorHandler(app)

  await app.register(cookie)
  await app.register(multipart, { limits: { fileSize: MAX_FILE_BYTES, files: 2 } })
  await app.register(rateLimit, { global: false })
  await app.register(swagger, {
    openapi: {
      info: { title: 'Denso Tech workflow API', version: '0.1.0', description: 'Sign in with POST /api/auth/login; the session cookie authorises the other calls.' },
      tags: [
        { name: 'auth', description: 'Sign-in, session and own account' },
        { name: 'admin', description: 'User and role management (Admin)' },
        { name: 'mail', description: 'RFQ and purchase-order emails (PPC)' },
      ],
      components: { securitySchemes: { session: { type: 'apiKey', in: 'cookie', name: SESSION_COOKIE } } },
      security: [{ session: [] }],
    },
    transform: jsonSchemaTransform,
  })
  await app.register(swaggerUi, { routePrefix: '/api/docs' })
  app.get('/api/openapi.json', { schema: { hide: true } }, async () => app.swagger())

  // ---- identity: who you are and what you may do ----
  await app.register(authPlugin, { identity, cookieSecure: config.identity.cookieSecure, allowedOrigins: config.identity.allowedOrigins })
  if (identity) {
    await app.register(authRoutes, { prefix: '/api/auth', identity, cookieSecure: config.identity.cookieSecure })
    await app.register(adminUsersRoutes, { prefix: '/api/admin', identity })
  } else {
    const unavailable = async () => { throw new DomainError('unavailable', 'Accounts need a database: set DATABASE_URL in server/.env, then run pnpm db:create, db:migrate and db:seed.') }
    app.all('/api/auth/*', { schema: { hide: true } }, unavailable)
    app.all('/api/admin/*', { schema: { hide: true } }, unavailable)
  }

  // ---- procurement: RFQ and order emails ----
  if (pool && identity) await app.register(secureMailRoutes, { prefix: '/api/mail', pool, deps: mail, fromName: config.mail.fromName })
  else await app.register(mailRoutes, { prefix: '/api/mail', deps: mail, fromName: config.mail.fromName, requiresAuth: identity ? config.mail.requiresAuth : true })
  if (pool && identity) {
    await app.register(workflowRoutes, { prefix: '/api', pool })
    await app.register(projectRoutes, { prefix: '/api', pool })
  }

  return app
}
