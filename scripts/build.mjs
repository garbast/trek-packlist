import { build } from 'esbuild';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const at = (...p) => resolve(root, ...p);
// OUT_DIR builds elsewhere (the drift test compares that build with the committed bundles).
const outRoot = process.env.OUT_DIR ? resolve(process.env.OUT_DIR) : root;
const out = (...p) => resolve(outRoot, ...p);

await mkdir(out('server'), { recursive: true });
await mkdir(out('client'), { recursive: true });

await build({
  entryPoints: [at('src/server/index.ts')],
  outfile: out('server/index.js'),
  platform: 'node',
  format: 'cjs',
  bundle: true,
  external: ['trek-plugin-sdk'],
  target: 'node22',
  minify: false,
  // The host require()s the entry and expects the plugin definition itself, not { default }.
  footer: { js: 'module.exports = module.exports.default;' },
  logLevel: 'warning',
});

const client = await build({
  entryPoints: [at('src/client/main.tsx')],
  write: false,
  bundle: true,
  format: 'iife',
  jsx: 'automatic',
  jsxImportSource: 'preact',
  target: 'es2022',
  minify: false,
  logLevel: 'warning',
});

const marker = '<!-- app:script -->';
const template = await readFile(at('src/client/index.html'), 'utf8');
if (!template.includes(marker)) throw new Error(`Template is missing ${marker}`);
const js = client.outputFiles[0].text.replace(/<\/script/gi, '<\\/script');
// Function replacer: the bundle must not be interpreted as a replacement pattern ($&, $1 ...).
const html = template.replace(marker, () => `<script>\n${js}</script>`);
await writeFile(out('client/index.html'), html);
