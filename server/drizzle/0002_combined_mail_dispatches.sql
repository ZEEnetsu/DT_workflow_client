CREATE TABLE "workflow_mail_batches" (
	"id" uuid PRIMARY KEY NOT NULL,
	"actor_id" uuid NOT NULL,
	"machine_code" text NOT NULL,
	"kind" text NOT NULL,
	"excluded_ids" jsonb NOT NULL,
	"skipped_ids" jsonb NOT NULL,
	"dispatch_ids" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "workflow_mail_dispatches" (
	"id" uuid PRIMARY KEY NOT NULL,
	"machine_code" text NOT NULL,
	"kind" text NOT NULL,
	"vendor_code" text NOT NULL,
	"status" text NOT NULL,
	"po_number" text,
	"data" jsonb NOT NULL,
	"outcome" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
