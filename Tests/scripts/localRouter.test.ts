import { execFileSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const SCRIPT = join(__dirname, '../../dev/local-router/local-router');

/** Runs `local-router ensure` with fake docker and mkcert binaries; returns exit code and stderr. */
function ensureWith(mkcert: string, caFiles: string[]): { code: number; stderr: string } {
  const dir = mkdtempSync(join(tmpdir(), 'local-router-'));
  const bin = join(dir, 'bin');
  const caroot = join(dir, 'ca');
  mkdirSync(bin);
  mkdirSync(caroot);
  for (const f of caFiles) writeFileSync(join(caroot, f), '');
  const fake = (name: string, body: string) => {
    writeFileSync(join(bin, name), `#!/usr/bin/env bash\n${body}\n`);
    chmodSync(join(bin, name), 0o755);
  };
  fake('docker', 'exit 0');
  fake('mkcert', `[ "$1" = "-CAROOT" ] && { echo "${caroot}"; exit 0; }\n${mkcert}`);
  try {
    execFileSync('bash', [SCRIPT, 'ensure', 'app.localhost'], {
      env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, LOCAL_ROUTER_HOME: join(dir, 'home') },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    return { code: 0, stderr: '' };
  } catch (err) {
    const e = err as { status: number; stderr: Buffer };
    return { code: e.status, stderr: e.stderr.toString() };
  }
}

describe('local-router ensure', () => {
  it('says how to fix it when mkcert cannot sign a certificate', () => {
    const failing = 'echo "ERROR: failed to read the CA key: open rootCA-key.pem: no such file" >&2; exit 1';
    const { code, stderr } = ensureWith(failing, ['rootCA.pem']);
    expect(code).not.toBe(0);
    expect(stderr).toContain('could not create a certificate for app.localhost');
    expect(stderr).toContain('rootCA-key.pem');
  });

  it('asks for mkcert -install when there is no local CA', () => {
    const { code, stderr } = ensureWith('exit 0', []);
    expect(code).not.toBe(0);
    expect(stderr).toContain("mkcert -install");
  });
});
