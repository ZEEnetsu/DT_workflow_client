# Denso Tech workflow

Designer, PPC, and later shop-floor workspaces for a custom machine manufacturer.

```text
client/   frontend: React, TypeScript, Tailwind CSS, Vite
server/   mail server: RFQ and purchase-order emails through Gmail, drawings shared from Google Drive
```

## Run

Two terminals:

```bash
cd server
pnpm install
cp .env.example .env
pnpm dev
```

```bash
cd client
pnpm install
pnpm dev
```

The server starts in **preview mode**: emails are saved to `server/outbox/` instead of being delivered. To send real email through Gmail with Google Drive links, follow the setup in [server/README.md](server/README.md).

Run `pnpm test` in each folder for its tests. Workflow walkthrough and source layout: [client/README.md](client/README.md).

App data (parts, history, vendors) is still kept in the browser; the server handles mail and drawings only.
