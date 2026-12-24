# DigitalOcean: workflow.densotech.in

This procedure is for a **fresh Ubuntu droplet**, a fresh application database, and **only `workflow.densotech.in`**. Keep `densotech.in`, `www`, and existing email records on their current hosting. No local database or uploaded files are copied. The production database starts without accounts, vendors, projects, or parts; create accounts individually, then let Director create vendors and publish the first project.

The latest screenshots show **Ubuntu 24.04.5 with Ubuntu-packaged Docker installed**, **Compose 2.40.3**, **Buildx 0.30.1**, and a successful `hello-world` container. That confirms the user's Docker installation test, not the application deployment. Skip Docker reinstallation on this droplet and continue with resource/port checks, firewall/DNS, and source upload below. Commands run in the droplet's root SSH session unless labelled Windows. On the 2 GB / 1 CPU plan, build sequentially and monitor memory. This is a small initial installation, not a verified capacity guarantee.

## 1. Install Docker on Ubuntu

**Already completed on the user's droplet.** Keep the working installation. Ubuntu's `docker.io`, `docker-compose-v2`, and `docker-buildx` packages are an alternative to Docker CE and use the same project Compose files. They require Ubuntu's Universe component. Verify Compose 2.24+ and container execution before continuing; do not mix the Ubuntu and Docker CE package sets.

For a different fresh server, the upstream Docker CE procedure is below, using [Docker's official Ubuntu repository](https://docs.docker.com/engine/install/ubuntu/). If Docker is already installed, inspect it before installing or replacing packages.

```bash
apt update
apt install -y ca-certificates curl
install -m 0755 -d /etc/apt/keyrings
curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
chmod a+r /etc/apt/keyrings/docker.asc

cat > /etc/apt/sources.list.d/docker.sources <<EOF
Types: deb
URIs: https://download.docker.com/linux/ubuntu
Suites: $(. /etc/os-release && echo "${UBUNTU_CODENAME:-$VERSION_CODENAME}")
Components: stable
Architectures: $(dpkg --print-architecture)
Signed-By: /etc/apt/keyrings/docker.asc
EOF

apt update
apt install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
systemctl enable --now docker
docker --version
docker compose version
docker run --rm hello-world
```

Require Compose **2.24 or newer**. Inspect resources and public-port use:

```bash
free -h
df -h
docker ps
ss -ltnp
```

Ports 80 and 443 must be available for this stack. Do not stop unrelated services merely to free ports.

## 2. Firewall and DNS

Attach a [DigitalOcean Cloud Firewall](https://docs.digitalocean.com/products/networking/firewalls/how-to/configure-rules/): inbound TCP 22 from your public IP, TCP 80 and 443 from everyone. Keep outbound DNS, HTTPS, and other required connectivity enabled. Do not expose 5432 or 3184. Docker-published ports can bypass UFW, so configure the cloud firewall too. Preserve SSH access while changing firewall rules.

At your **current authoritative DNS provider**, set an A record: `workflow` → the droplet IPv4, TTL 300. Remove a conflicting `workflow` CNAME or stale AAAA record. Do not change nameservers, root/www records, MX, or email TXT records. Wait for resolution:

```bash
getent ahostsv4 workflow.densotech.in
```

## 3. Upload the current source

In **Windows PowerShell**, from the project folder:

```powershell
node deploy/scripts/package-source.mjs
Get-ChildItem deploy/releases
```

The generated `.tar.gz` includes current source, including uncommitted files, plus a manifest of file hashes. It excludes `.env`, dependencies, builds, local records/uploads, mail artifacts, backups, and certificates. Shell/config files are normalized to Linux line endings. Keep the archive private; it contains application source. The archive and checksum are Git-ignored.

Upload that archive **and its `.sha256` file** to the droplet's `/root/` using SFTP or SCP. Replace both placeholders below, using the exact generated filename:

```powershell
scp "deploy/releases/ARCHIVE.tar.gz" "deploy/releases/ARCHIVE.tar.gz.sha256" root@YOUR_DROPLET_IP:/root/
```

In the **droplet**:

```bash
cd /root
sha256sum -c ARCHIVE.tar.gz.sha256
mkdir -p /opt/denso-workflow
tar -xzf ARCHIVE.tar.gz -C /opt/denso-workflow
cd /opt/denso-workflow
```

For this first deployment use a new application directory. If that path already contains a deployment, inspect and back it up first. The package contains no environment files or database volume, so it cannot migrate your development records.

## 4. Generate private configuration once

```bash
docker run --rm \
  -v /opt/denso-workflow:/work -w /work \
  node:22-bookworm-slim node deploy/scripts/prepare.mjs

chmod 700 deploy/secrets
chown 1000:1000 deploy/secrets/app.env
chmod 600 deploy/secrets/app.env
chmod 444 deploy/secrets/postgres-password deploy/secrets/app-db-password
cp deploy/.env.example deploy/.env
nano deploy/secrets/app.env
```

Preparation refuses to overwrite existing credentials. PostgreSQL initialization also only runs for a new empty volume; do not remove an existing volume to force it.

Fill in **only on the server**:

```dotenv
STORAGE_PROVIDER=cloudinary
CLOUDINARY_CLOUD_NAME=YOUR_CLOUD_NAME
CLOUDINARY_API_KEY=YOUR_API_KEY
CLOUDINARY_API_SECRET=YOUR_API_SECRET
CLOUDINARY_PREFIX=denso-workflow-production
```

Keep the generated `DATABASE_URL` with host **`db`**, and these defaults:

```dotenv
APP_ENV=production
PUBLIC_URL=https://workflow.densotech.in
ALLOWED_ORIGINS=https://workflow.densotech.in
COOKIE_SECURE=true
API_DOCS_ENABLED=false
MAIL_REQUIRES_AUTH=true
MAIL_MODE=preview
```

Leave Google credentials empty for now. Do not set `DEFAULT_USER_PASSWORD`. Save in Nano with Ctrl+O, Enter, Ctrl+X. Use [private Cloudinary setup](../docs/storage.md); do not make drawings public. New PDF/STEP uploads retain the 50 KB application limit; Excel limits are unchanged.

## 5. Build, migrate, and start the certificate bootstrap

```bash
cd /opt/denso-workflow
bash deploy/scripts/start-workflow.sh
```

This helper checks Compose/configuration, builds API **then** frontend, validates production configuration, waits for PostgreSQL, applies migrations, checks PostgreSQL/Cloudinary, and starts API/Nginx. It stops on the first failure. It does not reset records, create accounts, seed projects, issue certificates, or send email. A Cloudinary failure must be fixed before continuing; no alternate public storage is enabled automatically.

Manual equivalents are in [the general guide](README.md). If a build is killed for insufficient memory, build on a larger Linux machine/CI runner for the droplet's CPU architecture, or increase RAM. Do not repeatedly restart failed builds without inspecting memory and logs.

```bash
cd /opt/denso-workflow/deploy
docker compose --profile standalone ps
docker compose logs --tail=100 api
```

The bootstrap displays **HTTPS setup in progress** (HTTP 503). This is expected until the certificate is enabled.

## 6. Obtain and activate HTTPS

Only after DNS points to this droplet and inbound port 80 works, replace `YOUR_OPERATIONS_EMAIL`:

```bash
docker compose --profile tools run --rm --no-deps certbot \
  certonly --webroot -w /var/www/acme \
  --cert-name workflow.densotech.in -d workflow.densotech.in \
  --email YOUR_OPERATIONS_EMAIL --agree-tos --no-eff-email
```

After issuance succeeds, edit `deploy/.env` from the deployment directory:

```bash
nano .env
```

Set `WEB_CONFIG=workflow-only.conf`, then:

```bash
docker compose --profile standalone up -d --force-recreate --wait web
docker compose --profile standalone exec -T web nginx -t
```

Use **https://workflow.densotech.in/login**. Never select `production.conf` for this subdomain-only deployment; that configuration also expects a separately approved main-website migration.

## 7. Create individual accounts

From `/opt/denso-workflow/deploy`, choose a unique Director password (8–128 characters; prefer a password-manager generated password):

```bash
read -r -s -p 'Director password: ' account_password
printf '\n'
printf '%s\n' "$account_password" |
  docker compose run --rm --no-deps -T api \
  node --env-file=/run/secrets/app_env \
  dist/modules/identity/cli/create-user.js \
  --login director --name 'Director' --role director --password-stdin
unset account_password
```

Repeat with the person's login, name, own password, and role: `director`, `admin`, `designer`, `ppc`, `mechanist`, `quality`, `assembly`, or `electrical`. The command refuses duplicate logins. Do not run the demo seed or restore shared-password accounts into production.

## 8. Verify before staff access

```bash
docker run --rm \
  --mount type=bind,src=/opt/denso-workflow/deploy/scripts/smoke.mjs,dst=/smoke.mjs,readonly \
  node:22-bookworm-slim node /smoke.mjs https://workflow.densotech.in
```

Smoke checks cover SPA route refresh, liveness/readiness, unauthorized APIs (including vendors), and disabled docs. They do not submit records or send mail. Manually check Director creation/publication/vendors, Designer MFG and STD imports, private PDF/STEP reopening, PPC planning/view-only PDF, logout/RBAC, and persistence after `docker compose restart api db`. Do not use `down -v`.

## 9. Certificates and backups

```bash
cd /opt/denso-workflow/deploy
install -d -m 700 /etc/denso-workflow
install -m 600 backup.env.example /etc/denso-workflow/backup.env
install -m 644 \
  systemd/denso-workflow-backup.service \
  systemd/denso-workflow-backup.timer \
  systemd/denso-workflow-certificates.service \
  systemd/denso-workflow-certificates.timer \
  /etc/systemd/system/
systemctl daemon-reload
systemctl enable --now denso-workflow-backup.timer denso-workflow-certificates.timer
systemctl start denso-workflow-backup.service
systemctl list-timers 'denso-workflow-*'
journalctl -u denso-workflow-backup.service -n 30 --no-pager
```

Backups run daily at 02:30 IST to `/opt/denso-workflow/deploy/backups/`; certificate checks run twice daily. Transfer dumps/checksums privately off the droplet and test a restore into a disposable database. Configure encrypted rclone offsite copies separately using `/etc/denso-workflow/backup.env`; until then, these backups are **local only**. PostgreSQL dumps do not contain Cloudinary file bytes; keep an independent private asset backup too. Nothing automatically deletes old backups; monitor disk usage and review retention after a restore test.

## 10. Mail and updates

Initially, `preview` writes persistent mail artifacts without delivery. To use actual Gmail, configure `MAIL_MODE=google`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REFRESH_TOKEN`, `GOOGLE_DRIVE_FOLDER_ID`, `MAIL_FROM_ADDRESS`, and a controlled `MAIL_REDIRECT_TO` in `deploy/secrets/app.env` privately. Apply the configuration and refresh Nginx's upstream resolution:

```bash
docker compose up -d --force-recreate --wait api
docker compose --profile standalone exec -T web nginx -t
docker compose --profile standalone exec -T web nginx -s reload
```

Send one explicitly authorized test message before clearing the redirect and repeating these commands for vendor delivery. Production rejects simulated mode. Nonexistent vendor addresses cannot be made deliverable by deployment.

For updates: back up first, upload current source without private configuration, build sequentially, migrate, recreate the changed services, and repeat smoke checks. `start-workflow.sh` also supports this sequence once HTTPS is configured. Keep a prior verified image for rollback; database migrations may require forward repair.

### Temporarily unlock missing CAD files

After deploying both the API and web changes, preview an exact MFG model part, then grant one hour to upload only its missing STEP and DXF files:

```bash
cd /opt/denso-workflow
bash deploy/scripts/unlock-cad-upload.sh 5069 5069-001-001
bash deploy/scripts/unlock-cad-upload.sh 5069 5069-001-001 --apply
```

Check the displayed database target, part name, vendor lock, and missing file types before running `--apply`. Refresh the Designer page, select the files, review **Save all**, and save within one hour. Each successful file upload consumes its own grant. Existing files, PDF drawings, vendor commitments, completed orders, and sent emails are not changed by the grant.

From Windows CMD, use your configured SSH account and server address to run the same commands remotely:

```cmd
ssh USER@SERVER "cd /opt/denso-workflow && bash deploy/scripts/unlock-cad-upload.sh 5069 5069-001-001"
ssh USER@SERVER "cd /opt/denso-workflow && bash deploy/scripts/unlock-cad-upload.sh 5069 5069-001-001 --apply"
```

### Clear the Operation planning of one order

After deploying the API, preview PPC's Operation planning of one order (`5069` for the first order of model 5069, `5069-2` for the second), then clear it:

```bash
cd /opt/denso-workflow
bash deploy/scripts/clear-operation-plan.sh 5069
bash deploy/scripts/clear-operation-plan.sh 5069 --apply
```

The preview lists each part with its operations and machines and says whether it can be cleared. `--apply` removes, for that order only, each part's operations, their queued machine jobs, PPC's queue order and the machines' job order, and writes one history line per part. Parts stay In-house, ready to plan again; their old operation ids are never reused, and each part's revision moves on, so a page opened before the clear cannot save the old plan back (it asks to refresh).

This clears only planning, never shop-floor facts. If any part of the order has work running, paused, stopped or finished, recorded pieces or time, or pieces handed to Quality, nothing changes and the parts are named. Other orders, machine time totals, the work log, Quality, Assembly and part history are not touched.

To also remove the operation history of parts whose raw material is **Received** (In-house - Receiving), add `--with-history`:

```bash
bash deploy/scripts/clear-operation-plan.sh 5069 --with-history
bash deploy/scripts/clear-operation-plan.sh 5069 --with-history --apply
```

For those parts, `--apply` also removes:
- their machine jobs in any state: running, paused, stopped and finished jobs too. A shop-floor screen opened earlier is told the operation is no longer in the plan;
- their shop-floor work log;
- their operation lines in Part History. This covers operations and machines, shop-floor work, shift-end holds and earlier clears, in the history pages and in the `workflow_events` table, in the same transaction. A history entry that also recorded something else, such as Raw material status, keeps that part;
- the machine time their jobs counted.

No history line is added for them. A stopped job keeps its machine held, so clearing one frees the machine: during the shift the app then starts that machine's next ready job by itself, as it does after a finish. The preview names those jobs. Parts whose raw material is not Received are cleared as planning only, and their recorded work (running or not) still blocks the clear. Quality lots, receiving, Assembly and the parts themselves stay. Neither command takes a backup, and `--with-history` cannot be undone; run `bash deploy/scripts/backup-compose.sh` first if a copy is wanted. Refresh Operation planning afterwards.

From Windows: `ssh USER@SERVER "cd /opt/denso-workflow && bash deploy/scripts/clear-operation-plan.sh 5069"`.

On a development PC, the same command runs against the database in `server/.env`: `cd server`, then `pnpm operation-plan:clear 5069 --with-history` (add `--apply` to clear).

```bash
docker compose --profile standalone ps
docker stats --no-stream
free -h
df -h
```

Never run **`docker compose down -v`** for an update: it deletes persistent database volumes. Installation files and local test results do not prove a live deployment; verify actual droplet, DNS, HTTPS, storage, and backup operation separately.
