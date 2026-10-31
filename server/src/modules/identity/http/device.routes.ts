import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod'
import { z } from 'zod'
import type { IdentityService } from '../application/identity-service.js'
import { REQUESTER_NAME_MAX, REQUESTER_NOTE_MAX } from '../domain/device.js'
import { requestInfo, requireAuth } from './auth-plugin.js'
import { deviceProofSchema, deviceStateSchema, errorSchema } from './schemas.js'

/**
 * The browser's own device checks. Mounted at /api/device; challenge, hello and request work before sign-in (the
 * request screen), prove needs a session. Every proof spends a single-use nonce from /challenge.
 */
export const deviceRoutes: FastifyPluginAsyncZod<{ identity: IdentityService }> = async (app, { identity }) => {
  app.get('/challenge', {
    schema: { tags: ['device'], summary: 'A single-use nonce for the next device proof', response: { 200: z.object({ nonce: z.string(), expiresAt: z.string() }) } },
    config: { rateLimit: { max: 60, timeWindow: '1 minute' } },
  }, async (_request, reply) => {
    reply.header('Cache-Control', 'no-store')
    return identity.devices.challenge()
  })

  app.post('/hello', {
    schema: { tags: ['device'], summary: 'Whether this browser is an approved device, and the lock mode', body: deviceProofSchema, response: { 200: deviceStateSchema, 401: errorSchema } },
    config: { rateLimit: { max: 30, timeWindow: '1 minute' } },
  }, async (request) => identity.devices.hello(request.body, requestInfo(request)))

  app.post('/request', {
    schema: {
      tags: ['device'], summary: 'Ask the Developer to approve this browser; returns the code to read out',
      body: z.object({ device: deviceProofSchema, name: z.string().max(REQUESTER_NAME_MAX * 2), note: z.string().max(REQUESTER_NOTE_MAX * 2).optional() }),
      response: { 200: deviceStateSchema, 400: errorSchema, 401: errorSchema, 403: errorSchema, 409: errorSchema },
    },
    config: { rateLimit: { max: 5, timeWindow: '1 minute' } },
  }, async (request) => identity.devices.request(request.body.device, { name: request.body.name, note: request.body.note }, requestInfo(request)))

  app.post('/prove', {
    schema: { tags: ['device'], summary: 'Silent re-check of the signed-in device', body: deviceProofSchema, response: { 200: deviceStateSchema, 401: errorSchema } },
    config: { rateLimit: { max: 30, timeWindow: '1 minute' } },
  }, async (request) => identity.devices.prove(requireAuth(request), request.body, requestInfo(request)))
}
