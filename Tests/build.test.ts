import { execSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as sdk from 'trek-plugin-sdk';

const { validateManifest } = sdk;

const root = resolve(__dirname, '..');
const require = createRequire(import.meta.url);

const BUNDLES = ['server/index.js', 'client/index.html'];

describe('build pipeline', () => {
  // Build into a temp directory: the committed bundles must never be rewritten by the test run.
  const out = mkdtempSync(join(tmpdir(), 'trek-packlist-build-'));
  const committed = new Map<string, string>();

  beforeAll(() => {
    for (const file of BUNDLES) committed.set(file, readFileSync(resolve(root, file), 'utf8'));
    execSync('npm run build', { cwd: root, stdio: 'pipe', env: { ...process.env, OUT_DIR: out } });
  }, 60_000);

  afterAll(() => rmSync(out, { recursive: true, force: true }));

  it.each(BUNDLES)('committed %s is identical to a fresh build', (file) => {
    expect(readFileSync(join(out, file), 'utf8') === committed.get(file), `${file} is stale: run npm run build`).toBe(true);
  });

  it('leaves the committed bundles untouched', () => {
    for (const file of BUNDLES) expect(readFileSync(resolve(root, file), 'utf8') === committed.get(file)).toBe(true);
  });

  it('builds a loadable plugin definition', () => {
    // trek-plugin-sdk@1.10.0 ships a CJS build that throws a TDZ ReferenceError on require()
    // (manifest.js: host_facts_js_5). The bundle keeps the SDK external, so hand it the working ESM build.
    const code = readFileSync(join(out, 'server/index.js'), 'utf8');
    const mod = { exports: {} as Record<string, unknown> };
    new Function('module', 'exports', 'require', code)(mod, mod.exports, (id: string) =>
      id === 'trek-plugin-sdk' ? sdk : require(id),
    );
    const plugin = mod.exports as { routes: unknown; exports: unknown };
    expect(Array.isArray(plugin.routes)).toBe(true);
    expect(typeof plugin.exports).toBe('object');
  });

  it('inlines the client and keeps the trek:ui marker', () => {
    const html = readFileSync(join(out, 'client/index.html'), 'utf8');
    expect(html).toContain('<!-- trek:ui -->');
    expect(html).not.toContain('<!-- app:script -->');
  });

  it('has a valid manifest', () => {
    const result = validateManifest(require('../trek-plugin.json'));
    expect(result.ok).toBe(true);
  });
});
