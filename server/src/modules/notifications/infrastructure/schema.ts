import { sql } from 'drizzle-orm'
import { date, index, pgTable, primaryKey, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core'
import { users } from '../../identity/infrastructure/schema.js'

const at = (name: string) => timestamp(name, { withTimezone: true })

/**
 * A notice for every account holding `role`. Updates are hand-offs that stay as history;
 * reminders stay open while their condition holds and are resolved by the reminder job.
 */
export const notifications = pgTable('notifications', {
  id: uuid('id').primaryKey(),
  role: text('role').notNull(),
  kind: text('kind').notNull(),
  type: text('type').notNull(),
  severity: text('severity').notNull(),
  title: text('title').notNull(),
  body: text('body').notNull(),
  link: text('link').notNull(),
  machineCode: text('machine_code'),
  dedupeKey: text('dedupe_key'),
  createdAt: at('created_at').notNull(),
  resolvedAt: at('resolved_at'),
}, (table) => [
  uniqueIndex('notifications_open_key_idx').on(table.role, table.dedupeKey).where(sql`resolved_at is null`),
  index('notifications_role_created_idx').on(table.role, table.createdAt),
])

/** Read state is per person, so one PPC user reading a notice leaves it unread for the others. */
export const notificationReads = pgTable('notification_reads', {
  notificationId: uuid('notification_id').notNull().references(() => notifications.id, { onDelete: 'cascade' }),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  readAt: at('read_at').notNull(),
}, (table) => [primaryKey({ columns: [table.notificationId, table.userId] }), index('notification_reads_user_idx').on(table.userId)])

/** One row per person per India calendar day, claimed before sending so a digest goes out at most once. */
export const notificationDigests = pgTable('notification_digests', {
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  day: date('day', { mode: 'string' }).notNull(),
  status: text('status').notNull(),
  sentAt: at('sent_at'),
  error: text('error'),
}, (table) => [primaryKey({ columns: [table.userId, table.day] })])
