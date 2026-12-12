import { execSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import * as sdk from 'trek-plugin-sdk';

const { validateManifest } = sdk;

const root = resolve(__dirname, '..');
const require = createRequire(import.meta.url);

describe('build pipeline', () => {
  beforeAll(() => {
    execSync('npm run build', { cwd: root, stdio: 'pipe' });
  }, 60_000);

  it('builds a loadable plugin definition', () => {
    // trek-plugin-sdk@1.10.0 ships a CJS build that throws a TDZ ReferenceError on require()
    // (manifest.js: host_facts_js_5). The bundle keeps the SDK external, so hand it the working ESM build.
    const code = readFileSync(resolve(root, 'server/index.js'), 'utf8');
    const mod = { exports: {} as Record<string, unknown> };
    new Function('module', 'exports', 'require', code)(mod, mod.exports, (id: string) =>
      id === 'trek-plugin-sdk' ? sdk : require(id),
    );
    const plugin = mod.exports as { routes: unknown; exports: unknown };
    expect(Array.isArray(plugin.routes)).toBe(true);
    expect(typeof plugin.exports).toBe('object');
  });

  it('inlines the client and keeps the trek:ui marker', () => {
    const html = readFileSync(resolve(root, 'client/index.html'), 'utf8');
    expect(html).toContain('<!-- trek:ui -->');
    expect(html).not.toContain('<!-- app:script -->');
  });

  it('has a valid manifest', () => {
    const result = validateManifest(require('../trek-plugin.json'));
    expect(result.ok).toBe(true);
  });
});
