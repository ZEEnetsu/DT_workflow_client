import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod'
import { z } from 'zod'
import type { IdentityService } from '../application/identity-service.js'
import { requestInfo, requirePermission } from './auth-plugin.js'
import { emailInput, errorSchema, roleMatrixSchema, roleSchema, userSummarySchema } from './schemas.js'

const userParams = z.object({ id: z.uuid() })
const failures = { 401: errorSchema, 403: errorSchema }

/** Admin user management. Mounted at /api/admin; every route needs users:read or users:manage. */
export const adminUsersRoutes: FastifyPluginAsyncZod<{ identity: IdentityService }> = async (app, { identity }) => {
  app.get('/users', {
    preHandler: requirePermission('users:read'),
    schema: { tags: ['admin'], summary: 'List user accounts', response: { 200: z.array(userSummarySchema), ...failures } },
  }, async () => identity.listUsers())

  app.get('/roles', {
    preHandler: requirePermission('users:read'),
    schema: { tags: ['admin'], summary: 'Roles and the permissions each one grants', response: { 200: roleMatrixSchema, ...failures } },
  }, async () => identity.roleMatrix())

  app.post('/users', {
    preHandler: requirePermission('users:manage'),
    schema: {
      tags: ['admin'],
      summary: 'Create a user; without a password the shared development password is used',
      body: z.object({ loginId: z.string().min(1).max(64), displayName: z.string().min(1).max(80), email: emailInput.optional(), roles: z.array(roleSchema).min(1), password: z.string().max(256).optional() }),
      response: { 201: userSummarySchema, 409: errorSchema, ...failures },
    },
  }, async (request, reply) => reply.status(201).send(await identity.createUser(request.body, requestInfo(request))))

  app.put('/users/:id/roles', {
    preHandler: requirePermission('users:manage'),
    schema: {
      tags: ['admin'], summary: 'Replace a user\'s roles', params: userParams,
      body: z.object({ roles: z.array(roleSchema).min(1) }),
      response: { 200: userSummarySchema, 404: errorSchema, 409: errorSchema, ...failures },
    },
  }, async (request) => identity.setRoles(request.params.id, request.body.roles, requestInfo(request)))

  app.post('/users/:id/reset-password', {
    preHandler: requirePermission('users:manage'),
    schema: {
      tags: ['admin'], summary: 'Reset a password (to the shared default when none is given), unlock, and sign the user out', params: userParams,
      body: z.object({ password: z.string().max(256).optional() }).nullish(),
      response: { 200: userSummarySchema, 404: errorSchema, ...failures },
    },
  }, async (request) => identity.resetPassword(request.params.id, request.body?.password, requestInfo(request)))

  app.put('/users/:id/email', {
    preHandler: requirePermission('users:manage'),
    schema: {
      tags: ['admin'], summary: 'Set or clear a user\'s reminder email', params: userParams,
      body: z.object({ email: emailInput }),
      response: { 200: userSummarySchema, 404: errorSchema, ...failures },
    },
  }, async (request) => identity.setEmail(request.params.id, request.body.email, requestInfo(request)))

  app.put('/users/:id/status', {
    preHandler: requirePermission('users:manage'),
    schema: {
      tags: ['admin'], summary: 'Enable or disable an account; disabling signs the user out', params: userParams,
      body: z.object({ status: z.enum(['active', 'disabled']) }),
      response: { 200: userSummarySchema, 404: errorSchema, 409: errorSchema, ...failures },
    },
  }, async (request) => identity.setStatus(request.params.id, request.body.status, requestInfo(request)))
}
