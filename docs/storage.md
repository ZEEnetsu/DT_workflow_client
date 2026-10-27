# Private file storage

The application has two storage adapters: Cloudinary for deployment and local private files for development/testing. Workflow, import and mail callers use `putPrivate`/`getPrivate`; they do not call a service SDK. Browser uploads still go through the authenticated API, with filename, content (a complete PDF without encryption, scripts, attached files or XFA; a complete STEP or ASCII/binary DXF file; a real PNG or JPEG of 16 to 8,000 pixels a side named for its format), size, reason, role and revision checks. PDF, STEP/STP and optional DXF files each have a 1 MB (1,048,576 bytes) upload limit; pictures and Excel retain their separate limits. CAD files are stored without changing any bytes.

## Activate Cloudinary

1. Create/select a Cloudinary product environment. Obtain its **cloud name, API key and API secret** from the Cloudinary console. Use a separate product environment or prefix for testing.
2. Add the values privately in `server/.env` for local/native hosting, or `deploy/secrets/app.env` for Compose:

   ```dotenv
   STORAGE_PROVIDER=cloudinary
   CLOUDINARY_CLOUD_NAME=YOUR_CLOUD_NAME
   CLOUDINARY_API_KEY=YOUR_API_KEY
   CLOUDINARY_API_SECRET=YOUR_API_SECRET
   CLOUDINARY_PREFIX=denso-workflow
   ```

   Do not use `VITE_` variables, paste secrets into the client, or commit this file. On Linux restrict the file to its service owner (0600).
3. Under the product environment's **Security** settings, enable **PDF and ZIP files delivery** if required for the free account. This does not make authenticated assets public. See [Cloudinary's PDF delivery guidance](https://support.cloudinary.com/hc/en-us/articles/20970529312146-How-to-Upload-Manage-and-Deliver-PDF-Files).
4. Restart the API. The startup message states `Private file storage: cloudinary`. A missing credential stops startup instead of switching silently to local storage.
5. In production, build the server and run `pnpm deployment:check --services`. This checks database migrations and Cloudinary authentication without uploading assets or sending email. In demo/staging run `pnpm storage:check` instead.
6. Sign in as Designer, attach a valid PDF up to 1 MB, save it, and reopen it after refresh/restart. Test STEP/STP and optional DXF files in the shared Other files column too. Verify unauthorized downloads fail. Verify an RFQ first in preview/simulated mode; Google mail continues sharing vendor files through the existing Drive adapter. RFQs share the PDF only; purchase orders also share STEP and DXF when present.

No Cloudinary account or credentials are created automatically. The current local environment remains usable with `STORAGE_PROVIDER=local` until real credentials are supplied. The raw-file limit and monthly credits depend on the Cloudinary plan; the application's 25 MiB workbook ceiling does not override that plan's smaller file limit. Cloudinary upload/quota failures are shown as storage errors; there is no silent local write fallback.

## Private assets and compatibility

All file types are uploaded as **raw**, **authenticated**, non-overwritable assets. Cloudinary preserves the exact prepared bytes, including the selected PDF version, unchanged STEP/DXF, original workbooks and preview images. Each new public ID is `<prefix>/<imports|attachments>/<uuid>.<original-extension>`: `.pdf`, `.step`, `.stp`, `.dxf`, `.xlsx`, `.xls`, `.png`, `.jpg`, or `.jpeg`. Original display filenames remain in the database; the storage extension is normalized to lowercase and allowlisted after file validation. Internal legacy-migration snapshots use `.json`. No Cloudinary transformations run and no public URLs or API secrets are returned to the browser.

This naming is controlled by the application, not an upload preset or Cloudinary dashboard setting. Restart/redeploy the updated server for new uploads to retain their real extensions. Existing extensionless database references still read their former `.dat` assets, then `.bin` only after a confirmed 404; old local objects also remain readable. Typed new references resolve only their exact object. Authorization and network errors never trigger compatibility lookups. Do not manually rename existing Cloudinary public IDs: that would break their stored references. Replacing an attachment through the app creates a new correctly named object and retains the historical one.

If uploads are denied with HTTP 401/403, check the active product-environment API key and its asset-creation permissions in **Settings → API Keys**. A successful `storage:check` verifies authentication but does not prove upload permission. Restricted keys also need access to the application's destination folders. Do not make the assets public or use an unsigned upload preset to work around a permission failure.

Downloads use the [Cloudinary private-download API](https://cloudinary.com/documentation/control_access_to_media#providing_time_limited_access_to_private_media_assets) with a short-lived signed URL fetched only by the server. The app returns bytes through its role-protected download endpoint. Original PDF downloads additionally require `drawings:download`, granted to Designer. PPC receives rendered PNG pages instead. Image previews retain their existing behavior; optional DXF uses the same access rules as STEP.

## Lossless PDF optimization

New PDF uploads are validated and prepared on the server before any Cloudinary or mail-provider upload. The 50 KB (51,200 bytes) value is a storage target, never a quality requirement. PDFs already within that target and digitally signed PDFs retain their original bytes. Larger unsigned PDFs may use lossless stream recompression and compressed object streams through the bundled, pinned QPDF WASM module. There is no image downsampling, JPEG recompression, page rasterization, font replacement, coordinate rounding or content normalization.

An optimized candidate is selected only when smaller and valid, with unchanged decoded drawing content and resources, page count, dimensions and rotation, and matching page renders using the existing PDFium renderer. Exact drawing-data comparison is required because a subpixel coordinate change can be invisible in a rendered preview. Source validation checks structure and stream integrity before any original-file fallback. Warnings from optimization, failed comparison or optimization failure retain the validated original; invalid source PDFs are rejected. Processing runs in a bounded, credential-free child process with a deadline; it does not rely on Cloudinary transformations or an external compression service. Optional `originalBytes` and `storedBytes` metadata describe the one selected version stored under the attachment ID. Existing stored files are not rewritten, deleted or recompressed when read or shared by reference.

## PPC view-only PDFs

PPC's **View PDF** action opens an authenticated page-image viewer with page navigation, zoom and fit controls. It never fetches or embeds the original PDF and provides no Download or Print action. The API checks permission on every manifest/page request, including cache hits. Direct PDF downloads (GET, HEAD, range requests and legacy outbox copies) return 403 for PPC. Workspace, save and mail responses omit file-sharing IDs and links, including legacy history. Vendor emails and their privately stored snapshots remain complete; only the response to a view-only account is filtered. PPC saves retain the server-held attachment references and unchanged custom RFQ wording.

`GET /api/attachments/:id/pages` returns the page count. `GET /api/attachments/:id/pages/:page` returns a PNG with private/no-store and same-origin headers. PDFium 2.1.13 and pngjs 7.0.0 run **only on the server**, including in the supplied Docker image; there is no Cloudinary transformation or additional external service to configure. Rendering runs in a credential-free, short-lived process with a 12-second deadline, bounded JS/WASM memory, a maximum 3000-pixel page edge and at most 40 pages. One render runs at a time, at most four jobs wait/run, and the private five-minute cache is capped at 32 MiB. Legacy PDFs may be previewed up to 10 MiB; new PDF, STEP/STP and DXF uploads are capped at 1 MB each. Password-protected or otherwise unrenderable documents fail closed without falling back to the original PDF.

Restart/redeploy both the API and client, then sign in again to obtain the updated permission profile. Permissions are combined for accounts with multiple roles: an account that also holds Designer has Designer's original-PDF access. Already obtained files or links cannot be recalled. As with any screen viewer, screenshots and saving rendered page images remain possible; this feature restricts access to the source PDF, not copying what can be seen.

Existing local uploads are not moved or deleted. While Cloudinary is selected, a genuine remote 404 permits reading the matching old local file. Credential, quota, delivery-policy and timeout failures never trigger this compatibility read. Keep `.data/objects` with the deployed app if its database still references those files; copying PostgreSQL alone does not transfer them.

Keep the cloud name and prefix stable once files exist. Switching back to local does **not** copy Cloudinary assets. Before changing providers or prefixes for a populated database, copy and verify every referenced object under its original key, or test against a separate database/prefix. Historical files must remain readable. No existing remote assets are automatically migrated, overwritten or deleted.

## Add/test another provider

- `server/src/shared/storage/ports.ts`: `PrivateFileStorage` contract with `put`, `get`, `check` and a provider label. Keys are generated by the application and validated against traversal.
- `local.ts` and `cloudinary.ts`: provider-specific byte storage. Each adapter must preserve bytes, private access, immutable writes, bounded requests and sanitized errors.
- `config.ts` and `index.ts`: validate/select the adapter; extend the selection and production validation when adding an actual provider.
- `server/src/modules/workflow/infrastructure/private-files.ts`: stable facade. `privateFiles(adapter)` accepts a test adapter without global SDK configuration or process-wide environment changes.

`pnpm test` covers provider selection after environment loading, signed downloads, private API authorization, local compatibility, Cloudinary failures, reset safeguards, independent 1 MB PDF/CAD limits and lossless drawing validation. Tests mock network delivery; they do not establish a live Cloudinary connection.

## Backups

Database dumps remain private local files; optional offsite transfer uses a separately configured encrypted rclone remote. Cloudinary is not used as a database-backup store. Configure and verify independent backups of Cloudinary assets and any legacy local objects along with PostgreSQL before staff use. The reset CLI refuses remote storage rather than deleting records whose files it cannot back up safely. Nothing in this change cleans the database or deletes existing files.
