import { createHash } from 'node:crypto'
import type { FastifyPluginAsync } from 'fastify'
import type pg from 'pg'
import { z } from 'zod'
import { DomainError } from '../../../shared/domain/errors.js'
import { requireAuth } from '../../identity/http/auth-plugin.js'
import { notifyRolesOf } from '../domain/notice.js'

const readPayload = z.object({ ids: z.array(z.uuid()).min(1).max(200) }).strict()
// What a person can see: open reminders, and hand-offs from the last 30 days, for their roles.
const VISIBLE = `n.role = any($2::text[]) and ((n.kind = 'reminder' and n.resolved_at is null) or (n.kind = 'update' and n.created_at > now() - interval '30 days'))`

interface Row { id: string; role: string; kind: string; type: string; severity: string; title: string; body: string; link: string; machine_code: string | null; created_at: Date; read: boolean }

/** Opaque fingerprint of one person's list: equal lists give equal tags, and the tag reveals nothing about the content. */
const etagOf = (body: string) => `W/"${createHash('sha256').update(body).digest('base64url').slice(0, 27)}"`
const matches = (header: string | undefined, etag: string) => !!header && header.split(',').some((tag) => tag.trim().replace(/^W\//, '') === etag.slice(2))

/** The top-bar bell. Mounted at /api/notifications; each person has their own read state. */
export const notificationRoutes: FastifyPluginAsync<{ pool: pg.Pool }> = async (app, { pool }) => {
  // The bell polls every 30 seconds: an unchanged list answers 304 with no body. Per-person data is never stored
  // by the browser (shared shop-floor PCs) or by a proxy. Notices raised together share a time, so `n.id` keeps
  // their order (and the tag) stable from one poll to the next.
  app.get('/', async (request, reply) => {
    const auth = requireAuth(request)
    const roles = notifyRolesOf(auth.activeRole ? [auth.activeRole] : auth.roles)
    let list: { unread: number; items: unknown[] } = { unread: 0, items: [] }
    if (roles.length) {
      const { rows } = await pool.query<Row>(`select n.id, n.role, n.kind, n.type, n.severity, n.title, n.body, n.link, n.machine_code, n.created_at, (r.user_id is not null) as read
        from notifications n left join notification_reads r on r.notification_id = n.id and r.user_id = $1
        where ${VISIBLE} order by n.created_at desc, n.id limit 100`, [auth.userId, roles])
      const items = rows.map((row) => ({ id: row.id, role: row.role, kind: row.kind, type: row.type, severity: row.severity, title: row.title, body: row.body, link: row.link, machineCode: row.machine_code, createdAt: new Date(row.created_at).toISOString(), read: row.read }))
      list = { unread: items.filter((item) => !item.read).length, items }
    }
    const body = JSON.stringify(list)
    const etag = etagOf(body)
    reply.header('Cache-Control', 'private, no-store').header('Vary', 'Cookie').header('ETag', etag)
    if (matches(request.headers['if-none-match'], etag)) return reply.code(304).send()
    return reply.type('application/json; charset=utf-8').send(body)
  })

  app.post('/read', async (request) => {
    const auth = requireAuth(request)
    const parsed = readPayload.safeParse(request.body)
    if (!parsed.success) throw new DomainError('invalid', 'Choose up to 200 notifications.')
    await pool.query(`insert into notification_reads(notification_id, user_id, read_at) select n.id, $1, now() from notifications n
      where n.id = any($3::uuid[]) and ${VISIBLE} on conflict do nothing`, [auth.userId, notifyRolesOf(auth.activeRole ? [auth.activeRole] : auth.roles), parsed.data.ids])
    return { ok: true }
  })

  app.post('/read-all', async (request) => {
    const auth = requireAuth(request)
    await pool.query(`insert into notification_reads(notification_id, user_id, read_at) select n.id, $1, now() from notifications n
      where ${VISIBLE} on conflict do nothing`, [auth.userId, notifyRolesOf(auth.activeRole ? [auth.activeRole] : auth.roles)])
    return { ok: true }
  })
}
