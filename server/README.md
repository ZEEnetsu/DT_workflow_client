# Denso Tech workflow — server

Sends the RFQ and purchase-order emails for PPC. Drawings are shared as Google Drive links: the PDF drawing always, and the STEP model when the part has one. Each file is shared, view only, with the vendors it is emailed to.

App data (parts, history, vendors) still lives in the browser; this server only sends mail and stores the drawings. It has no database yet.

## Run

```bash
cd server
pnpm install
cp .env.example .env      # PowerShell: Copy-Item .env.example .env
pnpm dev                  # http://127.0.0.1:4000
```

Then start the client (`cd client && pnpm dev`). The client reaches this server through its Vite proxy (`/api`, `/preview-files`).

`pnpm test` runs the server tests; they use fake mail and Drive services and need no network.

## Modes

| `MAIL_MODE` | What happens |
|---|---|
| `preview` (default) | Nothing is delivered. Each email is written to `server/outbox/` as `.eml` (opens in any mail app) and `.html`. Drawings are stored in `server/outbox/files/` and linked through this server. |
| `google` | Emails go out through Gmail as the signed-in Google account. Drawings are uploaded to that account's Google Drive and shared with each recipient. |

**Test switch:** set `MAIL_REDIRECT_TO=you@company.com` to send every email, and every Drive share, to that inbox instead of the vendor. The subject starts with `[TEST for vendor@…]`. Leave it empty to email vendors for real.

Vendor addresses are edited in the app under **PPC → Vendors → (vendor) → Vendor contact**.

## Google setup (one time)

1. In [Google Cloud Console](https://console.cloud.google.com/), create or choose a project.
2. **APIs & Services → Library:** enable **Gmail API** and **Google Drive API**.
3. **APIs & Services → OAuth consent screen:** set it up. For a Google Workspace account choose **Internal**. For a personal Gmail account choose **External** and add your address as a test user.
4. **APIs & Services → Credentials → Create credentials → OAuth client ID → Desktop app.** Copy the client ID and secret into `server/.env` as `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`.
5. Run `pnpm google:auth`. A browser opens: sign in with the account that should send the emails and own the drawings, and allow access. The script saves `GOOGLE_REFRESH_TOKEN` to `.env`.
6. In `.env`, set `MAIL_MODE=google` and, for a first test, `MAIL_REDIRECT_TO` to your own inbox. Restart `pnpm dev`.
7. Send one RFQ from **Get quotation**. Check that the email arrives and that its Drive link opens.

Optional settings:
- `GOOGLE_DRIVE_FOLDER_ID`: puts uploads in a specific Drive folder (the ID is the last part of the folder's URL).
- `MAIL_FROM_NAME`: the sender name.
- `MAIL_FROM_ADDRESS`: only needed to send as an alias.

**Permissions requested:**
- `gmail.send`: send only; the app cannot read mail.
- `drive.file`: the app can only see files it created itself.

**Vendors without a Google account:** Drive can only share with those addresses through its own invitation email. The server then sends that invite automatically, and the app says so after sending.

## API

- `GET /api/mail/status` returns `{ mode, from, redirectTo, ready }`.
- `POST /api/mail/rfq` (multipart):
  - `payload` JSON with `part`, `recipients` (1–5), `files` and `sender`.
  - File fields `drawing` (PDF, required) and `step` (optional).
  - The reply includes each vendor's result, and a vendor that fails does not stop the others.
- `POST /api/mail/order`: same, with one `recipient` and an `order` of `{ poNumber, price, expectedDate, quantity }`.

Files are limited to 25 MB, `.pdf` for the drawing and `.step`/`.stp` for the model.
