import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import test from 'node:test';

const exec = promisify(execFile);
const bash = process.env.DENSO_TEST_BASH ?? 'bash';
const unixPath = value => value.replace(/\\/g, '/');
async function runFixture(options = {}) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'denso-start-test-'));
  try {
    await mkdir(path.join(root, 'deploy/scripts'), { recursive: true });
    await mkdir(path.join(root, 'bin'));
    await mkdir(path.join(root, 'deploy/secrets'));
    for (const file of ['postgres-password', 'app-db-password', 'app.env']) await writeFile(path.join(root, 'deploy/secrets', file), 'test-only');
    await writeFile(path.join(root, 'deploy/.env'), `WEB_CONFIG=${options.config ?? 'bootstrap.conf'}\n`);
    await copyFile(new URL('./start-workflow.sh', import.meta.url), path.join(root, 'deploy/scripts/start-workflow.sh'));
    await writeFile(path.join(root, 'bin/docker'), `#!/bin/bash
set -eu
printf '%s\\n' "$*" >> "$MOCK_LOG"
if [[ "$*" == 'compose version --short' ]]; then printf '%s\\n' "$MOCK_VERSION"; fi
if [[ -n "$MOCK_FAILURE" && "$*" == *"$MOCK_FAILURE"* ]]; then exit 42; fi
`, { mode: 0o755 });
    const log = path.join(root, 'commands.log');
    let failure;
    try {
      await exec(bash, ['-c', 'export PATH="$(cd "$1" && pwd)/bin:$PATH"; export MOCK_LOG="$(cd "$1" && pwd)/commands.log"; exec bash "$2"', '_', unixPath(root), unixPath(path.join(root, 'deploy/scripts/start-workflow.sh'))], {
        env: { ...process.env, MOCK_VERSION: options.version ?? '2.24.0', MOCK_FAILURE: options.fail ?? '' },
        timeout: 20_000,
      });
    } catch (error) { failure = error; }
    return { failure, commands: (await readFile(log, 'utf8')).trim().split('\n') };
  } finally {
    assert.equal(path.dirname(root), path.resolve(os.tmpdir()));
    assert.ok(path.basename(root).startsWith('denso-start-test-'));
    await rm(root, { recursive: true, force: true });
  }
}

test('builds sequentially, waits for DB before migration, and never seeds/resets', async () => {
  const { failure, commands } = await runFixture();
  assert.equal(failure, undefined);
  const index = suffix => commands.findIndex(command => command.endsWith(suffix));
  assert.ok(index('build api') < index('--profile standalone build web'));
  assert.ok(index('--profile standalone build web') < index('dist/cli/deployment-check.js'));
  assert.ok(index('up -d --wait db') < index('dist/cli/migrate.js'));
  assert.ok(index('dist/cli/migrate.js') < index('dist/cli/deployment-check.js --services'));
  assert.ok(index('dist/cli/deployment-check.js --services') < index('up -d --wait api'));
  assert.ok(index('up -d --wait api') < index('--profile standalone up -d --wait web'));
  assert.ok(commands.every(command => !/seed|reset|down|prune|certonly/.test(command)));
});

test('stops after a failed service check instead of starting API or web', async () => {
  const { failure, commands } = await runFixture({ fail: 'dist/cli/deployment-check.js --services' });
  assert.ok(failure);
  assert.ok(!commands.some(command => command.endsWith('up -d --wait api') || command.endsWith('up -d --wait web')));
});

test('rejects incomplete production configuration before initializing the database', async () => {
  const { failure, commands } = await runFixture({ fail: 'dist/cli/deployment-check.js' });
  assert.ok(failure);
  assert.ok(!commands.some(command => command.endsWith('up -d --wait db') || command.includes('dist/cli/migrate.js')));
});

test('rejects old Compose before any build or migration', async () => {
  const { failure, commands } = await runFixture({ version: 'v2.23.3' });
  assert.ok(failure);
  assert.deepEqual(commands, ['compose version --short']);
});

test('rejects the full-domain configuration before any build', async () => {
  const { failure, commands } = await runFixture({ config: 'production.conf' });
  assert.ok(failure);
  assert.ok(!commands.some(command => command.includes('build') || command.includes('migrate')));
});
