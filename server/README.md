# Denso Tech workflow server

Fastify, TypeScript, PostgreSQL, Drizzle, and private file storage back the Director, Designer and PPC screens. Authentication and RBAC apply to API reads and writes. Admin, Mechanist, Quality, Assembly and Electrical retain login accounts and protected blank routes.

## Local setup

Use Node 22 and pnpm. Copy `.env.example` to `.env`, set a valid local `DATABASE_URL`, and choose a `DEFAULT_USER_PASSWORD` of at least eight characters. This shared password is only for `APP_ENV=demo` or `staging`; production rejects it. Keep `.env` out of Git.

```bash
pnpm install
pnpm db:create
pnpm db:migrate
pnpm db:seed
pnpm dev
```

The seed creates `admin`, `director`, `designer`, `ppc`, `mechanist`, `quality`, `assembly`, and `electrical`. Only Argon2id password hashes are stored. `pnpm user:create` and the protected `/api/admin/users` API can provision more accounts. There is no temporary-password or forced-change flow. Real staff accounts need individual passwords before production use.

The API runs at `http://127.0.0.1:4000`; API docs are at `/api/docs`. The client Vite server proxies `/api` to it. The server stores workflow state and append-only events in PostgreSQL. Local private uploads are kept under `server/.data/objects` (ignored by Git). Set `S3_BUCKET` and `AWS_REGION` to use a private S3 bucket. Production configuration requires PostgreSQL, S3, secure cookies, and HTTPS browser origins; infrastructure is not provisioned by this repository.

## Current workflow

- `POST /api/auth/login` sets an HttpOnly, SameSite session cookie; `GET /api/auth/me` restores the profile. Logout, disable, password reset, and expiry revoke sessions. The server checks permitted origins on state-changing requests.
- `GET /api/workspace` returns a permission-filtered workspace. Designer edits design fields; PPC receives drawn MFG parts and edits planning, vendor, and raw-material fields. Saves require a reason and current revision. Files are served only through `/api/attachments/:id` after authorization.
- `GET /api/imports/templates/MFG` and `/STD` supply separate one-sheet templates. `POST /api/machines/:code/imports/preview?kind=MFG|STD` accepts `.xlsx` or `.xls` up to 10 MiB and 20,000 rows, validates it in a bounded parser process, and reports additions, updates, and row issues. `POST /api/imports/:id/commit` requires a reason and unchanged source state, then applies the reviewed changes atomically. The original workbook and SHA-256 hash remain private.
- `/api/mail/rfq` and `/api/mail/order` require PPC permissions and a server-held part ID. The server derives recipients, drawing and STEP files, and order terms. `MAIL_MODE=preview` writes messages to `server/outbox` without delivery; `MAIL_MODE=google` uses configured Gmail/Drive credentials. `MAIL_REDIRECT_TO` can redirect a live test to a controlled inbox.
- `POST /api/mail/rfq/batch` and `/api/mail/order/batch` accept `{ machineCode, requestId, excludedPartIds? }`. They include all eligible pending parts on that machine and send one email per vendor; excluded IDs only remove unsaved rows. Combined orders have one server-generated PO per vendor. Search and display filters do not limit sending. A standard combined RFQ replaces per-part wording only for bulk sends.
- Run `pnpm db:migrate` before using combined mail. Dispatch snapshots and outcomes persist in `workflow_mail_batches` and `workflow_mail_dispatches`. Reusing a request ID returns successful outcomes without another send. Confirmed failures remain pending and retain the PO on retry; new ready lines can be added through a successor snapshot. Uncertain provider/network failures are blocked from automatic resend—check the sending mailbox before recovery. Individual sends cannot bypass an unresolved combined dispatch. Workflow writes wait while a dispatch holds the shared advisory lock; stale edits are then rejected normally.
- Admin-only `/api/setup/migration/preview` and `/api/setup/migration/:id/commit` receive explicitly selected browser records and files from `/setup/migrate`. Imported browser history is marked legacy evidence; simulated email records are excluded. Browser data is never copied automatically.

No stock ledger is included. The shared demo password does not establish which person used an account, even though a server event records that account and time.

If a combined send reports uncertain delivery, review the sender's Sent mailbox. The result panel lets PPC record **not sent** (enabling a retry), or **sent** with a message reference (recording the original email without resending). The PPC-protected `POST /api/mail/dispatches/:id/reconcile` requires `{ mailboxChecked: true, delivery: "sent" | "not-sent", messageId? }`; confirmed sends require the reference, unchanged original part terms, and an audit entry attributed to the reviewing account.

## Verification

`pnpm test` and `pnpm build` check the server without external services. The PostgreSQL integration test runs only when `TEST_DATABASE_URL` points to a disposable database whose name ends in `_test`. That suite recreates its schema. Actual login, persistence, migration, and mail integration require a reachable local database and the chosen mail configuration.
# Director projects and a fresh workspace

Director uses `/director` to save drafts, publish machines internally, edit project/client metadata, and complete projects. Client email and phone are required before publication. Machine codes contain four digits and become locked after a committed import. Designer retains the MFG/STD import permission; Director does not receive it. Project changes remain audited without asking Director for a reason.

`GET /api/projects` and `GET /api/projects/:code` require `projects:read`. Creation/editing require `projects:write`; publication/completion require `projects:publish`. Changes require the current project revision. New creation accepts an optional `publish: true` for atomic creation and publication. Designer/PPC workspace responses contain published machine summaries, without budget or client contacts.

Set `MAIL_MODE=simulated` in demo/staging to record successful sends addressed to each vendor, including dummy addresses. This mode ignores `MAIL_REDIRECT_TO`, saves messages/files locally, and never constructs Google delivery adapters. The UI and history label these sends as simulated; physical goods delivery remains separate. Production rejects simulated mode. `preview` and `google` remain available for their existing uses.

For an authorized clean start, stop the local API before running `pnpm db:reset-workflow` from `server/` to inspect a dry run. Then run `pnpm db:reset-workflow --execute`. It backs up workflow tables and generated local files under private, git-ignored `.data/backups/`, keeps accounts, role assignments, authentication history and vendors, revokes sessions, and clears all workflow/import/mail records and generated files. It initializes an explicitly empty workspace without automatic sample machines. It refuses production and S3-backed environments. Preserve the backup until the reset has been verified; `workflow.json` contains the table snapshot and copied file directories contain the originals. Restart the API and sign in again.
