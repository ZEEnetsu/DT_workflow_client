import type pg from 'pg'
import type { WorkflowState } from '../../src/modules/workflow/application/state.js'

const copy = <T>(value: T): T => JSON.parse(JSON.stringify(value, (_, item) => item && typeof item === 'object' && !Array.isArray(item) ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => a.length - b.length || (a < b ? -1 : a > b ? 1 : 0))) : item)) as T

/** Strict query double with transaction rollback and advisory locks keyed like PostgreSQL's (one queue per key). */
export function workflowPool(initial: WorkflowState, options: { mechanistLogins?: string[] } = {}) {
  let state = copy(initial)
  let version = 0
  let batches = new Map<string, Record<string, unknown>>()
  let dispatches = new Map<string, Record<string, unknown>>()
  let drawingReviews = new Map<string, { part_id: string; drawing_id: string }>()
  const events: unknown[][] = []
  const notifications: Record<string, unknown>[] = []
  const tails = new Map<string, Promise<void>>()
  const lock = async (key: string) => {
    const previous = tails.get(key) ?? Promise.resolve()
    let unlock!: () => void
    tails.set(key, new Promise<void>((resolve) => { unlock = resolve }))
    await previous
    return unlock
  }
  const connect = async () => {
    // Session locks by key, and the transaction's lock; a session lock on the same key makes the transaction lock re-entrant.
    const sessionLocks = new Map<string, () => void>()
    let unlock: (() => void) | undefined
    let transaction = false
    let backup: { state: WorkflowState; version: number; batches: typeof batches; dispatches: typeof dispatches; drawingReviews: typeof drawingReviews; eventCount: number; notices: typeof notifications } | undefined
    const snapshot = () => { backup = { state: copy(state), version, batches: new Map([...batches].map(([id, value]) => [id, copy(value)])), dispatches: new Map([...dispatches].map(([id, value]) => [id, copy(value)])), drawingReviews: new Map(drawingReviews), eventCount: events.length, notices: copy(notifications) } }
    const query = async (sql: string, values: unknown[] = []) => {
      const rows = (value: unknown[]) => ({ rows: copy(value), rowCount: value.length })
      if (sql.startsWith('select pg_advisory_unlock')) { sessionLocks.get(String(values[0]))?.(); sessionLocks.delete(String(values[0])); return rows([]) }
      if (sql.startsWith('select pg_advisory_lock')) { sessionLocks.set(String(values[0]), await lock(String(values[0]))); return rows([]) }
      if (sql.startsWith('select pg_advisory_xact_lock')) { if (!sessionLocks.has(String(values[0]))) unlock = await lock(String(values[0])); snapshot(); return rows([]) }
      if (sql === 'begin') { transaction = true; if (sessionLocks.size) snapshot(); return rows([]) }
      if (sql === 'commit' || sql === 'rollback') {
        if (sql === 'rollback' && backup) { state = backup.state; version = backup.version; batches = backup.batches; dispatches = backup.dispatches; drawingReviews = backup.drawingReviews; events.splice(backup.eventCount); notifications.splice(0, notifications.length, ...backup.notices) }
        transaction = false; backup = undefined
        unlock?.(); unlock = undefined
        return rows([])
      }
      if (sql.startsWith('select data, version from workflow_state')) return rows([{ data: state, version }])
      if (sql.startsWith('select 1 from users u join user_roles r')) return rows(options.mechanistLogins?.some((login) => login.toLowerCase() === String(values[0]).toLowerCase()) ? [{ '?column?': 1 }] : [])
      if (sql.startsWith('insert into workflow_state')) return rows([])
      if (sql.startsWith('update workflow_state')) { state = copy(values[0] as WorkflowState); version = Number(values[1]); return rows([]) }
      if (sql.startsWith('insert into workflow_events')) { events.push(copy(values)); return rows([]) }
      if (sql.startsWith('select part_id, drawing_id from workflow_drawing_reviews')) return rows([...drawingReviews].filter(([key]) => key.startsWith(`${values[0]}:`)).map(([, value]) => value))
      if (sql.startsWith('insert into workflow_drawing_reviews')) { drawingReviews.set(`${values[0]}:${values[1]}`, { part_id: String(values[1]), drawing_id: String(values[2]) }); return rows([]) }
      if (sql.startsWith('select * from workflow_mail_batches')) return rows(batches.has(String(values[0])) ? [batches.get(String(values[0]))!] : [])
      if (sql.startsWith('insert into workflow_mail_batches')) {
        const [id, actor_id, machine_code, kind, excluded, skipped, ids] = values
        if (batches.has(String(id))) throw new Error('Duplicate batch')
        batches.set(String(id), { id, actor_id, machine_code, kind, excluded_ids: JSON.parse(String(excluded)), skipped_ids: JSON.parse(String(skipped)), dispatch_ids: JSON.parse(String(ids)) }); return rows([])
      }
      if (sql.startsWith('select * from workflow_mail_dispatches')) {
        if (sql.includes('where id=$1')) return rows(dispatches.has(String(values[0])) ? [dispatches.get(String(values[0]))!] : [])
        // Sent emails whose follow-ups with the rest of the files have not gone out yet.
        if (sql.includes("status='sent'")) return rows([...dispatches.values()].filter((row) => row.status === 'sent' && (row.data as { attachmentsPending?: boolean }).attachmentsPending && row.machine_code === values[0] && row.kind === values[1]))
        const active = [...dispatches.values()].filter((row) => ['prepared', 'failed', 'sending', 'uncertain'].includes(String(row.status)))
        if (sql.includes('vendor_code=$1')) return rows(active.filter((row) => row.vendor_code === values[0]))
        return rows(sql.includes('machine_code=$1') ? active.filter((row) => row.machine_code === values[0] && row.kind === values[1]) : active.filter((row) => row.kind === values[0]))
      }
      if (sql.startsWith('insert into workflow_mail_dispatches')) {
        const [id, machine_code, kind, vendor_code, status, po_number, data] = values
        dispatches.set(String(id), { id, machine_code, kind, vendor_code, status, po_number, data: JSON.parse(String(data)) }); return rows([])
      }
      if (sql.startsWith('update workflow_mail_dispatches')) {
        const row = dispatches.get(String(values[0]))!
        // A claim ("… and status in ($4,$5)") changes the row only from one of those statuses, as in PostgreSQL.
        if (sql.includes('and status in (') && !values.slice(3).includes(row.status)) return { rows: [], rowCount: 0 }
        if (sql.includes('set data=')) row.data = JSON.parse(String(values[1]))
        else { row.status = values[1]; if (sql.includes('outcome=')) row.outcome = values[2] == null ? null : JSON.parse(String(values[2])) }
        return { rows: [], rowCount: 1 }
      }
      // Notices: an open (unresolved) role + key pair is unique, as with the partial index in PostgreSQL.
      if (sql.startsWith('insert into notifications')) {
        const [id, role, kind, type, severity, title, body, link, machine_code, dedupe_key, created_at] = values
        const open = dedupe_key == null ? undefined : notifications.find((row) => row.role === role && row.dedupe_key === dedupe_key && !row.resolved_at)
        if (!open) notifications.push({ id, role, kind, type, severity, title, body, link, machine_code, dedupe_key, created_at, resolved_at: null })
        else if (sql.includes('do update')) Object.assign(open, { title, body, severity, created_at })
        return rows([])
      }
      if (sql.startsWith('delete from notification_reads')) return rows([])
      if (sql.startsWith('update notifications set resolved_at')) {
        for (const row of notifications) if (row.dedupe_key === values[0] && !row.resolved_at) row.resolved_at = values[1]
        return rows([])
      }
      throw new Error(`Unexpected SQL: ${sql}`)
    }
    return { query, release: () => { if (transaction || unlock || sessionLocks.size) throw new Error('Connection released with an active transaction/lock') } }
  }
  const pool = { connect, query: async (sql: string, values: unknown[] = []) => { const client = await connect(); try { return await client.query(sql, values) } finally { client.release() } } } as unknown as pg.Pool
  return { pool, getState: () => copy(state), getDispatches: () => [...dispatches.values()].map(copy), getEvents: () => copy(events), getNotifications: () => copy(notifications), setState: (next: WorkflowState) => { state = copy(next) } }
}
