import type { Db, Dialect } from './sql';

interface Types {
  id: string;
  /** user ids, trip ids, timestamps */
  big: string;
  int: string;
  bool: string;
  false: string;
}

const TYPES: Record<Dialect, Types> = {
  sqlite: { id: 'TEXT', big: 'INTEGER', int: 'INTEGER', bool: 'INTEGER', false: '0' },
  postgres: { id: 'text', big: 'bigint', int: 'integer', bool: 'boolean', false: 'false' },
};

interface Table {
  name: string;
  columns: (t: Types) => string[];
  indexes?: string[];
}

const TABLES: Table[] = [
  {
    name: 'users',
    columns: (t) => [
      `user_id ${t.big} PRIMARY KEY`,
      'username TEXT NOT NULL',
      'display_name TEXT',
      `updated_at ${t.big} NOT NULL`,
    ],
  },
  {
    name: 'closets',
    columns: (t) => [
      `id ${t.id} PRIMARY KEY`,
      `owner_id ${t.big} NOT NULL UNIQUE`,
      `created_at ${t.big} NOT NULL`,
    ],
  },
  {
    name: 'categories',
    columns: (t) => [
      `id ${t.id} PRIMARY KEY`,
      `closet_id ${t.id} NOT NULL`,
      'name TEXT NOT NULL',
      `sort_order ${t.int} NOT NULL`,
      'UNIQUE (closet_id, name)',
    ],
  },
  {
    name: 'items',
    columns: (t) => [
      `id ${t.id} PRIMARY KEY`,
      `closet_id ${t.id} NOT NULL`,
      `category_id ${t.id}`,
      'name TEXT NOT NULL',
      'manufacturer TEXT',
      'product TEXT',
      `weight_cg ${t.int} NOT NULL DEFAULT 0`,
      `price_cent ${t.int}`,
      'price_currency TEXT',
      'url TEXT',
      'description TEXT',
      `archived ${t.bool} NOT NULL DEFAULT ${t.false}`,
      `created_at ${t.big} NOT NULL`,
      `updated_at ${t.big} NOT NULL`,
    ],
    indexes: ['closet_id'],
  },
  {
    name: 'lists',
    columns: (t) => [
      `id ${t.id} PRIMARY KEY`,
      `owner_id ${t.big} NOT NULL`,
      'name TEXT NOT NULL',
      'description TEXT',
      `created_at ${t.big} NOT NULL`,
      `updated_at ${t.big} NOT NULL`,
    ],
    indexes: ['owner_id'],
  },
  {
    name: 'list_entries',
    columns: (t) => [
      `list_id ${t.id} NOT NULL`,
      `item_id ${t.id} NOT NULL`,
      `quantity ${t.int} NOT NULL`,
      `worn_quantity ${t.int} NOT NULL`,
      `added_at ${t.big} NOT NULL`,
      'PRIMARY KEY (list_id, item_id)',
    ],
    indexes: ['item_id'],
  },
  {
    name: 'grants',
    columns: (t) => [
      `id ${t.id} PRIMARY KEY`,
      // 'list' | 'closet'
      'resource_type TEXT NOT NULL',
      `resource_id ${t.id} NOT NULL`,
      `grantee_id ${t.big} NOT NULL`,
      `created_at ${t.big} NOT NULL`,
      'UNIQUE (resource_type, resource_id, grantee_id)',
    ],
    indexes: ['grantee_id'],
  },
  {
    name: 'share_codes',
    columns: (t) => [
      'code_hash TEXT PRIMARY KEY',
      'resource_type TEXT NOT NULL',
      `resource_id ${t.id} NOT NULL`,
      `created_by ${t.big} NOT NULL`,
      `expires_at ${t.big} NOT NULL`,
      `redeemed_at ${t.big}`,
    ],
  },
  {
    name: 'assignments',
    columns: (t) => [
      `trip_id ${t.big} NOT NULL`,
      `user_id ${t.big} NOT NULL`,
      `list_id ${t.id} NOT NULL`,
      'PRIMARY KEY (trip_id, user_id)',
    ],
    indexes: ['list_id'],
  },
  {
    name: 'packed',
    columns: (t) => [
      `trip_id ${t.big} NOT NULL`,
      `user_id ${t.big} NOT NULL`,
      `item_id ${t.id} NOT NULL`,
      'PRIMARY KEY (trip_id, user_id, item_id)',
    ],
  },
  {
    name: 'import_batches',
    columns: (t) => [
      `import_id ${t.id} NOT NULL`,
      `batch_no ${t.int} NOT NULL`,
      `user_id ${t.big} NOT NULL`,
      `created_at ${t.big} NOT NULL`,
      'PRIMARY KEY (import_id, batch_no)',
    ],
  },
];

/** Creates the schema on SQLite and Postgres; each table and index is its own tracked migration. */
export async function migrate(db: Db): Promise<void> {
  for (const table of TABLES) {
    const create = (dialect: Dialect) =>
      `CREATE TABLE IF NOT EXISTS ${table.name} (\n  ${table.columns(TYPES[dialect]).join(',\n  ')}\n)`;
    await db.migrate(`001_${table.name}`, { sqlite: create('sqlite'), postgres: create('postgres') });
    for (const column of table.indexes ?? []) {
      const script = `CREATE INDEX IF NOT EXISTS ${table.name}_${column}_idx ON ${table.name} (${column})`;
      await db.migrate(`001_${table.name}_${column}_idx`, { sqlite: script, postgres: script });
    }
  }
  // Random per-redemption token: decides which redemption claimed a code, even within the same millisecond.
  const claimId = 'ALTER TABLE share_codes ADD COLUMN claim_id TEXT';
  await db.migrate('002_share_codes_claim_id', { sqlite: claimId, postgres: claimId });
}
