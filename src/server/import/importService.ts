import { z } from 'zod';
import type { ImportRow } from '../../shared/lighterpack';
import { assert, canEditList } from '../access';
import { ensureCloset } from '../closet/closetService';
import { categoryName, httpUrl, itemDescription, itemName, MAX_CG, MAX_PRICE_CENTS } from '../closet/itemInput';
import { sql, type Db, type SqlFragment } from '../db/sql';
import { AppError } from '../http/errors';
import type { OpContext } from '../http/ops';
import { MAX_QUANTITY } from '../lists/listInput';

export const MAX_BATCH_ROWS = 25;

const importRow = z.object({
  line: z.number().int().min(0),
  name: itemName,
  category: categoryName.or(z.literal('')),
  description: itemDescription,
  quantity: z.number().int().min(1).max(MAX_QUANTITY),
  weightCg: z.number().int().min(0).lt(MAX_CG),
  url: httpUrl,
  priceCents: z.number().int().min(0).lt(MAX_PRICE_CENTS).nullable(),
  worn: z.boolean(),
});

const importBatchSchema = z.object({
  importId: z.uuid(),
  batchNo: z.number().int().min(0).max(100_000),
  currency: z.string().regex(/^[A-Z]{3}$/),
  rows: z.array(importRow).max(MAX_BATCH_ROWS),
});

const importListBatchSchema = importBatchSchema.extend({ listId: z.string().min(1) });

export interface ImportBatch {
  importId: string;
  batchNo: number;
  currency: string;
  rows: ImportRow[];
}

export interface ImportResult {
  created: number;
  matched: number;
  duplicate: boolean;
}

type ParsedRow = z.output<typeof importRow>;

function parseBatch<S extends z.ZodType>(schema: S, raw: unknown): z.output<S> {
  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    throw new AppError(
      'bad_request',
      parsed.error.issues.map((i) => (i.path.length ? `${i.path.join('.')}: ${i.message}` : i.message)).join('; '),
    );
  }
  return parsed.data;
}

const bool = (db: Db, value: boolean): boolean | number => (db.dialect === 'postgres' ? value : value ? 1 : 0);
const matchKey = (name: string, category: string): string =>
  `${name.trim().toLowerCase()}\u0000${category.trim().toLowerCase()}`;

export async function closetIsEmpty(oc: OpContext): Promise<boolean> {
  const closet = await ensureCloset(oc);
  const row = await oc.db.one<{ one: number }>(sql`SELECT 1 AS one FROM items WHERE closet_id = ${closet.id} LIMIT 1`);
  return row === null;
}

/** Resolves every category name of the batch to an id in the closet, creating missing ones. */
async function resolveCategories(db: Db, closetId: string, names: string[]): Promise<Map<string, string>> {
  const wanted = [...new Set(names.filter((n) => n !== ''))];
  const idByLowerName = new Map<string, string>();
  if (wanted.length > 0) {
    const existing = await db.all<{ id: string; name: string; sort_order: number | string }>(
      sql`SELECT id, name, sort_order FROM categories WHERE closet_id = ${closetId}`,
    );
    for (const c of existing) idByLowerName.set(c.name.toLowerCase(), c.id);
    let next = existing.reduce((max, c) => Math.max(max, Number(c.sort_order)), -1) + 1;
    for (const name of wanted) {
      if (idByLowerName.has(name.toLowerCase())) continue;
      await db.run(
        sql`INSERT INTO categories (id, closet_id, name, sort_order)
            VALUES (${crypto.randomUUID()}, ${closetId}, ${name}, ${next++})
            ON CONFLICT (closet_id, name) DO NOTHING`,
      );
      const created = await db.one<{ id: string }>(
        sql`SELECT id FROM categories WHERE closet_id = ${closetId} AND name = ${name}`,
      );
      if (!created) throw new Error('category missing after insert');
      idByLowerName.set(name.toLowerCase(), created.id);
    }
  }
  return new Map(wanted.map((name) => [name, idByLowerName.get(name.toLowerCase())!]));
}

function insertItem(oc: OpContext, closetId: string, row: ParsedRow, currency: string, categoryId: string | null) {
  const id = crypto.randomUUID();
  const at = oc.now();
  return {
    id,
    statement: sql`INSERT INTO items (id, closet_id, category_id, name, manufacturer, product, weight_cg, price_cent,
          price_currency, url, description, archived, created_at, updated_at)
        VALUES (${id}, ${closetId}, ${categoryId}, ${row.name}, NULL, NULL, ${row.weightCg}, ${row.priceCents},
          ${row.priceCents === null ? null : currency}, ${row.url === '' ? null : row.url},
          ${row.description === '' ? null : row.description}, ${bool(oc.db, false)}, ${at}, ${at})`,
  };
}

/** Claims `(importId, batchNo)`; a repeat is a no-op. A failed write releases the claim so a retry can succeed. */
async function withBatchClaim(
  oc: OpContext,
  batch: { importId: string; batchNo: number },
  write: () => Promise<{ created: number; matched: number }>,
): Promise<ImportResult> {
  const claimed = await oc.db.run(
    sql`INSERT INTO import_batches (import_id, batch_no, user_id, created_at)
        VALUES (${batch.importId}, ${batch.batchNo}, ${oc.actor.userId}, ${oc.now()})
        ON CONFLICT (import_id, batch_no) DO NOTHING`,
  );
  if (claimed !== 1) return { created: 0, matched: 0, duplicate: true };
  try {
    return { ...(await write()), duplicate: false };
  } catch (err) {
    await oc.db.run(
      sql`DELETE FROM import_batches WHERE import_id = ${batch.importId} AND batch_no = ${batch.batchNo}`,
    );
    throw err;
  }
}

export async function importIntoCloset(oc: OpContext, raw: unknown): Promise<ImportResult> {
  const batch = parseBatch(importBatchSchema, raw);
  const closet = await ensureCloset(oc);
  return withBatchClaim(oc, batch, async () => {
    const categories = await resolveCategories(oc.db, closet.id, batch.rows.map((r) => r.category));
    const statements = batch.rows.map(
      (row) => insertItem(oc, closet.id, row, batch.currency, categories.get(row.category) ?? null).statement,
    );
    await oc.db.tx(statements);
    return { created: statements.length, matched: 0 };
  });
}

export async function importIntoList(oc: OpContext, raw: unknown): Promise<ImportResult> {
  const batch = parseBatch(importListBatchSchema, raw);
  const { db, actor } = oc;
  assert(await canEditList(db, actor.userId, batch.listId), 'edit list');
  const closet = await ensureCloset(oc);
  return withBatchClaim(oc, batch, async () => {
    const categories = await resolveCategories(db, closet.id, batch.rows.map((r) => r.category));

    const known = new Map<string, string>();
    const names = [...new Set(batch.rows.map((r) => r.name.trim().toLowerCase()))];
    if (names.length > 0) {
      const existing = await db.all<{ id: string; name: string; category: string | null }>(
        sql`SELECT i.id AS id, i.name AS name, c.name AS category
            FROM items i LEFT JOIN categories c ON c.id = i.category_id
            WHERE i.closet_id = ${closet.id} AND i.archived = ${bool(db, false)}
              AND lower(trim(i.name)) IN ${sql.in(names)}
            ORDER BY i.created_at, i.id`,
      );
      for (const item of existing) {
        const k = matchKey(item.name, item.category ?? '');
        if (!known.has(k)) known.set(k, item.id);
      }
    }

    const statements: SqlFragment[] = [];
    let created = 0;
    let matched = 0;
    for (const row of batch.rows) {
      const k = matchKey(row.name, row.category);
      let itemId = known.get(k);
      if (itemId) {
        matched++;
      } else {
        const item = insertItem(oc, closet.id, row, batch.currency, categories.get(row.category) ?? null);
        itemId = item.id;
        known.set(k, itemId);
        statements.push(item.statement);
        created++;
      }
      statements.push(
        sql`INSERT INTO list_entries (list_id, item_id, quantity, worn_quantity, added_at)
            VALUES (${batch.listId}, ${itemId}, ${row.quantity}, ${row.worn ? row.quantity : 0}, ${oc.now()})
            ON CONFLICT (list_id, item_id)
            DO UPDATE SET quantity = excluded.quantity, worn_quantity = excluded.worn_quantity`,
      );
    }
    await db.tx(statements);
    return { created, matched };
  });
}
