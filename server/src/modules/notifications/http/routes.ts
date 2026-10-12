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

/** The top-bar bell. Mounted at /api/notifications; each person has their own read state. */
export const notificationRoutes: FastifyPluginAsync<{ pool: pg.Pool }> = async (app, { pool }) => {
  app.get('/', async (request) => {
    const auth = requireAuth(request)
    const roles = notifyRolesOf(auth.roles)
    if (!roles.length) return { unread: 0, items: [] }
    const { rows } = await pool.query<Row>(`select n.id, n.role, n.kind, n.type, n.severity, n.title, n.body, n.link, n.machine_code, n.created_at, (r.user_id is not null) as read
      from notifications n left join notification_reads r on r.notification_id = n.id and r.user_id = $1
      where ${VISIBLE} order by n.created_at desc limit 100`, [auth.userId, roles])
    const items = rows.map((row) => ({ id: row.id, role: row.role, kind: row.kind, type: row.type, severity: row.severity, title: row.title, body: row.body, link: row.link, machineCode: row.machine_code, createdAt: new Date(row.created_at).toISOString(), read: row.read }))
    return { unread: items.filter((item) => !item.read).length, items }
  })

  app.post('/read', async (request) => {
    const auth = requireAuth(request)
    const parsed = readPayload.safeParse(request.body)
    if (!parsed.success) throw new DomainError('invalid', 'Choose up to 200 notifications.')
    await pool.query(`insert into notification_reads(notification_id, user_id, read_at) select n.id, $1, now() from notifications n
      where n.id = any($3::uuid[]) and ${VISIBLE} on conflict do nothing`, [auth.userId, notifyRolesOf(auth.roles), parsed.data.ids])
    return { ok: true }
  })

  app.post('/read-all', async (request) => {
    const auth = requireAuth(request)
    await pool.query(`insert into notification_reads(notification_id, user_id, read_at) select n.id, $1, now() from notifications n
      where ${VISIBLE} on conflict do nothing`, [auth.userId, notifyRolesOf(auth.roles)])
    return { ok: true }
  })
}
