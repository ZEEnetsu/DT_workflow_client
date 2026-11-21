import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod'
import { z } from 'zod'
import type { IdentityService } from '../application/identity-service.js'
import { requestInfo, requireAuth, SESSION_COOKIE, sessionCookieOptions } from './auth-plugin.js'
import { deviceProofSchema, emailInput, errorSchema, noContent, profileSchema, roleSchema } from './schemas.js'

/** Sign in, sign out, current user and own password. Mounted at /api/auth. */
export const authRoutes: FastifyPluginAsyncZod<{ identity: IdentityService; cookieSecure: boolean }> = async (app, { identity, cookieSecure }) => {
  app.post('/login', {
    schema: {
      tags: ['auth'],
      summary: 'Sign in with login ID, password and the device proof; sets the session cookie',
      body: z.object({ loginId: z.string().min(1).max(64), password: z.string().min(1).max(256), device: deviceProofSchema.optional() }),
      response: { 200: profileSchema, 401: errorSchema, 403: errorSchema, 423: errorSchema },
    },
    // Slows password guessing per IP; accounts also lock after repeated failures.
    config: { rateLimit: { max: 10, timeWindow: '1 minute' } },
  }, async (request, reply) => {
    const { token, expiresAt, auth } = await identity.login(request.body.loginId, request.body.password, requestInfo(request), request.body.device)
    reply.setCookie(SESSION_COOKIE, token, { ...sessionCookieOptions(cookieSecure), expires: expiresAt })
    return identity.profile(auth)
  })

  app.post('/logout', {
    schema: { tags: ['auth'], summary: 'Sign out and end this session', response: { 204: noContent } },
  }, async (request, reply) => {
    if (request.auth) await identity.logout(request.auth, requestInfo(request))
    reply.clearCookie(SESSION_COOKIE, sessionCookieOptions(cookieSecure))
    return reply.status(204).send(null)
  })

  app.get('/me', {
    schema: { tags: ['auth'], summary: 'The signed-in user, permissions and dashboards', response: { 200: profileSchema, 401: errorSchema } },
  }, async (request) => identity.profile(requireAuth(request)))

  app.put('/active-role', {
    schema: { tags: ['auth'], summary: 'Switch a Director session to a business workspace', body: z.object({ role: roleSchema }).strict(), response: { 200: profileSchema, 400: errorSchema, 401: errorSchema, 403: errorSchema } },
  }, async (request) => identity.switchRole(requireAuth(request), request.body.role, requestInfo(request)))

  app.post('/password', {
    schema: {
      tags: ['auth'],
      summary: 'Change your own password; signs out your other sessions',
      body: z.object({ currentPassword: z.string().min(1).max(256), newPassword: z.string().min(1).max(256) }),
      response: { 204: noContent, 400: errorSchema, 401: errorSchema },
    },
  }, async (request, reply) => {
    await identity.changePassword(requireAuth(request), request.body.currentPassword, request.body.newPassword, requestInfo(request))
    return reply.status(204).send(null)
  })

  app.put('/me/email', {
    schema: {
      tags: ['auth'],
      summary: 'Set or clear your own email for the daily reminder digest',
      body: z.object({ email: emailInput }),
      response: { 200: profileSchema, 400: errorSchema, 401: errorSchema },
    },
  }, async (request) => identity.changeEmail(requireAuth(request), request.body.email, requestInfo(request)))
}
