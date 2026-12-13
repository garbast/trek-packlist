// Reads dev/test-instance/.env the way docker compose does for the parts we use:
// KEY=value lines, optional single or double quotes around the value. Quoting a value
// keeps compose from interpolating a "$" in it; the quotes are not part of the value.
import { readFileSync } from 'node:fs';

/** @param {string} text */
export function parseEnv(text) {
  const out = {};
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (line === '' || line.startsWith('#')) continue;
    const i = line.indexOf('=');
    if (i <= 0) continue;
    let value = line.slice(i + 1).trim();
    if (value.length >= 2 && (value[0] === "'" || value[0] === '"') && value.at(-1) === value[0]) {
      value = value.slice(1, -1);
    }
    out[line.slice(0, i).trim()] = value;
  }
  return out;
}

/** @param {string} file */
export const readEnvFile = (file) => parseEnv(readFileSync(file, 'utf8'));
