// CI only: run in the API runtime image against a disposable, freshly migrated database.
// Does not call Cloudinary, Gmail, or Drive, and does not create business records.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { writeFile, readFile, unlink } from 'node:fs/promises';
import { hash, verify, Algorithm } from '@node-rs/argon2';
import pg from 'pg';
import { createPdfPages } from './dist/modules/workflow/infrastructure/pdf-pages.js';
import { readState } from './dist/modules/workflow/application/state.js';

assert.equal(process.getuid(), 1000, 'API must run as its unprivileged node user.');
assert.equal(process.env.APP_ENV, 'production');
const password = randomUUID();
const passwordHash = await hash(password, { algorithm: Algorithm.Argon2id });
assert.ok(passwordHash.startsWith('$argon2id$'));
assert.equal(await verify(passwordHash, password), true);
assert.equal(await verify(passwordHash, 'different-password'), false);
console.log('PASS Linux Argon2id runtime.');

for (const directory of ['.data', 'outbox', '/tmp']) {
  const file = `${directory}/container-check-${randomUUID()}`;
  try {
    await writeFile(file, 'probe', { flag: 'wx' });
    assert.equal(await readFile(file, 'utf8'), 'probe');
  } finally { await unlink(file).catch(() => undefined); }
}
console.log('PASS writable private volumes and temporary filesystem.');

// A real small PDF exercises the production subprocess, PDFium WASM and PNG encoder.
const stream = '0 0 1 rg 10 10 50 50 re f';
const objects = [
  '<< /Type /Catalog /Pages 2 0 R >>',
  '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
  '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 100] /Contents 4 0 R >>',
  `<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}\nendstream`,
];
let pdf = '%PDF-1.4\n';
const offsets = [0];
for (const [index, object] of objects.entries()) {
  offsets.push(Buffer.byteLength(pdf));
  pdf += `${index + 1} 0 obj\n${object}\nendobj\n`;
}
const xref = Buffer.byteLength(pdf);
pdf += `xref\n0 ${offsets.length}\n0000000000 65535 f \n${offsets.slice(1).map(offset => `${String(offset).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
const pages = createPdfPages();
const load = async () => Buffer.from(pdf);
assert.deepEqual(await pages.manifest('ci-probe', load), { pageCount: 1 });
assert.deepEqual((await pages.page('ci-probe', 1, load)).subarray(0, 8), Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
console.log('PASS production PDF-to-PNG renderer in the container.');

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
try {
  const { rows } = await pool.query('select rolsuper, rolcreatedb, rolcreaterole from pg_roles where rolname = current_user');
  assert.deepEqual(rows[0], { rolsuper: false, rolcreatedb: false, rolcreaterole: false });
  assert.equal((await pool.query('select count(*)::int as count from users')).rows[0].count, 0);
  const { state } = await readState(pool);
  for (const field of ['machines', 'vendors', 'parts', 'emails', 'audit']) assert.equal(state[field].length, 0, `Fresh production ${field}`);
  console.log('PASS non-superuser database access and empty production workspace.');
} finally { await pool.end(); }
