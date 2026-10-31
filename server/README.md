# Denso Tech workflow server

Production/VPS/SPanel setup, private Cloudinary storage, HTTPS, individual accounts, backup and recovery instructions are in [deploy/README.md](../deploy/README.md). Build first, then use `pnpm db:migrate:production` and `pnpm deployment:check --services`. Deployment never resets or copies the local database automatically. [Storage setup and adapters](../docs/storage.md) describes testing other providers.

Fastify, TypeScript, PostgreSQL, Drizzle, and private file storage back the Director, Designer and PPC screens. Authentication and RBAC apply to API reads and writes. The Developer runs the Developer panel (accounts, devices, sign-in rules, security settings and log) and sees no business data. Mechanist and Electrical retain login accounts and protected blank routes.

## Local setup

Use Node 22 and pnpm. Copy `.env.example` to `.env`, set a valid local `DATABASE_URL`, and choose a `DEFAULT_USER_PASSWORD` of at least eight characters. This shared password is only for `APP_ENV=demo` or `staging`; production rejects it. Keep `.env` out of Git.

```bash
pnpm install
pnpm db:create
pnpm db:migrate
pnpm db:seed
pnpm dev
```

The seed creates `developer`, `director`, `designer`, `ppc`, `mechanist`, `quality`, `assembly`, and `electrical`. Only Argon2id password hashes are stored. `pnpm user:create` provisions any account; the Developer panel (`/api/developer/users`) provisions business accounts only. Accounts made in the panel, and passwords a Developer resets, must choose a new password at the next sign-in. Developer accounts are created and recovered only with the command line (`pnpm user:create --role developer`, `pnpm security …`). Real staff accounts need individual passwords before production use.

The API runs at `http://127.0.0.1:4000`; API docs are at `/api/docs`. The client Vite server proxies `/api` to it. The server stores workflow state and append-only events in PostgreSQL. `STORAGE_PROVIDER=local` keeps private uploads under `server/.data/objects` for testing. Set `STORAGE_PROVIDER=cloudinary` and fill the three Cloudinary credentials to store authenticated raw assets remotely. Production requires PostgreSQL, configured Cloudinary storage, secure cookies, and HTTPS browser origins; infrastructure is not provisioned by this repository. PDF/STEP uploads remain limited to 50 KB (51,200 bytes).

## Current workflow

- `POST /api/auth/login` sets an HttpOnly, SameSite session cookie; `GET /api/auth/me` restores the profile. Logout, disable, password reset, and expiry revoke sessions. The server checks permitted origins on state-changing requests.
- `GET /api/workspace` returns a permission-filtered workspace. Designer edits design fields; PPC receives drawn MFG parts and edits planning, vendor selections, and raw-material fields. Saves require a current revision. Reasons are required only for corrections to populated values, clearing values, backward statuses, Mechanist reassignment, or changing an established route. First entries and forward jumps (including Ordered → Delivered) retain full audit history without a reason. Files are served only through `/api/attachments/:id` after authorization.
- `GET /api/imports/templates/MFG` and `/STD` supply separate one-sheet templates. `POST /api/machines/:code/imports/preview?kind=MFG|STD` validates the workbook in a bounded parser process and reports additions, updates, row issues, and `requiresReason`. `POST /api/imports/:id/commit` requires unchanged source state and applies reviewed changes atomically; additions, blank-filling, and unchanged imports need no reason, while overwrites do. Changing only the filename does not constitute a correction. Initial PDF/STEP/image uploads need no reason; replacements do, even with the same filename. The original workbook and SHA-256 hash remain private.
- `GET /api/vendors` provides the directory to Director and PPC. Only Director can `POST /api/vendors` (server-generated immutable `VEN-###` code) or `PATCH /api/vendors/:code` (email/phone, current vendor revision, conditional correction reason). Director sees vendor creation/contact history at `/director/vendors`; PPC has read-only supplier contacts. Existing vendors without a revision start at revision zero. No database migration or project seeding is needed for this change.
- `/api/mail/rfq` and `/api/mail/order` require PPC permissions and a server-held part ID. The server derives recipients, drawing and STEP files, and order terms. `MAIL_MODE=preview` writes messages to `server/outbox` without delivery; `MAIL_MODE=google` uses configured Gmail/Drive credentials. `MAIL_REDIRECT_TO` can redirect a live test to a controlled inbox.
- `POST /api/mail/rfq/batch` and `/api/mail/order/batch` accept `{ machineCode, requestId, excludedPartIds? }`. They include all eligible pending parts on that machine and send one email per vendor; excluded IDs only remove unsaved rows. Combined orders have one server-generated PO per vendor. Search and display filters do not limit sending. A standard combined RFQ replaces per-part wording only for bulk sends.
- Run `pnpm db:migrate` before using combined mail. Dispatch snapshots and outcomes persist in `workflow_mail_batches` and `workflow_mail_dispatches`. Reusing a request ID returns successful outcomes without another send. Confirmed failures remain pending and retain the PO on retry; new ready lines can be added through a successor snapshot. Uncertain provider/network failures are blocked from automatic resend—check the sending mailbox before recovery. Individual sends cannot bypass an unresolved combined dispatch. Workflow writes wait while a dispatch holds the shared advisory lock; stale edits are then rejected normally.
- Device lock (migration 0005): each browser is a device identified by a fingerprint plus a non-exportable WebCrypto key; every check signs a single-use nonce from `GET /api/device/challenge`. `POST /api/device/hello|request|prove` serve the request screen and the silent re-check during a session. Modes Off / Watch / Enforce live in `security_settings` (new databases start in Watch). In Enforce an account signs in only on approved devices assigned to it, a session must re-prove its device every 20 minutes, and revoking or unassigning a device ends its sessions. Per-account allowed IPs and IST hours apply in every mode. Refusals, device requests, lockouts and fingerprint changes email the active Developers (at most one email per kind every 15 minutes).
- `pnpm security device:list | device:approve --code … --login … | mode --set off|watch|enforce | password --login … --password-stdin | status --login … --set active|disabled` approves the first Developer device and recovers access; see [deploy/README.md](../deploy/README.md#developer-panel-and-device-lock).

No stock ledger is included. The shared demo password does not establish which person used an account, even though a server event records that account and time.

If a combined send reports uncertain delivery, review the sender's Sent mailbox. The result panel lets PPC record **not sent** (enabling a retry), or **sent** with a message reference (recording the original email without resending). The PPC-protected `POST /api/mail/dispatches/:id/reconcile` requires `{ mailboxChecked: true, delivery: "sent" | "not-sent", messageId? }`; confirmed sends require the reference, unchanged original part terms, and an audit entry attributed to the reviewing account.

## Verification

`pnpm test` and `pnpm build` check the server without external services. The PostgreSQL integration test runs only when `TEST_DATABASE_URL` points to a disposable database whose name ends in `_test`. That suite recreates its schema. Actual login, persistence, migration, and mail integration require a reachable local database and the chosen mail configuration.
# Director projects and a fresh workspace

Director uses `/director` to save drafts, publish machines internally, edit project/client metadata, and complete projects. Client email and phone are required before publication. Machine codes contain four digits and become locked after a committed import. Designer retains the MFG/STD import permission; Director does not receive it. Project changes remain audited without asking Director for a reason.

`GET /api/projects` and `GET /api/projects/:code` require `projects:read`. Creation/editing require `projects:write`; publication/completion require `projects:publish`. Changes require the current project revision. New creation accepts an optional `publish: true` for atomic creation and publication. Designer/PPC workspace responses contain published machine summaries, without budget or client contacts.

Set `MAIL_MODE=simulated` in demo/staging to record successful sends addressed to each vendor, including dummy addresses. This mode ignores `MAIL_REDIRECT_TO`, saves messages/files locally, and never constructs Google delivery adapters. The UI and history label these sends as simulated; physical goods delivery remains separate. Production rejects simulated mode. `preview` and `google` remain available for their existing uses.

For an authorized clean start, stop the local API before running `pnpm db:reset-workflow` from `server/` to inspect a dry run. Then run `pnpm db:reset-workflow --execute`. It backs up workflow tables and generated local files under private, git-ignored `.data/backups/`, keeps accounts, role assignments, authentication history and vendors, revokes sessions, and clears all workflow/import/mail records and generated files. It initializes an explicitly empty workspace without automatic sample machines. It refuses production and any remote-storage environment, including Cloudinary, because it cannot verify remote-file backup/deletion. Preserve the backup until the reset has been verified; `workflow.json` contains the table snapshot and copied file directories contain the originals. Restart the API and sign in again.
