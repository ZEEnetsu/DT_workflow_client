import type { FastifyReply, FastifyRequest } from 'fastify'
import fp from 'fastify-plugin'
import { DomainError } from '../../../shared/domain/errors.js'
import type { AuthContext, IdentityService, RequestInfo } from '../application/identity-service.js'
import type { Permission } from '../domain/access.js'

declare module 'fastify' {
  interface FastifyRequest {
    /** The signed-in user, or null. Set for every request from the session cookie. */
    auth: AuthContext | null
  }
}

export const SESSION_COOKIE = 'dt_session'
const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS'])
/** Sent by the client on polls from a hidden tab (lower-case: Node's header names). */
export const BACKGROUND_HEADER = 'x-background'

export interface AuthPluginOptions {
  identity: IdentityService | null
  cookieSecure: boolean
  allowedOrigins: string[]
}

export const sessionCookieOptions = (cookieSecure: boolean) => ({ path: '/', httpOnly: true, sameSite: 'lax' as const, secure: cookieSecure })

export const requestInfo = (request: FastifyRequest): RequestInfo => ({ ip: request.ip, userAgent: request.headers['user-agent'] ?? null })

/**
 * Resolves the session cookie on every request. State-changing requests that carry the cookie
 * must come from an allowed browser origin (cross-site request forgery protection on top of SameSite=Lax).
 */
export const authPlugin = fp<AuthPluginOptions>(async (app, options) => {
  app.decorateRequest('auth', null)
  app.addHook('onRequest', async (request: FastifyRequest, reply: FastifyReply) => {
    request.auth = null
    const token = request.cookies[SESSION_COOKIE]
    const origin = request.headers.origin?.replace(/\/$/, '')
    if (!SAFE_METHODS.has(request.method) && ((origin && !options.allowedOrigins.includes(origin)) || (token && !origin))) {
      throw new DomainError('forbidden', 'Request origin is not allowed.')
    }
    if (!token) return
    if (!options.identity) return
    // A read the browser makes on its own from a hidden tab (the notification poll) must not keep the session alive.
    // The header can only give up renewal, never extend anything.
    const background = SAFE_METHODS.has(request.method) && request.headers[BACKGROUND_HEADER] === '1'
    const result = await options.identity.authenticate(token, { renew: !background })
    if (!result) {
      reply.clearCookie(SESSION_COOKIE, sessionCookieOptions(options.cookieSecure))
      return
    }
    request.auth = result.auth
    if (result.renewedUntil) reply.setCookie(SESSION_COOKIE, token, { ...sessionCookieOptions(options.cookieSecure), expires: result.renewedUntil })
  })
}, { name: 'identity-auth', dependencies: ['@fastify/cookie'] })

export function requireAuth(request: FastifyRequest): AuthContext {
  if (!request.auth) throw new DomainError('unauthenticated', 'Sign in first.')
  return request.auth
}

/** Route guard: 401 when signed out, 403 naming the missing permission. Other modules use this to protect their routes. */
export const requirePermission = (permission: Permission) => async (request: FastifyRequest) => {
  const auth = requireAuth(request)
  if (!auth.permissions.includes(permission)) throw new DomainError('forbidden', `Missing permission: ${permission}.`)
}

/** Route guard for routes several roles share: any one of the permissions will do. */
export const requireAny = (...permissions: Permission[]) => async (request: FastifyRequest) => {
  const auth = requireAuth(request)
  if (!permissions.some((permission) => auth.permissions.includes(permission))) throw new DomainError('forbidden', `Missing permission: ${permissions.join(' or ')}.`)
}
