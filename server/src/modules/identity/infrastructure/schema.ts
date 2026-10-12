import { index, integer, jsonb, pgEnum, pgTable, primaryKey, text, timestamp, uuid } from 'drizzle-orm/pg-core'
import { ROLES } from '../domain/access.js'

const at = (name: string) => timestamp(name, { withTimezone: true })

export const roleEnum = pgEnum('role', ROLES)
export const userStatusEnum = pgEnum('user_status', ['active', 'disabled'])

export const users = pgTable('users', {
  id: uuid('id').primaryKey(),
  loginId: text('login_id').notNull().unique(),
  displayName: text('display_name').notNull(),
  email: text('email'),
  passwordHash: text('password_hash').notNull(),
  status: userStatusEnum('status').notNull().default('active'),
  failedAttempts: integer('failed_attempts').notNull().default(0),
  lastFailedAt: at('last_failed_at'),
  lockedUntil: at('locked_until'),
  passwordChangedAt: at('password_changed_at').notNull(),
  createdAt: at('created_at').notNull(),
  updatedAt: at('updated_at').notNull(),
})

export const userRoles = pgTable('user_roles', {
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  role: roleEnum('role').notNull(),
}, (table) => [primaryKey({ columns: [table.userId, table.role] })])

/** `id` is the SHA-256 of the cookie token; the token itself is never stored. */
export const sessions = pgTable('sessions', {
  id: text('id').primaryKey(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  createdAt: at('created_at').notNull(),
  expiresAt: at('expires_at').notNull(),
  lastUsedAt: at('last_used_at').notNull(),
  ip: text('ip'),
  userAgent: text('user_agent'),
}, (table) => [index('sessions_user_id_idx').on(table.userId), index('sessions_expires_at_idx').on(table.expiresAt)])

/** Audit trail of sign-ins and account changes. */
export const authEvents = pgTable('auth_events', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').references(() => users.id, { onDelete: 'set null' }),
  loginId: text('login_id').notNull(),
  type: text('type').notNull(),
  ip: text('ip'),
  detail: jsonb('detail'),
  createdAt: at('created_at').notNull(),
}, (table) => [index('auth_events_user_id_idx').on(table.userId), index('auth_events_created_at_idx').on(table.createdAt)])
