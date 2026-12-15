import type { FastifyPluginAsync } from 'fastify'
import type pg from 'pg'
import { requireAuth, requirePermission } from '../../identity/http/auth-plugin.js'
import { DomainError } from '../../../shared/domain/errors.js'
import { readState } from '../application/state.js'
import { changeProject, modelsView, viewProject } from '../application/projects.js'
import { changeMachineCount, machineCountImpact, machinesView } from '../application/machine-count.js'
import { projectAssemblies } from '../application/quality-views.js'
import { partJourney } from '../application/journey-view.js'
import { setPhasePlan } from '../application/phase-plan.js'

export const projectRoutes: FastifyPluginAsync<{ pool: pg.Pool }> = async (app, { pool }) => {
  app.get('/projects', { preHandler: requirePermission('projects:read') }, async () => {
    const { state } = await readState(pool)
    return { projects: state.machines.map((project) => viewProject(state, project)), history: state.audit.filter((event) => event.role === 'Director' && typeof event.employeeId !== 'string' && typeof event.shopMachineId !== 'string') }
  })
  app.get('/projects/:code', { preHandler: requirePermission('projects:read') }, async (request) => { const { state } = await readState(pool); const project = state.machines.find((item) => item.code === (request.params as { code: string }).code); if (!project) throw new DomainError('not_found', 'Project not found.'); return viewProject(state, project) })
  // Per-assembly readiness for the Director (who has no parts:read): piece counts by stage and the build status only.
  app.get('/projects/:code/assemblies', { preHandler: requirePermission('projects:read') }, async (request) => {
    const { state } = await readState(pool)
    const project = state.machines.find((item) => item.code === (request.params as { code: string }).code)
    if (!project) throw new DomainError('not_found', 'Project not found.')
    return projectAssemblies(state, project)
  })
  // Each MFG part's steps from import to Quality OK, and each assembly's build, with when each was reached.
  app.get('/projects/:code/journey', { preHandler: requirePermission('projects:read') }, async (request) => {
    const { state } = await readState(pool)
    const journey = partJourney(state, (request.params as { code: string }).code)
    if (!journey) throw new DomainError('not_found', 'Project not found.')
    return journey
  })
  // The Director's days per phase for this batch (and optionally the default for new batches).
  app.put('/projects/:code/phase-plan', { preHandler: requirePermission('projects:write') }, async (request) => setPhasePlan(pool, requireAuth(request), (request.params as { code: string }).code, request.body))
  // Models with their orders, for the wizard's "existing model" choice and the grouped project list.
  app.get('/models', { preHandler: requirePermission('projects:read') }, async () => { const { state } = await readState(pool); return { models: modelsView(state) } })
  // The machines an order builds: their progress, what a new count would do, and the change itself.
  app.get('/projects/:code/machines', { preHandler: requirePermission('projects:read') }, async (request) => { const { state } = await readState(pool); return machinesView(state, (request.params as { code: string }).code) })
  app.get('/projects/:code/machines/impact', { preHandler: requirePermission('projects:read') }, async (request) => {
    const { state } = await readState(pool)
    return machineCountImpact(state, (request.params as { code: string }).code, Number((request.query as { count?: string }).count))
  })
  app.post('/projects/:code/machines', { preHandler: requirePermission('projects:write') }, async (request) => {
    const code = (request.params as { code: string }).code
    const { order, impact } = await changeMachineCount(pool, requireAuth(request), code, request.body)
    const { state } = await readState(pool)
    return { project: viewProject(state, state.machines.find((item) => item.code === order.code)!), impact }
  })
  app.post('/projects', { preHandler: requirePermission('projects:write') }, async (request) => changeProject(pool, requireAuth(request), 'create', '', request.body))
  app.patch('/projects/:code', { preHandler: requirePermission('projects:write') }, async (request) => changeProject(pool, requireAuth(request), 'edit', (request.params as { code: string }).code, request.body))
  // On hold / resume change the order's status like publishing; delete and restore are the Director's own.
  for (const action of ['hold', 'resume', 'delete', 'restore'] as const) app.post(`/projects/:code/${action}`, { preHandler: requirePermission(action === 'hold' || action === 'resume' ? 'projects:publish' : 'projects:delete') }, async (request) => changeProject(pool, requireAuth(request), action, (request.params as { code: string }).code, request.body))
  for (const action of ['publish', 'complete'] as const) app.post(`/projects/:code/${action}`, { preHandler: requirePermission('projects:publish') }, async (request) => changeProject(pool, requireAuth(request), action, (request.params as { code: string }).code, request.body))
}
