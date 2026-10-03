import { integer, jsonb, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core'

export const workflowState = pgTable('workflow_state', {
  id: integer('id').primaryKey(),
  data: jsonb('data').notNull(),
  version: integer('version').notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull(),
})

export const workflowEvents = pgTable('workflow_events', {
  id: uuid('id').primaryKey().defaultRandom(),
  partId: text('part_id'),
  actorId: uuid('actor_id').notNull(),
  actorName: text('actor_name').notNull(),
  role: text('role').notNull(),
  reason: text('reason').notNull(),
  changes: jsonb('changes').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
})

export const workflowImports = pgTable('workflow_imports', {
  id: uuid('id').primaryKey().defaultRandom(),
  machineCode: text('machine_code').notNull(),
  kind: text('kind').notNull(),
  actorId: uuid('actor_id').notNull(),
  filename: text('filename').notNull(),
  sha256: text('sha256').notNull(),
  sourceKey: text('source_key').notNull(),
  rows: jsonb('rows').notNull(),
  preview: jsonb('preview').notNull(),
  stateVersion: integer('state_version').notNull(),
  status: text('status').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
})
