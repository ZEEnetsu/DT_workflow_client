import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { stageSource } from './package-source.mjs';

async function fixture(run) {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'denso-package-test-'));
  const root = path.join(directory, 'source');
  const target = path.join(directory, 'target');
  const put = async (relative, content = 'fixture') => {
    const file = path.join(root, relative);
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, content);
  };
  try {
    for (const file of ['client/Dockerfile', 'client/pnpm-lock.yaml', 'server/Dockerfile', 'server/pnpm-lock.yaml', 'deploy/compose.yaml', 'deploy/nginx/workflow-only.conf']) await put(file);
    await run({ root, target, put });
  } finally {
    assert.equal(path.dirname(directory), path.resolve(os.tmpdir()));
    assert.ok(path.basename(directory).startsWith('denso-package-test-'));
    await rm(directory, { recursive: true, force: true });
  }
}

test('packages current source and examples without private or generated records', () => fixture(async ({ root, target, put }) => {
  await put('client/src/uncommitted.ts', 'export const current = true;');
  await put('server/.env.example', 'CLOUDINARY_API_SECRET=');
  await put('deploy/app.env.example', 'APP_ENV=production');
  const forbidden = ['server/.env', 'client/.env.production', 'server/.data/part.json', 'server/outbox/mail.json', 'deploy/secrets/app.env', 'deploy/secrets/key.json', 'deploy/backups/record.json', 'deploy/certificates/key.pem', 'deploy/acme/token.json', 'deploy/releases/archive.json', 'deploy/site/index.html', 'client/node_modules/dependency.json', 'server/dist/main.js', 'server/src/key.pem', 'server/scripts/original.xlsx', 'unrelated.json'];
  for (const file of forbidden) await put(file, 'secret-must-not-be-exported');
  const manifest = await stageSource(root, target);
  assert.ok(manifest.some(file => file.path === 'client/src/uncommitted.ts'));
  assert.ok(manifest.some(file => file.path === 'server/.env.example'));
  for (const file of forbidden) assert.ok(!manifest.some(entry => entry.path === file), file);
  assert.equal(await readFile(path.join(target, 'client/src/uncommitted.ts'), 'utf8'), 'export const current = true;');
  const recorded = JSON.parse(await readFile(path.join(target, 'release-manifest.json'), 'utf8'));
  assert.deepEqual(recorded.files, manifest);
  assert.ok(manifest.every(file => /^[a-f0-9]{64}$/.test(file.sha256)));
}));

test('normalizes uploaded shell scripts without changing ordinary source', () => fixture(async ({ root, target, put }) => {
  await put('deploy/scripts/command.sh', '#!/bin/sh\r\necho ok\r\n');
  await put('client/src/code.ts', 'const x = 1;\r\n');
  await stageSource(root, target);
  assert.equal(await readFile(path.join(target, 'deploy/scripts/command.sh'), 'utf8'), '#!/bin/sh\necho ok\n');
  assert.equal(await readFile(path.join(target, 'client/src/code.ts'), 'utf8'), 'const x = 1;\r\n');
}));

test('refuses symlinked source directories rather than reading their target', () => fixture(async ({ root, target }) => {
  await mkdir(path.join(root, 'outside'), { recursive: true });
  await symlink(path.join(root, 'outside'), path.join(root, 'client/src'), process.platform === 'win32' ? 'junction' : 'dir');
  await assert.rejects(stageSource(root, target), /symbolic link/);
}));

test('fails if a required build input is missing', () => fixture(async ({ root, target }) => {
  await rm(path.join(root, 'server/pnpm-lock.yaml'));
  await assert.rejects(stageSource(root, target), { code: 'ENOENT' });
}));
