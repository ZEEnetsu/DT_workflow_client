# Denso Tech workflow client

React, TypeScript, Tailwind, and Vite frontend for the Designer and PPC workspaces. A single `/login` page handles all eight roles. While the device lock is enforced, a browser that isn't an approved device sees the request screen (name, note, then a code for the Developer) instead. The Developer panel lives under `/developer`. Mechanist and Electrical share an intentionally blank protected workspace.

## Run

Start PostgreSQL and the API first; see [server setup](../server/README.md). Then run:

```bash
pnpm install
pnpm dev
```

Vite proxies `/api` to the local API. Sign in with one of the seeded login IDs (`designer`, `ppc`, `developer`, `director`, `mechanist`, `quality`, `assembly`, `electrical`, `purchase`) and the shared **demo/staging** password configured on the server. The session uses a server-managed, HttpOnly cookie. Only the selected machine and light/dark preference remain in browser storage, plus the device key in IndexedDB (`dt.device.v1`; its private half can't be read by script).

Designer can download separate MFG and STD templates, upload a matching `.xlsx` or `.xls` workbook, review row errors and changes, and commit it with a reason. PDF and STEP attachments are uploaded per MFG part. PPC sees MFG parts only after a drawing is attached and can route them for in-house work or vendor quotations and orders. These screens read and write through the API, where role permissions, revisions, field ownership, and audit history are checked.

Run `pnpm test` and `pnpm build` to verify the client. Server-side tests and migrations are separate. The login and blank role routes do not make the unfinished role workspaces functional.

The frontend retains its Manrope and Tailwind theme. `src/styles/index.css` holds Tailwind import, theme tokens, and animation keyframes; component styling lives in JSX utility classes and `src/shared/styles/classes.ts`.
