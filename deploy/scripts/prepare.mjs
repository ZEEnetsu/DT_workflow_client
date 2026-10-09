import { randomBytes } from 'node:crypto';
import { mkdir, readFile, writeFile, access } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = fileURLToPath(new URL('..', import.meta.url));
const secrets = path.join(root, 'secrets');
const files = ['postgres-password', 'app-db-password', 'app.env'];
for (const file of files) {
  try { await access(path.join(secrets, file)); throw new Error('Secrets already exist. Refusing to replace database credentials; back up and rotate them deliberately.'); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
}
await mkdir(secrets, { recursive: true, mode: 0o700 });
await Promise.all(['backups', 'certificates', 'acme'].map(dir => mkdir(path.join(root, dir), { recursive: true, mode: dir === 'backups' ? 0o700 : 0o755 })));
const adminPassword = randomBytes(32).toString('hex');
const appPassword = randomBytes(32).toString('hex');
const template = await readFile(path.join(root, 'app.env.example'), 'utf8');
const appEnv = template.replace('REPLACE_WITH_ENCODED_PASSWORD@127.0.0.1', `${appPassword}@db`);
for (const [name, contents] of [['postgres-password', adminPassword], ['app-db-password', appPassword], ['app.env', appEnv]]) {
  // Parent is private (0700). PostgreSQL reads its mounted secrets as UID 999 inside the container.
  await writeFile(path.join(secrets, name), contents + '\n', { flag: 'wx', mode: name === 'app.env' ? 0o600 : 0o444 });
}
console.log('Private Compose credentials created. No passwords were printed.');
console.log('Fill Cloudinary cloud name, API key and API secret in deploy/secrets/app.env before starting the API.');
console.log('On Linux, allow the container node user (UID 1000) to read app.env; see deploy/README.md.');
