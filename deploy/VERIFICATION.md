# Deployment and storage verification — 2026-10-07

Verified in the Windows development workspace:

- Server suite: **147 passed**, one optional disposable-PostgreSQL integration test skipped; storage coverage includes original-extension keys, legacy `.dat`/`.bin` reads, and STD `.xlsx`/`.xls` previews.
- Client suite: **64 passed**.
- Server TypeScript build and client TypeScript/Vite production build passed.
- Cloudinary adapter checks cover authenticated immutable raw uploads, original-byte downloads, expiring SHA-256-signed URLs generated with the real SDK, provider selection after environment loading, bounded downloads, sanitized failures, legacy local reads only after remote 404, role-protected uploads/downloads, and RFQ attachment access. Network calls use test doubles; these checks do not prove a live account connection.
- Production configuration, proxy handling, readiness failures, disabled production docs, individual passwords, simulated-mail restrictions and reset safeguards pass. Exact 50 KB PDF/STEP uploads pass and 50 KB + 1 byte is rejected before storage.
- The earlier Cloudinary check identified the rejected `.bin` extension and missing `create` permission. Following the original-extension naming change, live synthetic `.pdf`, `.step`, `.xlsx`, and `.xls` authenticated raw uploads/downloads all passed with identical bytes and SHA-256 hashes using the current configured credentials. All four test assets were deleted successfully. Existing generic assets were not renamed, migrated, or removed. No emails were sent or workflow reset run.
- The compact Director overview was reviewed using isolated browser fixtures at desktop and phone widths, in light/dark themes, including sidebar collapse, long text, missing optional values, history, publication, completion, and saving edits. These checks did not create real database projects.
- Compose/CI YAML parsed; dependency manifest/lockfile match. The AWS storage SDK and policy/configuration files are removed. Deployment JavaScript and all supplied shell scripts passed syntax checks. Secret, backup, and certificate paths remain Git-ignored.

Not verified in this environment:

- Docker image builds, Compose semantic validation/container startup, Nginx runtime validation, and Linux systemd timers (Docker/Nginx/systemd services are unavailable here).
- Cloudinary quota/file-size boundaries, dashboard preview behavior, product-environment PDF/ZIP CDN delivery policy, provider migration, offsite backup transfer/restore, certificate issuance/renewal, public DNS, SPanel routing, and authorized real Google delivery. The live storage check covered small synthetic files through signed server-side downloads, not every real workbook or drawing.
- Production load/capacity and the company landing page; its source/build was not provided.

Run the server-side checks in README.md before opening staff access. Passing local tests does not establish a completed live deployment.

## PPC view-only drawings — 2026-10-08

- Server suite: **154 passed**, one optional disposable-PostgreSQL integration test skipped. Client suite: **72 passed**, including eight DOM interaction tests for the new viewer. Both production builds passed; Vite retains the existing large-bundle advisory.
- Real two-page text/vector PDFs render to PNG with correct colors. Invalid PDFs, excessive page counts, oversized sources and invalid page requests fail closed. Direct original-PDF GET/HEAD, range/query variations and legacy outbox URLs return 403 for PPC before file storage is read. Designer original downloads and PPC STEP access remain available.
- All eight roles were checked against the page endpoints. Cached page responses still require a current session and an existing authorized part; logout, removed attachments and unpublished machines prevent further access.
- Workspace, saved-edit, individual-mail, combined-mail, replay and reconciliation responses withhold sharing URLs/IDs for view-only users. Outgoing fake-vendor emails and stored snapshots retain original links. Public PPC saves preserve private references and unchanged custom RFQ wording and reject altered Designer fields.
- DOM interaction checks cover page bounds, zoom/fit, keyboard focus/Escape, Designer download controls, busy retry, expired-session errors, rejection of PDF content from a page endpoint, request cancellation and object-URL cleanup. PPC never invokes the original-file helper or embeds a PDF.
- Desktop/phone and light/dark **visual review was not completed**: browser control repeatedly failed to initialize with a sandbox helper setup error, including after resetting the connection. DOM tests do not establish pixel-level layout correctness. Temporary preview processes and synthetic page files were removed. No real database records were changed or external emails sent.
- Restart/redeploy the API and client and refresh the signed-in permission profile. This restricts source-PDF access; screenshots and copies of rendered images remain possible. Docker/Linux rendering and live Cloudinary-backed viewer operation were not exercised in this milestone.


## Conditional reasons and Director vendors — 2026-10-08

- Client: **78 passed**; server: **185 passed**, with one optional disposable-PostgreSQL integration test skipped. Both production builds passed; Vite retains its existing large-chunk advisory.
- Reason checks cover blank fills, populated zero/false/literal dashes, mixed-save rollback, forward status jumps and delays, reversals, assignment/reassignment, route initialization and reset, same-name file replacements, and stale revisions. Initial uploads/addition-only workbooks are reason-free; corrections remain server-enforced. Workbook filenames alone do not trigger a reason.
- Director vendor checks cover all eight roles, unauthorized and foreign-origin requests, concurrent code allocation, validation, blank-contact fills, overwrite reasons, revisions, history, and PPC directory visibility. Existing mail snapshots and PDF access restrictions remain covered by regression tests. No real database reset or external mail was performed.
- Rendered UI tests cover the reason input's visibility/Save gating, accessible vendor creation, retained input after failure, and revision-bearing contact saves. Sidebar utilities center collapsed controls and remove submenu gap/chevron space.
- Desktop/phone and light/dark **visual review was not completed**: browser initialization failed twice with a trusted Node process/kernel error. Rendered UI tests do not prove pixel-level alignment. No temporary visual fixtures were created.
- Restart/redeploy the server and client, then refresh the session profile to see Director vendor permissions and the new controls. No database migration is required.

## DigitalOcean workflow-only deployment preparation — 2026-10-08

- Added a dedicated `workflow-only.conf` for the subdomain, keeping root/www hosting separate. The Compose environment remains in certificate-bootstrap mode until a certificate is issued. The production Cloudinary prefix defaults to `denso-workflow-production`.
- Added the Ubuntu/DigitalOcean guide, including official Docker installation for the Ubuntu 24.04.5 screenshot where Docker is missing, private configuration, DNS/firewall, accounts, HTTPS, backups, and release checks.
- The sequential startup helper was tested against a fake Docker executable: builds precede startup, production validation precedes database initialization, migrations follow readiness, failed checks stop startup, old Compose/full-domain configurations are rejected, and no seed/reset/volume deletion is invoked. Shell scripts passed Bash/sh syntax checks.
- Source packaging and credential preparation tests passed, covering current uncommitted source, private/generated-data exclusion, Linux line endings, symlink refusal, required build inputs, separate database passwords, no credential output, and refusal to overwrite credentials. **10 deployment-tool tests passed.** A source-only archive and checksum are generated in Git-ignored `deploy/releases/` for private upload; archives include a per-file hash manifest.
- Re-ran the application checks: **78 client tests passed; 185 server tests passed**, with one optional disposable-PostgreSQL integration test skipped. Both production builds passed; the existing Vite large-chunk advisory remains.
- CI now includes sequential Docker builds and disposable PostgreSQL/Nginx checks, runtime Argon2id/PDF rendering, writable private volumes, empty production state, HTTPS smoke checks, and backup creation. It uses dummy Cloudinary settings and a disposable certificate, without external storage/mail calls. **This new CI job has not been executed from this workspace.**
- **Docker is not installed locally.** Real image builds, Compose semantic/runtime checks, Nginx startup, Linux backup/timer operation, certificate issuance, live Cloudinary-backed workflows, and droplet resource usage remain unverified. No droplet access/IP has been supplied; no SSH connection, DNS change, production database initialization, account creation, public hosting, or real email sending has been performed by the agent.

### User-reported droplet Docker check — 2026-10-08

- User screenshots confirm Ubuntu 24.04.5 / amd64, Ubuntu-packaged Compose **2.40.3**, Buildx **0.30.1**, and a successfully pulled/executed `hello-world` container. The upstream Docker repository attempts were replaced by Ubuntu's packages after correcting package/image-name typing errors. The deployment guide now preserves this working installation.
- This is screenshot evidence of Docker operation only. The application images, SSH access, ports/firewall, domain routing, production PostgreSQL/Cloudinary, HTTPS, and backup/timers remain unverified by the agent.
