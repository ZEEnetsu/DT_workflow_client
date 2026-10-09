const base = new URL(process.argv[2] ?? 'https://workflow.densotech.in');
if (base.protocol !== 'https:' && !['localhost', '127.0.0.1'].includes(base.hostname)) throw new Error('Public smoke checks require HTTPS.');
const checks = [
  ['/login', 200, 'text/html'],
  ['/designer', 200, 'text/html'],
  ['/ppc', 200, 'text/html'],
  ['/director', 200, 'text/html'],
  ['/api/health/live', 200, 'application/json'],
  ['/api/health/ready', 200, 'application/json'],
  ['/api/auth/me', 401, 'application/json'],
  ['/api/workspace', 401, 'application/json'],
  ['/api/projects', 401, 'application/json'],
  ['/api/vendors', 401, 'application/json'],
  ['/api/docs', 404],
];
let failures = 0;
for (const [pathname, expected, type] of checks) {
  try {
    const response = await fetch(new URL(pathname, base), { redirect: 'manual', signal: AbortSignal.timeout(15_000) });
    const ok = response.status === expected && (!type || response.headers.get('content-type')?.includes(type));
    if (!ok) failures++;
    console.log(`${ok ? 'PASS' : 'FAIL'} ${pathname}: ${response.status} (expected ${expected})`);
    await response.body?.cancel();
  } catch { failures++; console.error(`FAIL ${pathname}: request failed`); }
}
process.exitCode = failures ? 1 : 0;
