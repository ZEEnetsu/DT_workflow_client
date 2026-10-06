import type { FastifyPluginAsync } from 'fastify'
import type pg from 'pg'
import { requireAuth, requirePermission } from '../../identity/http/auth-plugin.js'
import { DomainError } from '../../../shared/domain/errors.js'
import { readState } from '../application/state.js'
import { changeProject, viewProject } from '../application/projects.js'

export const projectRoutes: FastifyPluginAsync<{ pool: pg.Pool }> = async (app, { pool }) => {
  app.get('/projects', { preHandler: requirePermission('projects:read') }, async () => {
    const { state } = await readState(pool)
    return { projects: state.machines.map((project) => viewProject(state, project)), history: state.audit.filter((event) => event.role === 'Director') }
  })
  app.get('/projects/:code', { preHandler: requirePermission('projects:read') }, async (request) => { const { state } = await readState(pool); const project = state.machines.find((item) => item.code === (request.params as { code: string }).code); if (!project) throw new DomainError('not_found', 'Project not found.'); return viewProject(state, project) })
  app.post('/projects', { preHandler: requirePermission('projects:write') }, async (request) => changeProject(pool, requireAuth(request), 'create', '', request.body))
  app.patch('/projects/:code', { preHandler: requirePermission('projects:write') }, async (request) => changeProject(pool, requireAuth(request), 'edit', (request.params as { code: string }).code, request.body))
  for (const action of ['publish', 'complete'] as const) app.post(`/projects/:code/${action}`, { preHandler: requirePermission('projects:publish') }, async (request) => changeProject(pool, requireAuth(request), action, (request.params as { code: string }).code, request.body))
}
