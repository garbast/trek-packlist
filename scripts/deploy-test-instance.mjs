// Packs both Gear Closet plugins and installs them into the local test instance
// through TREK's admin API: upload (overwrites an existing id), activate, and the
// shared bridge secret in both. Run via `npm run deploy:test-instance`.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ORDER = [
  ['core', 'trek-packlist'],
  ['trip', 'trek-packlist-trip'],
];

/** Every deploy uploads both plugins (idempotent overwrite) and re-applies
 * activation and config, core first because the trip plugin depends on it. */
export function planDeploy(_state) {
  return ORDER.flatMap(([key]) => [`upload-${key}`, `activate-${key}`, `config-${key}`]);
}

/** Console line for a step; configuration values are never printed. */
export function formatStep(step, config) {
  const keys = config ? ` (${Object.keys(config).join(', ')} set)` : '';
  return `→ ${step}${keys}`;
}

function readEnv(file) {
  return Object.fromEntries(
    readFileSync(file, 'utf8').split('\n').filter((l) => l.includes('=')).map((l) => {
      const i = l.indexOf('=');
      return [l.slice(0, i).trim(), l.slice(i + 1).trim()];
    }),
  );
}

function pack(repo, outDir) {
  execFileSync('npm', ['run', '-s', 'build'], { cwd: repo, stdio: 'inherit' });
  const out = join(outDir, `${repo.split('/').pop()}.zip`);
  execFileSync('npx', ['trek-plugin-sdk', 'pack', '--out', out], { cwd: repo, stdio: 'inherit' });
  return out;
}

async function main() {
  const args = process.argv.slice(2);
  const opt = (name, fallback) => {
    const i = args.indexOf(name);
    return i >= 0 ? args[i + 1] : fallback;
  };
  const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  const base = opt('--base', 'https://trek.localhost');
  const repos = { core: root, trip: resolve(opt('--trip-repo', join(root, '..', 'TREK-packlist-trip'))) };
  const env = readEnv(join(root, 'dev/test-instance/.env'));
  if (!env.ADMIN_PASSWORD || !env.BRIDGE_SECRET) throw new Error('dev/test-instance/.env lacks ADMIN_PASSWORD or BRIDGE_SECRET — run npm run test-instance:setup');

  const login = await fetch(`${base}/api/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: base },
    body: JSON.stringify({ email: 'admin@trek.localhost', password: env.ADMIN_PASSWORD }),
  });
  if (!login.ok) throw new Error(`login failed: HTTP ${login.status}`);
  const cookie = login.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
  const api = async (method, path, body) => {
    const res = await fetch(`${base}${path}`, {
      method,
      headers: body instanceof FormData ? { cookie, origin: base } : { cookie, origin: base, 'content-type': 'application/json' },
      body: body instanceof FormData ? body : body === undefined ? undefined : JSON.stringify(body),
    });
    if (!res.ok) throw new Error(`${method} ${path}: HTTP ${res.status} ${await res.text()}`);
    return res.json().catch(() => null);
  };

  const state = await api('GET', '/api/admin/plugins');
  const installed = Object.fromEntries((state?.plugins ?? []).map((p) => [p.id, { active: !!p.active }]));
  const outDir = mkdtempSync(join(tmpdir(), 'packlist-deploy-'));
  const config = { bridgeSecret: env.BRIDGE_SECRET };

  for (const step of planDeploy({ installed })) {
    const [action, key] = step.split('-');
    const id = ORDER.find(([k]) => k === key)[1];
    console.log(formatStep(step, action === 'config' ? config : undefined));
    if (action === 'upload') {
      const form = new FormData();
      form.append('file', new Blob([readFileSync(pack(repos[key], outDir))]), `${id}.zip`);
      await api('POST', '/api/admin/plugins/upload', form);
    } else if (action === 'activate') {
      await api('POST', `/api/admin/plugins/${id}/activate`, { consent: true });
    } else {
      await api('PUT', `/api/admin/plugins/${id}/config`, config);
    }
  }
  console.log('Deployed trek-packlist and trek-packlist-trip.');
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  main().catch((e) => {
    console.error(e.message);
    process.exit(1);
  });
}
