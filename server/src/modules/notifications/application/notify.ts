import { randomUUID } from 'node:crypto'
import type pg from 'pg'
import type { Notice } from '../domain/notice.js'

type Queryable = Pick<pg.PoolClient, 'query'>

/**
 * Records notices with the caller's connection, so inside a workflow transaction a notice
 * exists only when the change committed. An open notice with the same role and key is kept;
 * with `refresh` its text is replaced and it shows as unread again.
 */
export async function notify(db: Queryable, notices: Notice | readonly Notice[], options: { refresh?: boolean; now?: Date } = {}) {
  const at = (options.now ?? new Date()).toISOString()
  for (const notice of Array.isArray(notices) ? notices : [notices] as Notice[]) {
    const conflict = options.refresh && notice.dedupeKey
      ? 'do update set title=excluded.title, body=excluded.body, severity=excluded.severity, created_at=excluded.created_at'
      : 'do nothing'
    await db.query(`insert into notifications(id,role,kind,type,severity,title,body,link,machine_code,dedupe_key,created_at) values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) on conflict (role, dedupe_key) where resolved_at is null ${conflict}`,
      [randomUUID(), notice.role, notice.kind, notice.type, notice.severity, notice.title, notice.body, notice.link, notice.machineCode ?? null, notice.dedupeKey ?? null, at])
    if (options.refresh && notice.dedupeKey) await db.query('delete from notification_reads where notification_id in (select id from notifications where role=$1 and dedupe_key=$2 and resolved_at is null)', [notice.role, notice.dedupeKey])
  }
}

/** Closes open reminders right away when the action that clears them commits, instead of waiting for the next job run. */
export async function resolveNotices(db: Queryable, dedupeKey: string, now = new Date()) {
  await db.query('update notifications set resolved_at=$2 where dedupe_key=$1 and resolved_at is null', [dedupeKey, now.toISOString()])
}
