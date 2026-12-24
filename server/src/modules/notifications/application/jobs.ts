import type pg from 'pg'
import type { Mailer } from '../../procurement/application/ports.js'
import { logoImage, referencedImages } from '../../procurement/infrastructure/email-images.js'
import { NOTICE_KINDS, retryNoticeDispatches, STALE_PREPARED_MS, type NoticeMail } from '../../workflow/application/cancel-mail.js'
import { readState } from '../../workflow/application/state.js'
import { digestEmail, type DigestItem } from '../domain/digest-email.js'
import { NOTIFY_ROLES } from '../domain/notice.js'
import { openReminders, type DispatchInfo } from '../domain/reminders.js'
import { istDay, istHour } from '../domain/time.js'
import { notify } from './notify.js'

export interface NotificationJobConfig {
  /** India-time hour from which the day's digest goes out. */
  digestHour: number
  publicUrl: string
  /** Test switch shared with vendor mail: every digest goes here instead. */
  redirectTo?: string
  /** Vendor mail; when set, failed cancellation emails are retried automatically a few times. */
  vendorMail?: NoticeMail
}

const JOB_LOCK = 'denso-notifications'
const RETENTION_DAYS = 90

/** Opens and resolves reminders, sends the day's digests once the hour is reached, and drops old history. */
export async function runNotificationJobs(pool: pg.Pool, mailer: Mailer, config: NotificationJobConfig, now = new Date()) {
  const client = await pool.connect()
  try {
    // A second server process, or an overlapping run, simply skips.
    const lock = await client.query<{ locked: boolean }>('select pg_try_advisory_lock(hashtext($1)) as locked', [JOB_LOCK])
    if (!lock.rows[0]?.locked) return { skipped: true as const }
    try {
      // Retry first, so a cancellation email that now goes out raises no reminder.
      const notices = config.vendorMail ? await retryNoticeDispatches(pool, config.vendorMail, now) : undefined
      const reminders = await syncReminders(client, now)
      const digests = istHour(now) >= config.digestHour ? await sendDigests(client, mailer, config, now) : { sent: 0, failed: 0 }
      await client.query("delete from notifications where created_at < $1 and (kind='update' or resolved_at is not null)", [new Date(now.getTime() - RETENTION_DAYS * 86_400_000)])
      await client.query('delete from notification_digests where day < $1', [istDay(new Date(now.getTime() - RETENTION_DAYS * 86_400_000))])
      return { skipped: false as const, ...reminders, digests, ...(notices ? { notices } : {}) }
    } finally {
      await client.query('select pg_advisory_unlock(hashtext($1))', [JOB_LOCK])
    }
  } finally {
    client.release()
  }
}

async function syncReminders(client: pg.PoolClient, now: Date) {
  // Read open reminders before the workflow, so a reminder raised meanwhile is never resolved from stale data.
  const open = await client.query<{ id: string; role: string; dedupe_key: string; title: string; body: string; severity: string }>("select id, role, dedupe_key, title, body, severity from notifications where kind='reminder' and resolved_at is null")
  const { state } = await readState(client)
  // A cancellation email still 'prepared' long after its cancellation was never attempted (the server stopped): it counts
  // as failed. RFQ/PO batches keep stale snapshots 'prepared' on purpose until a new Send all pending supersedes them.
  const failed = await client.query<{ id: string; machine_code: string; kind: DispatchInfo['kind']; status: string; po_number: string | null; vendor_name: string | null; parts: number }>(`select id, machine_code, kind, status, po_number, data->'recipient'->>'name' as vendor_name, jsonb_array_length(data->'lines') as parts from workflow_mail_dispatches where status in ('failed','uncertain') or (status='sent' and data->>'attachmentsPending'='true') or (status='prepared' and kind in (${NOTICE_KINDS.map((kind) => `'${kind}'`).join(',')}) and created_at < $1)`, [new Date(now.getTime() - STALE_PREPARED_MS)])
  const dispatches: DispatchInfo[] = failed.rows.map((row) => ({ id: row.id, machineCode: row.machine_code, kind: row.kind, status: row.status === 'prepared' ? 'failed' : row.status === 'sent' ? 'attachments' : row.status, poNumber: row.po_number ?? undefined, vendorName: row.vendor_name ?? 'vendor', parts: Number(row.parts) }))
  const wanted = openReminders(state, dispatches, now)

  const key = (role: string, dedupeKey: string) => `${role}\u0000${dedupeKey}`
  const existing = new Map(open.rows.map((row) => [key(row.role, row.dedupe_key), row]))
  const keep = new Set<string>()
  let opened = 0
  await client.query('begin')
  try {
    for (const notice of wanted) {
      const id = key(notice.role, notice.dedupeKey!)
      keep.add(id)
      const current = existing.get(id)
      if (!current) { await notify(client, notice, { now }); opened++ }
      // Counts and dates in the text change quietly; the notice keeps its read state.
      else if (current.title !== notice.title || current.body !== notice.body || current.severity !== notice.severity) await client.query('update notifications set title=$2, body=$3, severity=$4 where id=$1', [current.id, notice.title, notice.body, notice.severity])
    }
    const resolved = open.rows.filter((row) => !keep.has(key(row.role, row.dedupe_key))).map((row) => row.id)
    if (resolved.length) await client.query('update notifications set resolved_at=$2 where id = any($1::uuid[])', [resolved, now])
    await client.query('commit')
    return { opened, resolved: resolved.length }
  } catch (error) {
    await client.query('rollback')
    throw error
  }
}

async function sendDigests(client: pg.PoolClient, mailer: Mailer, config: NotificationJobConfig, now: Date) {
  const day = istDay(now)
  // A failed send is retried on the next run; sent, empty or in-flight digests are not.
  const recipients = await client.query<{ id: string; email: string; display_name: string; roles: string[] }>(`select u.id, u.email, u.display_name, array_agg(r.role::text) as roles from users u join user_roles r on r.user_id = u.id
    where u.status = 'active' and u.email is not null and u.email <> '' and r.role::text = any($1::text[])
      and not exists (select 1 from notification_digests d where d.user_id = u.id and d.day = $2 and d.status <> 'failed')
    group by u.id order by u.login_id`, [NOTIFY_ROLES, day])
  let sent = 0, failed = 0
  for (const user of recipients.rows) {
    const claim = await client.query(`insert into notification_digests(user_id, day, status) values($1, $2, 'sending')
      on conflict (user_id, day) do update set status = 'sending', error = null where notification_digests.status = 'failed' returning user_id`, [user.id, day])
    if (!claim.rowCount) continue
    const items = await client.query<DigestItem>(`select n.kind, n.severity, n.title, n.body, n.link from notifications n
      where n.role = any($1::text[]) and (
        (n.kind = 'reminder' and n.resolved_at is null)
        or (n.kind = 'update'
          and n.created_at > coalesce((select max(d.sent_at) from notification_digests d where d.user_id = $2 and d.status = 'sent'), $3::timestamptz - interval '1 day')
          and not exists (select 1 from notification_reads r where r.notification_id = n.id and r.user_id = $2)))
      order by case n.severity when 'danger' then 0 when 'warning' then 1 else 2 end, n.created_at desc limit 100`, [user.roles, user.id, now])
    if (!items.rows.length) {
      await client.query("update notification_digests set status = 'empty' where user_id = $1 and day = $2", [user.id, day])
      continue
    }
    const content = digestEmail({ name: user.display_name, day, items: items.rows, publicUrl: config.publicUrl })
    try {
      await mailer.send({
        to: config.redirectTo ?? user.email,
        subject: config.redirectTo ? `[TEST for ${user.email}] ${content.subject}` : content.subject,
        html: content.html, text: content.text, images: referencedImages(content.html, [logoImage()]),
      })
      await client.query("update notification_digests set status = 'sent', sent_at = $3 where user_id = $1 and day = $2", [user.id, day, now])
      sent++
    } catch (error) {
      await client.query("update notification_digests set status = 'failed', error = $3 where user_id = $1 and day = $2", [user.id, day, error instanceof Error ? error.message : String(error)])
      failed++
    }
  }
  return { sent, failed }
}
