# Denso Tech workflow server

Fastify, TypeScript, PostgreSQL, Drizzle, and private file storage back the Designer and PPC screens. Authentication and RBAC apply to API reads and writes. The other six roles have login accounts and protected blank routes, but no business actions yet.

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
- Admin-only `/api/setup/migration/preview` and `/api/setup/migration/:id/commit` receive explicitly selected browser records and files from `/setup/migrate`. Imported browser history is marked legacy evidence; simulated email records are excluded. Browser data is never copied automatically.

No stock ledger is included. The shared demo password does not establish which person used an account, even though a server event records that account and time.

## Verification

`pnpm test` and `pnpm build` check the server without external services. The PostgreSQL integration test runs only when `TEST_DATABASE_URL` points to a disposable database whose name ends in `_test`. That suite recreates its schema. Actual login, persistence, migration, and mail integration require a reachable local database and the chosen mail configuration.
