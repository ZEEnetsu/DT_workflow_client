# Denso Tech workflow client

React, TypeScript, Tailwind, and Vite frontend for the Designer and PPC workspaces. A single `/login` page handles all eight roles. Director, Admin, Mechanist, Quality, Assembly, and Electrical currently share an intentionally blank protected workspace. Admins can separately open `/setup/migrate` to review selected records from the earlier browser prototype.

## Run

Start PostgreSQL and the API first; see [server setup](../server/README.md). Then run:

```bash
pnpm install
pnpm dev
```

Vite proxies `/api` to the local API. Sign in with one of the seeded login IDs (`designer`, `ppc`, `admin`, `director`, `mechanist`, `quality`, `assembly`, `electrical`) and the shared **demo/staging** password configured on the server. The session uses a server-managed, HttpOnly cookie. Only the selected machine and light/dark preference remain in browser storage. The older local records and IndexedDB files are read only by the explicit migration wizard.

Designer can download separate MFG and STD templates, upload a matching `.xlsx` or `.xls` workbook, review row errors and changes, and commit it with a reason. PDF and STEP attachments are uploaded per MFG part. PPC sees MFG parts only after a drawing is attached and can route them for in-house work or vendor quotations and orders. These screens read and write through the API, where role permissions, revisions, field ownership, and audit history are checked.

Run `pnpm test` and `pnpm build` to verify the client. Server-side tests and migrations are separate. The login and blank role routes do not make the unfinished role workspaces functional.

The frontend retains its Manrope and Tailwind theme. `src/styles/index.css` holds Tailwind import, theme tokens, and animation keyframes; component styling lives in JSX utility classes and `src/shared/styles/classes.ts`.
