// One-off: converts the Packstack export in Tests/Fixtures/inventory.csv to LighterPack format in place.
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import Papa from 'papaparse';

const path = fileURLToPath(new URL('../Tests/Fixtures/inventory.csv', import.meta.url));
const parsed = Papa.parse(readFileSync(path, 'utf8'), { header: true, skipEmptyLines: 'greedy' });
if (parsed.errors.length > 0) throw new Error(`parse errors: ${JSON.stringify(parsed.errors)}`);
if (!parsed.meta.fields?.includes('manufacturer')) throw new Error('fixture is not a Packstack export (already converted?)');

const text = (value) => (value ?? '').trim();
const fields = ['Item Name', 'Category', 'desc', 'qty', 'weight', 'unit', 'url', 'price', 'worn', 'consumable'];
const data = parsed.data.map((row) => [
  row.name,
  row.category,
  [[text(row.manufacturer), text(row.product)].filter(Boolean).join(' '), text(row.notes)].filter(Boolean).join('\n'),
  text(row.quantity) === '' ? '1' : row.quantity,
  row.weight,
  row.unit,
  row.product_url,
  row.price,
  '',
  row.consumable,
]);

writeFileSync(path, `${Papa.unparse({ fields, data }, { newline: '\n' })}\n`);
console.log(`converted ${data.length} rows`);
