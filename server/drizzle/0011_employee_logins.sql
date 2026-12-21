ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "employee_id" text;--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "users_employee_id_idx" ON "users" USING btree ("employee_id") WHERE employee_id is not null;
