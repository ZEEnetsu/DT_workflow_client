import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import test from 'node:test';

const exec = promisify(execFile);
test('generates distinct private DB credentials without printing them or overwriting on retry', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'denso-prepare-test-'));
  try {
    await mkdir(path.join(root, 'scripts'));
    await copyFile(new URL('./prepare.mjs', import.meta.url), path.join(root, 'scripts/prepare.mjs'));
    await writeFile(path.join(root, 'app.env.example'), 'DATABASE_URL=postgresql://denso_app:REPLACE_WITH_ENCODED_PASSWORD@127.0.0.1:5432/denso_workflow\nAPP_ENV=production\n');
    const output = await exec(process.execPath, [path.join(root, 'scripts/prepare.mjs')]);
    const admin = (await readFile(path.join(root, 'secrets/postgres-password'), 'utf8')).trim();
    const app = (await readFile(path.join(root, 'secrets/app-db-password'), 'utf8')).trim();
    assert.match(admin, /^[a-f0-9]{64}$/);
    assert.match(app, /^[a-f0-9]{64}$/);
    assert.notEqual(admin, app);
    assert.ok(!output.stdout.includes(app) && !output.stdout.includes(admin));
    const env = await readFile(path.join(root, 'secrets/app.env'), 'utf8');
    assert.ok(env.includes(`${app}@db:5432`));
    assert.ok(!env.includes(admin));
    await assert.rejects(exec(process.execPath, [path.join(root, 'scripts/prepare.mjs')]), /Secrets already exist/);
    assert.equal(await readFile(path.join(root, 'secrets/app.env'), 'utf8'), env);
    assert.equal((await readFile(path.join(root, 'secrets/postgres-password'), 'utf8')).trim(), admin);
  } finally {
    assert.equal(path.dirname(root), path.resolve(os.tmpdir()));
    assert.ok(path.basename(root).startsWith('denso-prepare-test-'));
    await rm(root, { recursive: true, force: true });
  }
});
