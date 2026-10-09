import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import { access, copyFile, lstat, mkdir, mkdtemp, open, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Use the working tree, including uncommitted source. Never archive the workspace wholesale.
const entries = [
  '.dockerignore', '.gitattributes', '.gitignore', 'README.md', '.github', 'docs', 'deploy',
  ...['src', 'public', 'scripts', 'Dockerfile', 'index.html', 'package.json', 'pnpm-lock.yaml', 'README.md', 'tsconfig.app.json', 'tsconfig.node.json', 'tsconfig.json', 'vite.config.ts'].map(name => `client/${name}`),
  ...['src', 'scripts', 'test', 'drizzle', 'assets', 'Dockerfile', 'package.json', 'pnpm-lock.yaml', 'README.md', '.env.example', 'tsconfig.json', 'vitest.config.ts', 'drizzle.config.ts'].map(name => `server/${name}`),
];
const excludedDirectories = new Set(['node_modules', 'dist', '.git', '.data', 'outbox', 'secrets', 'backups', 'certificates', 'acme', 'releases', 'site', 'coverage', '.ssh', '.aws', '.codex', '.agents', '.pnpm-store']);
const extensions = new Set(['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.json', '.yaml', '.yml', '.md', '.html', '.css', '.sql', '.conf', '.sh', '.service', '.timer', '.svg', '.png', '.jpg', '.jpeg', '.webp', '.gif', '.ico', '.woff', '.woff2', '.ttf']);
const rootNames = new Set(['Dockerfile', '.dockerignore', '.gitattributes', '.gitignore', '.env.example', 'app.env.example', 'backup.env.example']);
const normalize = new Set(['.sh', '.yaml', '.yml', '.conf', '.service', '.timer']);

export async function stageSource(root, destination) {
  const manifest = [];
  async function visit(relative) {
    const source = path.join(root, relative);
    let info;
    try { info = await lstat(source); } catch (error) { if (error.code === 'ENOENT') return; throw error; }
    if (info.isSymbolicLink()) throw new Error(`Refusing a symbolic link in deployment source: ${relative}`);
    const name = path.basename(relative);
    if (info.isDirectory()) {
      if (excludedDirectories.has(name.toLowerCase())) return;
      for (const child of (await readdir(source)).sort()) await visit(path.join(relative, child));
      return;
    }
    if (!info.isFile() || (name.toLowerCase().startsWith('.env') && name !== '.env.example')) return;
    const extension = path.extname(name);
    if (!rootNames.has(name) && !extensions.has(extension)) return;
    const target = path.join(destination, relative);
    await mkdir(path.dirname(target), { recursive: true });
    if (normalize.has(extension) || name === 'Dockerfile') {
      await writeFile(target, (await readFile(source, 'utf8')).replace(/\r\n/g, '\n'), { mode: extension === '.sh' ? 0o755 : 0o644 });
    } else {
      await copyFile(source, target);
    }
    const bytes = await readFile(target);
    manifest.push({ path: relative.split(path.sep).join('/'), bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') });
  }
  for (const entry of entries) await visit(entry);
  for (const required of ['client/Dockerfile', 'client/pnpm-lock.yaml', 'server/Dockerfile', 'server/pnpm-lock.yaml', 'deploy/compose.yaml', 'deploy/nginx/workflow-only.conf']) {
    await access(path.join(destination, required));
  }
  manifest.sort((a, b) => a.path.localeCompare(b.path));
  await writeFile(path.join(destination, 'release-manifest.json'), JSON.stringify({ createdAt: new Date().toISOString(), files: manifest }, null, 2) + '\n');
  return manifest;
}

async function packageSource() {
  const root = fileURLToPath(new URL('../..', import.meta.url));
  const outputDir = path.join(root, 'deploy', 'releases');
  await mkdir(outputDir, { recursive: true, mode: 0o700 });
  const name = `denso-workflow-${new Date().toISOString().replace(/[:.]/g, '-')}.tar.gz`;
  const output = path.join(outputDir, name);
  const staging = await mkdtemp(path.join(os.tmpdir(), 'denso-release-'));
  let reserved = false;
  try {
    const manifest = await stageSource(root, staging);
    // Refuse to overwrite a previous release, including through a symlink.
    const handle = await open(output, 'wx', 0o600);
    await handle.close();
    reserved = true;
    await new Promise((resolve, reject) => {
      const child = spawn('tar', ['-czf', output, '-C', staging, '.'], { stdio: 'inherit', shell: false });
      child.on('error', reject);
      child.on('exit', code => code === 0 ? resolve() : reject(new Error(`Source archive failed (exit ${code}).`)));
    });
    const hash = createHash('sha256').update(await readFile(output)).digest('hex');
    await writeFile(`${output}.sha256`, `${hash}  ${name}\n`, { flag: 'wx', mode: 0o600 });
    console.log(`Packaged ${manifest.length} source files: ${output}`);
    console.log('Credentials, local records, uploads, backups, certificates, and generated dependencies are excluded.');
  } catch (error) {
    if (reserved) await rm(output, { force: true });
    throw error;
  } finally {
    // Only remove the absolute temporary directory created by this invocation.
    if (path.dirname(staging) !== path.resolve(os.tmpdir()) || !path.basename(staging).startsWith('denso-release-')) throw new Error('Unexpected staging path.');
    await rm(staging, { recursive: true, force: true });
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await packageSource();
}
