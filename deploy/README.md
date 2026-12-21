# Denso Tech deployment

This repository is prepared for `workflow.densotech.in`, PostgreSQL, and private Cloudinary storage. Choose **one** route: existing SPanel (A), or a standalone Linux VPS (B). These instructions do not provision a server, alter DNS, send live email, or copy the local database automatically.

For the selected **DigitalOcean 2 GB / 1 CPU Ubuntu droplet with a fresh database**, follow [the workflow-only deployment guide](DIGITALOCEAN.md). It includes official Docker installation, a private source archive, sequential builds, and `nginx/workflow-only.conf`; the main website remains on its existing host. Start with light usage and monitor resources; the larger capacity below is a recommendation rather than a minimum needed to start.

## Requirements and release safeguards

- Recommended initial capacity: 2 vCPU, 8 GB RAM, 100 GB SSD; measure actual CPU, memory, disk and response time after launch.
- Native installation: supported Linux, Node 22.12+ within the Node 22 line, pnpm 10.11.0, PostgreSQL, Nginx or provider-managed proxy, and SSH. Use patched Node/PostgreSQL releases.
- Container installation: Docker Engine with Compose v2.24+ and administrator access. Use reviewed image digests for a production release after image build/validation; the supplied major-version tags receive security updates.
- Access to authoritative DNS for `densotech.in`. Preserve existing MX/TXT email records.
- Check existing AAAA records too: stale IPv6 destinations can break HTTPS issuance or send some visitors to the old host. Permit outbound HTTPS to Cloudinary, Google (when used), and required package/image registries.
- A Cloudinary product environment with server-side credentials, authenticated asset access, and usage monitoring. Configure a separate private offsite backup destination; keep drawing links inside the protected application.
- Production requires individual account passwords, secure cookies, PostgreSQL, configured Cloudinary credentials, and an HTTPS browser origin. It rejects shared demo passwords and simulated mail.
- Back up existing website files and databases before moving the root-domain DNS. Do not run the workflow reset script on the server or delete database volumes.
- Repository files are private application files. Only the built client assets belong in the public document root.

The current company landing page is not included in this repository. `site/` is a mount point for its existing **static build**, not a new landing-page implementation. Keep WordPress/PHP on its current host unless its separate runtime/database is migrated too.

## Cloudinary storage

1. Follow [private storage setup](../docs/storage.md): obtain the cloud name, API key and API secret, and add them only to the server runtime environment.
2. Set `STORAGE_PROVIDER=cloudinary` and a stable `CLOUDINARY_PREFIX`. Use a different prefix or product environment for staging.
3. Enable PDF/ZIP delivery in the Cloudinary product environment Security settings if required by the free account. Uploads remain authenticated raw assets.
4. Monitor Cloudinary file-size and monthly-credit limits; application limits do not override the account plan.
5. Keep independent verified backups of assets and PostgreSQL. Do not expire historical files referenced by audit records.

The server uploads and downloads Cloudinary assets privately. No unsigned upload preset, browser SDK or public delivery URL is used. Gmail mode still shares relevant files through Google Drive; changing private storage does not change the mail adapter. Local storage remains available for demo/testing, and old local files are retained for compatibility.

## A. Existing SPanel: use its web server

The screenshot showed account `/home/densotechin` and assigned backend port **3184**. Adapt these paths if the account differs. Do not install a second web server on ports 80/443 alongside SPanel.

### Build and configure

Upload/clone the source to `/home/densotechin/apps/denso-workflow` outside the public document root. Install Linux dependencies; do not transfer Windows `node_modules`.

```bash
cd /home/densotechin/apps/denso-workflow/server
pnpm install --frozen-lockfile
pnpm build
cp ../deploy/app.env.example .env
chmod 600 .env
```

Edit `.env` privately: PostgreSQL URL, Cloudinary cloud name/API credentials, and Google credentials. Leave `MAIL_MODE=preview` for initial verification. Before enabling `MAIL_MODE=google`, authorize the current PPC account and a separate shared Purchase account using the same OAuth client. Set `MAIL_FROM_ADDRESS` / `GOOGLE_REFRESH_TOKEN` for PPC and `PURCHASE_MAIL_FROM_ADDRESS` / `PURCHASE_GOOGLE_REFRESH_TOKEN` for Purchase. Run `pnpm google:auth --purchase` for the second account, then `pnpm mail:check` to verify both identities. Resolve uncertain STD sends in the former PPC mailbox before cutover. Do not set `DEFAULT_USER_PASSWORD`. Environment values must be loaded **before module initialization**; the provided startup command does this.

Have the provider create `denso_workflow` owned by a dedicated non-superuser `denso_app`. If PostgreSQL is unavailable locally, use a provider-supported external PostgreSQL service with verified TLS. Do not disable certificate verification; use the provider's CA configuration if required.

```bash
pnpm db:migrate:production
pnpm deployment:check --services
mkdir -p .data outbox
cd ../client
pnpm install --frozen-lockfile
pnpm build
```

Copy **contents** of `client/dist/` to SPanel's document root for `workflow.densotech.in`. The backend is separately started from `server/`:

```bash
node --env-file=.env dist/main.js
```

Application executable: `/home/densotechin/apps/denso-workflow/server/dist/main.js`; working directory: its `server/` directory; port: 3184. If Node.js Manager cannot set working directory/preloaded environment or routes the entire domain to the API, ask the provider to use the included PM2 configuration or systemd service and manage `/api` routing separately.

- `ecosystem.config.cjs`: PM2 configuration for the account shown. Enable process restart on reboot through your provider.
- `systemd/denso-workflow.service`: alternative native service. Edit user, group, Node path and directories; create writable directories before enabling. Use **one** process manager.
- `nginx/spanel-workflow.locations.conf`: provider-managed fragment inside the workflow HTTPS virtual host. It preserves `/api`, supports 60 MiB HTTP request bodies, and falls back to `index.html` for React routes.
- SPanel may use Apache/OpenLiteSpeed instead of Nginx. The provider must implement equivalent routing; do not paste Nginx syntax into Apache or `.htaccess`.
- Trust only the actual backend-facing proxy IPs/CIDRs. For direct local Nginx the example trusts loopback. A Docker/SPanel combination needs the container gateway subnet noted in route B. If Cloudflare is later enabled, first configure verified real-client-IP handling at the edge.

Create the DNS `workflow` A record, enable SPanel HTTPS and certificate renewal, and run the smoke check below. Main-domain hosting remains on the existing provider until its website files are deliberately migrated.

## B. Standalone VPS: Docker Compose

These commands assume the repository is at `/opt/denso-workflow` and no existing web server owns ports 80/443. Copy secrets only over a private channel. Do not run this stack on an SPanel server's public ports without provider coordination.

### Prepare private configuration

```bash
cd /opt/denso-workflow
node deploy/scripts/prepare.mjs
```

This creates unique PostgreSQL administrator/application passwords and `deploy/secrets/app.env`; it refuses to overwrite existing credentials. Fill in the three Cloudinary credentials in that file.

```bash
sudo chmod 700 deploy/secrets
sudo chown 1000:1000 deploy/secrets/app.env
sudo chmod 600 deploy/secrets/app.env
sudo chmod 444 deploy/secrets/postgres-password deploy/secrets/app-db-password
cp deploy/.env.example deploy/.env
```

The PostgreSQL secret files are readable inside its container; their host parent remains private. The API runs as UID 1000 and reads only its own mounted secret. Use root or the owner when running Compose if necessary. Local Compose secrets are protected files, not a managed encrypted secret vault.

`app.env` uses database host `db`. The API has an internal bind address supplied by Compose; only `127.0.0.1:3184` is published on the host. PostgreSQL has no public port. `172.30.10.0/24` is the dedicated proxy network: change both Compose IPAM and trusted proxy CIDR if it conflicts with another network.

### Build and initialize

```bash
cd /opt/denso-workflow/deploy
docker compose build api
docker compose --profile standalone build web
docker compose up -d --wait db
docker compose run --rm --no-deps api node --env-file=/run/secrets/app_env dist/cli/migrate.js
docker compose run --rm --no-deps api node --env-file=/run/secrets/app_env dist/cli/deployment-check.js --services
docker compose up -d --wait api
docker compose --profile standalone up -d --wait web
```

PostgreSQL initialization creates a dedicated non-superuser application role only on the first empty volume. Editing password files later does **not** rotate the database password; rotate it inside PostgreSQL and update the corresponding runtime secret together.

### Domain and certificate bootstrap

Point `workflow` to the VPS. Point `@` and `www` only when the existing static landing-page build is copied into `deploy/site/` and its DNS move is approved. Initial `bootstrap.conf` serves certificate challenges and returns 503 for the app until HTTPS is ready.

For a full-domain migration, issue a certificate covering all three names:

```bash
docker compose run --rm --no-deps certbot certonly --webroot -w /var/www/acme \
  --cert-name workflow.densotech.in \
  -d workflow.densotech.in -d densotech.in -d www.densotech.in \
  --email YOUR_OPERATIONS_EMAIL --agree-tos --no-eff-email
```

If the main website remains elsewhere, issue **only** `-d workflow.densotech.in` and select the supplied `nginx/workflow-only.conf`. Do not move root DNS just to obtain a certificate.

Change `WEB_CONFIG=workflow-only.conf` in `deploy/.env` for subdomain-only hosting (`production.conf` is for an approved full-domain migration), then:

```bash
docker compose --profile standalone up -d --force-recreate web
docker compose --profile standalone exec -T web nginx -t
```

The standalone web server serves the static landing page and React build separately. Its proxy keeps `/api` intact and overwrites incoming forwarded headers. The bootstrap/production files are intended for direct internet-facing Nginx.

## Individual accounts

Create a unique password for each named person. Provision Director, Designer, PPC, Developer and other roles separately. Do not run the demo seed in production, and do not restore shared-password demo accounts for staff use without explicitly changing their passwords and revoking old sessions.

Example for the container deployment (Bash; password stays out of arguments/history):

```bash
read -r -s -p 'Director password: ' account_password; printf '\n'
printf '%s\n' "$account_password" | docker compose run --rm --no-deps -T api \
  node --env-file=/run/secrets/app_env dist/modules/identity/cli/create-user.js \
  --login director --name 'Director' --role director --password-stdin
unset account_password
```

For native/SPanel use the same compiled CLI with `node --env-file=.env`, from `server/`, and pipe the password similarly. Repeat with the exact role names `developer`, `director`, `designer`, `ppc`, `mechanist`, `quality`, `assembly`, `electrical`. A `developer` account can't hold another role. Developer accounts are created only here.

Staff logins belong to employees. The Director adds each person in **Employees** (EMP Id, name, phone, email, role); the Developer then creates their login from **Accounts › New account**. The login ID is the EMP Id (any case), and the name, email and role come from the record, so they change only there. Putting a record on hold, deleting it or giving it a record-only role disables the login and signs the person out. The Job floor screen login is created there too, outside the directory. An account made earlier with this command keeps working until the Developer links it to its employee (**Link…**): it then takes the EMP Id as its login ID and is signed out, so tell the holder the new ID; the password stays.

## Developer panel and device lock

The Accounts page can rename an account that is not linked to an employee (its display name and login ID); changing the login ID signs it out everywhere, so give the holder the new ID. A linked login's name, email and role come from the employee record. To permanently delete an account, disable it first, then type its login ID in the delete confirmation. Its sessions, device links and password history are removed, while business history and the security log remain. Creating an account and resetting its password both default to requiring a new password at the next sign-in; untick that option to let the holder keep the password provided. Developer accounts remain managed through SSH only for these account changes.

Every account, the Director's and the Developer's included, can be limited to the browsers ("devices") the Developer approved. A browser can't read a PC's MAC address, so a device is one browser profile on one PC: a fingerprint of the machine plus a key the browser can't export. Chrome and Edge on the same PC are two devices; clearing site data or a private window means approving it again.

Going live (migration 0005 runs with the normal `start-workflow.sh`; existing `admin` accounts become `developer` accounts and the lock starts in **Watch**):

1. Create the Developer account if there is none (the command above with `--role developer`). Sign in and set its email on the Accounts page: security alerts go there.
2. Let everyone work for a few days. Watch never blocks; each PC appears under **Devices › Seen in Watch** with the accounts that used it, and the Security log shows what Enforce would refuse.
3. **Approve as seen**, naming each device. Add allowed IPs or hours per account where wanted (the office IP is dynamic: blocked IPs get an "Allow this IP" button in the log).
4. Make sure your own device is approved for your account, then switch **Security settings › Device lock** to **Enforce**. The panel lists the accounts that will be blocked and refuses the switch if it would lock you out.

From then on an unapproved browser shows a request screen with a code; it appears in **Devices › Pending** and the Developer approves it for any accounts.

Recovery and the first approval go through the server only (container shown; native: `node --env-file=.env dist/modules/identity/cli/security.js …` from `server/`):

```bash
security() { docker compose run --rm --no-deps -T api node --env-file=/run/secrets/app_env dist/modules/identity/cli/security.js "$@"; }
security device:list
security device:approve --code K7P-4QX --login zee.dev --name 'Zee laptop'   # request or changed device
security mode --set watch                                                     # lift the lock
read -r -s -p 'New password: ' pw; printf '\n'; printf '%s\n' "$pw" | security password --login zee.dev --password-stdin; unset pw
security status --login zee.dev --set active
security rules --login zee.dev --clear                                        # remove network/hours rules
```

The IP rules rely on Nginx passing the real client address (`X-Forwarded-For $remote_addr` with the `TRUST_PROXY` setting). If Cloudflare or another proxy is put in front later, configure its real-IP handling first, or every request will appear to come from the proxy.

## Backups, certificates, and recovery

Configure `backup.env.example` as `/etc/denso-workflow/backup.env` (root-owned 0600). Backups are local by default. For independent offsite transfer, install rclone on the host, configure a private encrypted remote separately, protect its config with 0600 permissions, and set `BACKUP_REMOTE` plus `RCLONE_CONFIG`. Keep backup credentials separate from application credentials. Install the backup service/timer from `systemd/`, adapting the repository path. The timer runs daily at 02:30 IST. For native PostgreSQL change the service's ExecStart to `backup-native.sh`; install a matching/newer `pg_dump` client and a root-owned 0600 `PGPASSFILE`.

Compose backups use the PostgreSQL 17 client, write a private custom-format dump, verify its table of contents and produce a SHA-256 checksum. `backup-offsite.sh` optionally transfers dump/checksum to the configured rclone remote; without `BACKUP_REMOTE`, it explicitly reports local-only storage. Cloudinary is not a database-backup destination. Configure and verify offsite recovery before staff access. No backup is automatically deleted. Review local and offsite retention after a successful restore test; monitor both backup failures and disk usage.

For standalone HTTPS install the certificate service/timer too; it checks renewals twice daily and reloads Nginx only after configuration validation. SPanel mode uses SPanel's certificate renewal instead. After setting up units:

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now denso-workflow-backup.timer
# Standalone mode only:
sudo systemctl enable --now denso-workflow-certificates.timer
```

Test an actual restore into a **separate disposable database** before staff access: verify the checksum, restore with `pg_restore --no-owner --exit-on-error`, inspect account/project/part history, and confirm referenced Cloudinary and legacy local files open. The dump contains password hashes and personal/business data; keep it private. Never restore over the active database as a test. A PostgreSQL dump does not contain Cloudinary file bytes; maintain and verify a separate asset backup/export and retention policy.

## Verification and first release

```bash
cd /opt/denso-workflow
node deploy/scripts/smoke.mjs https://workflow.densotech.in
```

Checks cover React route refresh, API readiness, unauthorized access, and disabled API docs. They do not send email or submit business records. Then verify all roles, logout, Director creation/publication, both workbook imports, PDF/STEP/image upload/download after restart, and private-file denial for unauthorized users. Verify bulk RFQs in preview first, then perform an explicitly authorized live Gmail test with `MAIL_REDIRECT_TO` set to a controlled inbox. Clear the redirect deliberately only after vendor addresses and delivery have been reviewed.

Production mail supports `preview` or configured `google`; simulated status is staging-only. HTTPS hosting does not itself fix Google OAuth verification, token expiry, sender limits, or recipient deliverability.

## Updates and operational limits

Run tests/builds (the included GitHub workflow checks both projects), back up first, build new images, run the migration command once, recreate API/web, and repeat smoke checks. Keep the previous application image and client release for rollback; database migrations may require forward repair rather than rollback. Do not change PostgreSQL major tags on an existing volume without a planned database upgrade. Never use `docker compose down -v` for routine updates.

This single-VPS design is not high availability. VPS failure stops the API/database; independent Cloudinary files and offsite dumps support recovery. Measure load before promising a staff count or response-time target. Firewall public access to 80/443 and controlled SSH, monitor service health/disk/memory, restrict deployment privileges, and keep credentials out of Git, Docker build contexts, frontend builds, and logs.
