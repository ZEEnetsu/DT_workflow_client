import { sql } from 'drizzle-orm'
import { boolean, check, index, integer, jsonb, pgEnum, pgTable, primaryKey, smallint, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core'
import type { Fingerprint } from '../../../shared/domain/device-proof.js'
import { ROLES } from '../domain/access.js'
import type { AllowedHours } from '../domain/account-rules.js'
import { DEVICE_STATUSES, type DevicePublicKey } from '../domain/device.js'
import type { SecuritySettings } from '../domain/security-settings.js'

const at = (name: string) => timestamp(name, { withTimezone: true })

export const roleEnum = pgEnum('role', ROLES)
export const userStatusEnum = pgEnum('user_status', ['active', 'disabled'])
export const deviceStatusEnum = pgEnum('device_status', DEVICE_STATUSES)

export const users = pgTable('users', {
  id: uuid('id').primaryKey(),
  loginId: text('login_id').notNull().unique(),
  displayName: text('display_name').notNull(),
  email: text('email'),
  passwordHash: text('password_hash').notNull(),
  status: userStatusEnum('status').notNull().default('active'),
  /** The employee record (workflow directory) this login belongs to; null for Developer and Job floor screen logins. */
  employeeId: text('employee_id'),
  failedAttempts: integer('failed_attempts').notNull().default(0),
  lastFailedAt: at('last_failed_at'),
  lockedUntil: at('locked_until'),
  passwordChangedAt: at('password_changed_at').notNull(),
  mustChangePassword: boolean('must_change_password').notNull().default(false),
  allowedIps: jsonb('allowed_ips').$type<string[]>().notNull().default([]),
  allowedHours: jsonb('allowed_hours').$type<AllowedHours | null>(),
  createdAt: at('created_at').notNull(),
  updatedAt: at('updated_at').notNull(),
}, (table) => [uniqueIndex('users_employee_id_idx').on(table.employeeId).where(sql`employee_id is not null`)])

export const userRoles = pgTable('user_roles', {
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  role: roleEnum('role').notNull(),
}, (table) => [primaryKey({ columns: [table.userId, table.role] })])

/** Browsers that asked for, or were given, the right to sign in. The key never leaves the browser; only its public half is here. */
export const devices = pgTable('devices', {
  id: uuid('id').primaryKey(),
  thumbprint: text('thumbprint').notNull().unique(),
  publicKey: jsonb('public_key').$type<DevicePublicKey>().notNull(),
  fingerprint: jsonb('fingerprint').$type<Fingerprint>().notNull(),
  fingerprintHash: text('fingerprint_hash').notNull(),
  pendingFingerprint: jsonb('pending_fingerprint').$type<Fingerprint | null>(),
  status: deviceStatusEnum('status').notNull(),
  name: text('name'),
  requesterName: text('requester_name'),
  requesterNote: text('requester_note'),
  requestCode: text('request_code'),
  requestExpiresAt: at('request_expires_at'),
  firstIp: text('first_ip'),
  lastIp: text('last_ip'),
  userAgent: text('user_agent'),
  lastSeenAt: at('last_seen_at').notNull(),
  lastSignInAt: at('last_sign_in_at'),
  createdAt: at('created_at').notNull(),
  approvedAt: at('approved_at'),
  approvedBy: uuid('approved_by').references(() => users.id, { onDelete: 'set null' }),
  revokedAt: at('revoked_at'),
  revokedBy: uuid('revoked_by').references(() => users.id, { onDelete: 'set null' }),
}, (table) => [
  uniqueIndex('devices_request_code_idx').on(table.requestCode).where(sql`request_code is not null`),
  index('devices_status_idx').on(table.status),
])

/** Which accounts may sign in on which device (any account, any device). */
export const deviceAccounts = pgTable('device_accounts', {
  deviceId: uuid('device_id').notNull().references(() => devices.id, { onDelete: 'cascade' }),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  assignedAt: at('assigned_at').notNull(),
  assignedBy: uuid('assigned_by').references(() => users.id, { onDelete: 'set null' }),
}, (table) => [primaryKey({ columns: [table.deviceId, table.userId] }), index('device_accounts_user_idx').on(table.userId)])

/** Accounts seen signing in on a device, for "approve as seen" after Watch mode. */
export const deviceSightings = pgTable('device_sightings', {
  deviceId: uuid('device_id').notNull().references(() => devices.id, { onDelete: 'cascade' }),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  firstAt: at('first_at').notNull(),
  lastAt: at('last_at').notNull(),
  count: integer('count').notNull().default(1),
}, (table) => [primaryKey({ columns: [table.deviceId, table.userId] })])

export const passwordHistory = pgTable('password_history', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  passwordHash: text('password_hash').notNull(),
  createdAt: at('created_at').notNull(),
}, (table) => [index('password_history_user_idx').on(table.userId, table.createdAt)])

/** One row: the device lock mode, password rules and lockout. */
export const securitySettings = pgTable('security_settings', {
  id: smallint('id').primaryKey().default(1),
  value: jsonb('value').$type<SecuritySettings>().notNull(),
  updatedAt: at('updated_at').notNull(),
  updatedBy: uuid('updated_by').references(() => users.id, { onDelete: 'set null' }),
}, (table) => [check('security_settings_single_row', sql`${table.id} = 1`)])

/** `id` is the SHA-256 of the cookie token; the token itself is never stored. */
export const sessions = pgTable('sessions', {
  id: text('id').primaryKey(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  createdAt: at('created_at').notNull(),
  expiresAt: at('expires_at').notNull(),
  lastUsedAt: at('last_used_at').notNull(),
  ip: text('ip'),
  userAgent: text('user_agent'),
  deviceId: uuid('device_id').references(() => devices.id, { onDelete: 'set null' }),
  deviceProvedAt: at('device_proved_at'),
  restricted: boolean('restricted').notNull().default(false),
  activeRole: roleEnum('active_role'),
}, (table) => [
  index('sessions_user_id_idx').on(table.userId),
  index('sessions_expires_at_idx').on(table.expiresAt),
  index('sessions_device_id_idx').on(table.deviceId),
])

/** Audit trail of sign-ins, account changes, devices and security settings. */
export const authEvents = pgTable('auth_events', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').references(() => users.id, { onDelete: 'set null' }),
  loginId: text('login_id').notNull(),
  type: text('type').notNull(),
  ip: text('ip'),
  userAgent: text('user_agent'),
  actorUserId: uuid('actor_user_id').references(() => users.id, { onDelete: 'set null' }),
  deviceId: uuid('device_id').references(() => devices.id, { onDelete: 'set null' }),
  detail: jsonb('detail'),
  createdAt: at('created_at').notNull(),
}, (table) => [
  index('auth_events_user_id_idx').on(table.userId),
  index('auth_events_created_at_idx').on(table.createdAt),
  index('auth_events_device_id_idx').on(table.deviceId),
])
