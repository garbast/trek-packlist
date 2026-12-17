import { toCents } from '../../shared/money';
import type { Money, PriceTotals } from '../../shared/types';
import { toCentigrams } from '../../shared/units';
import { displayNames } from '../actor';
import { assert, canEditCloset, canViewCloset, isClosetOwner, listEditable } from '../access';
import { sql, type Db, type SqlFragment } from '../db/sql';
import { AppError } from '../http/errors';
import type { OpContext } from '../http/ops';
import { RateTable } from '../money/rates';
import { saveItemSchema, type SaveItemInput } from './itemInput';

export interface CategoryDto {
  id: string;
  name: string;
  sortOrder: number;
}

export interface ItemDto {
  id: string;
  closetId: string;
  categoryId: string | null;
  name: string;
  manufacturer: string | null;
  product: string | null;
  weightCg: number;
  price: Money | null;
  url: string | null;
  description: string | null;
  archived: boolean;
  /** Lists containing the item that the viewer can edit. */
  /** Lists the viewer can edit that hold this item, with the entry's quantity. */
  inLists: Array<{ id: string; name: string; quantity: number }>;
}

export interface ClosetTotals {
  /** Items that are not archived. */
  itemCount: number;
  weightCg: number;
  price: PriceTotals;
}

export interface ClosetSummary {
  id: string;
  ownerId: number;
  ownerName: string;
  isOwn: boolean;
  canEdit: boolean;
  /** Only when asked for (the Shares page); the pickers do without the rate lookup. */
  totals?: ClosetTotals;
}

export type { SaveItemInput } from './itemInput';

const MAX_REORDER = 100;
const DEFAULT_LIMIT = 200;
const MAX_LIMIT = 500;

interface ItemRow {
  id: string;
  closet_id: string;
  category_id: string | null;
  name: string;
  manufacturer: string | null;
  product: string | null;
  weight_cg: number | string;
  price_cent: number | string | null;
  price_currency: string | null;
  url: string | null;
  description: string | null;
  archived: boolean | number;
}

const ITEM_COLUMNS = sql`id, closet_id, category_id, name, manufacturer, product, weight_cg,
  price_cent, price_currency, url, description, archived`;

const bool = (db: Db, value: boolean): boolean | number => (db.dialect === 'postgres' ? value : value ? 1 : 0);

const blankToNull = (value: string | undefined): string | null => (value === undefined || value === '' ? null : value);

export async function ensureCloset(oc: OpContext): Promise<{ id: string }> {
  const { db, actor, now } = oc;
  await db.run(
    sql`INSERT INTO closets (id, owner_id, created_at)
        VALUES (${crypto.randomUUID()}, ${actor.userId}, ${now()})
        ON CONFLICT (owner_id) DO NOTHING`,
  );
  const row = await db.one<{ id: string }>(sql`SELECT id FROM closets WHERE owner_id = ${actor.userId}`);
  if (!row) throw new Error('closet missing after ensure');
  return { id: row.id };
}

export async function listClosets(oc: OpContext, options: { totals?: boolean } = {}): Promise<ClosetSummary[]> {
  const { db, actor } = oc;
  const own = await ensureCloset(oc);
  const shared = await db.all<{ id: string; owner_id: number | string }>(
    sql`SELECT c.id AS id, c.owner_id AS owner_id
        FROM closets c
        JOIN grants g ON g.resource_type = 'closet' AND g.resource_id = c.id
        WHERE g.grantee_id = ${actor.userId} AND c.owner_id <> ${actor.userId}`,
  );
  const names = await displayNames(db, [actor.userId, ...shared.map((r) => Number(r.owner_id))]);
  const rows: ClosetSummary[] = [
    { id: own.id, ownerId: actor.userId, ownerName: names.get(actor.userId) ?? '', isOwn: true, canEdit: true },
    ...shared.map((r) => ({
      id: r.id,
      ownerId: Number(r.owner_id),
      ownerName: names.get(Number(r.owner_id)) ?? '',
      isOwn: false,
      canEdit: true,
    })),
  ];
  if (options.totals) await attachClosetTotals(oc, rows);
  return [rows[0]!, ...rows.slice(1).sort((a, b) => a.ownerName.localeCompare(b.ownerName) || a.id.localeCompare(b.id))];
}

/** Count, weight and value of the items that are not archived, one query over all the closets. */
async function attachClosetTotals(oc: OpContext, closets: ClosetSummary[]): Promise<void> {
  const rows = await oc.db.all<{
    closet_id: string;
    weight_cg: number | string;
    price_cent: number | string | null;
    price_currency: string | null;
  }>(
    sql`SELECT closet_id, weight_cg, price_cent, price_currency FROM items
        WHERE closet_id IN ${sql.in(closets.map((c) => c.id))} AND archived = ${bool(oc.db, false)}`,
  );
  const sums = new Map(closets.map((c) => [c.id, { itemCount: 0, weightCg: 0, money: [] as Money[] }]));
  for (const r of rows) {
    const sum = sums.get(r.closet_id)!;
    sum.itemCount += 1;
    sum.weightCg += Number(r.weight_cg);
    if (r.price_cent !== null && r.price_currency !== null) sum.money.push({ cents: Number(r.price_cent), currency: r.price_currency });
  }
  const rates = await RateTable.load(oc.ctx, oc.actor.currency);
  for (const closet of closets) {
    const sum = sums.get(closet.id)!;
    closet.totals = { itemCount: sum.itemCount, weightCg: sum.weightCg, price: rates.total(sum.money) };
  }
}

/** Header and permissions of any closet the viewer can view (own, closet grant, or via a list grant). */
export async function getClosetSummary(oc: OpContext, input: { closetId: string }): Promise<ClosetSummary> {
  const { db, actor } = oc;
  assert(await canViewCloset(db, actor.userId, input.closetId), 'view closet');
  const row = await db.one<{ owner_id: number | string }>(sql`SELECT owner_id FROM closets WHERE id = ${input.closetId}`);
  assert(row !== null, 'view closet');
  const ownerId = Number(row.owner_id);
  const names = await displayNames(db, [ownerId]);
  return {
    id: input.closetId,
    ownerId,
    ownerName: names.get(ownerId) ?? '',
    isOwn: ownerId === actor.userId,
    canEdit: await canEditCloset(db, actor.userId, input.closetId),
  };
}

const likePattern = (text: string): string => `%${text.replace(/[\\%_]/g, '\\$&')}%`;

async function toItemDtos(oc: OpContext, rows: ItemRow[]): Promise<ItemDto[]> {
  if (rows.length === 0) return [];
  const { db, actor } = oc;
  const entries = await db.all<{ item_id: string; list_id: string; list_name: string; quantity: number | string }>(
    sql`SELECT e.item_id AS item_id, l.id AS list_id, l.name AS list_name, e.quantity AS quantity
        FROM list_entries e
        JOIN lists l ON l.id = e.list_id
        WHERE e.item_id IN ${sql.in(rows.map((r) => r.id))} AND ${listEditable(actor.userId)}
        ORDER BY l.name, l.id`,
  );
  const byItem = new Map<string, ItemDto['inLists']>();
  for (const e of entries) {
    const list = byItem.get(e.item_id) ?? [];
    list.push({ id: e.list_id, name: e.list_name, quantity: Number(e.quantity) });
    byItem.set(e.item_id, list);
  }
  return rows.map((r) => ({
    id: r.id,
    closetId: r.closet_id,
    categoryId: r.category_id,
    name: r.name,
    manufacturer: r.manufacturer,
    product: r.product,
    weightCg: Number(r.weight_cg),
    price: r.price_cent === null || r.price_currency === null ? null : { cents: Number(r.price_cent), currency: r.price_currency },
    url: r.url,
    description: r.description,
    archived: Boolean(r.archived),
    inLists: byItem.get(r.id) ?? [],
  }));
}

export interface ClosetGroup {
  /** `null` holds the items without a category. */
  categoryId: string | null;
  /** Matching items in this group (search and archive filter applied). */
  total: number;
  offset: number;
  items: ItemDto[];
}

/**
 * Pages per category: without `categoryId` the first `limit` items of every non-empty
 * category (category order, uncategorized last); with it (a category id, or `null` for
 * the uncategorized items) one page of that group only.
 */
export async function getCloset(
  oc: OpContext,
  input: {
    closetId: string;
    search?: string;
    includeArchived?: boolean;
    categoryId?: string | null;
    offset?: number;
    limit?: number;
  },
): Promise<{ categories: CategoryDto[]; groups: ClosetGroup[] }> {
  const { db, actor } = oc;
  await ensureCloset(oc);
  assert(await canViewCloset(db, actor.userId, input.closetId), 'view closet');
  const limit = Math.min(Math.max(input.limit ?? DEFAULT_LIMIT, 1), MAX_LIMIT);

  const filters: SqlFragment[] = [sql`closet_id = ${input.closetId}`];
  if (!input.includeArchived) filters.push(sql`archived = ${bool(db, false)}`);
  const search = input.search?.trim();
  if (search) {
    const pattern = likePattern(search);
    filters.push(
      sql`(lower(name) LIKE lower(${pattern}) ESCAPE '\\'
        OR lower(coalesce(manufacturer, '')) LIKE lower(${pattern}) ESCAPE '\\'
        OR lower(coalesce(product, '')) LIKE lower(${pattern}) ESCAPE '\\')`,
    );
  }

  const categoryRows = await db.all<{ id: string; name: string; sort_order: number | string }>(
    sql`SELECT id, name, sort_order FROM categories WHERE closet_id = ${input.closetId} ORDER BY sort_order, name`,
  );
  const categories = categoryRows.map((c) => ({ id: c.id, name: c.name, sortOrder: Number(c.sort_order) }));

  if (input.categoryId !== undefined) {
    const offset = Math.max(input.offset ?? 0, 0);
    const where = sql.join(
      [...filters, input.categoryId === null ? sql`category_id IS NULL` : sql`category_id = ${input.categoryId}`],
      ' AND ',
    );
    const rows = await db.all<ItemRow>(
      sql`SELECT ${ITEM_COLUMNS} FROM items WHERE ${where} ORDER BY lower(name), id LIMIT ${limit} OFFSET ${offset}`,
    );
    const count = await db.one<{ n: number | string }>(sql`SELECT count(*) AS n FROM items WHERE ${where}`);
    const group = { categoryId: input.categoryId, total: Number(count?.n ?? 0), offset, items: await toItemDtos(oc, rows) };
    return { categories, groups: [group] };
  }

  const where = sql.join(filters, ' AND ');
  const counts = await db.all<{ category_id: string | null; n: number | string }>(
    sql`SELECT category_id, count(*) AS n FROM items WHERE ${where} GROUP BY category_id`,
  );
  // First page of every category in one query (window functions: SQLite 3.25+, Postgres).
  const rows = await db.all<ItemRow>(
    sql`SELECT ${ITEM_COLUMNS} FROM (
          SELECT ${ITEM_COLUMNS}, row_number() OVER (PARTITION BY category_id ORDER BY lower(name), id) AS rn
          FROM items WHERE ${where}
        ) ranked WHERE rn <= ${limit} ORDER BY lower(name), id`,
  );
  const items = await toItemDtos(oc, rows);
  const totalOf = new Map(counts.map((c) => [c.category_id ?? null, Number(c.n)]));
  const order: Array<string | null> = [...categories.map((c) => c.id), null];
  const groups = order
    .filter((id) => (totalOf.get(id) ?? 0) > 0)
    .map((id) => ({
      categoryId: id,
      total: totalOf.get(id)!,
      offset: 0,
      items: items.filter((i) => i.categoryId === id),
    }));
  return { categories, groups };
}

async function categoryRow(db: Db, id: string): Promise<{ id: string; closet_id: string; name: string; sort_order: number | string } | null> {
  return db.one(sql`SELECT id, closet_id, name, sort_order FROM categories WHERE id = ${id}`);
}

export async function saveCategory(
  oc: OpContext,
  input: { closetId: string; id?: string; name: string },
): Promise<CategoryDto> {
  const { db, actor } = oc;
  assert(await canEditCloset(db, actor.userId, input.closetId), 'edit closet');
  const name = input.name.trim();
  const existing = input.id ? await categoryRow(db, input.id) : null;
  if (input.id) assert(existing !== null && existing.closet_id === input.closetId, 'edit category');

  const duplicate = await db.one(
    sql`SELECT 1 AS one FROM categories WHERE closet_id = ${input.closetId} AND name = ${name} AND id <> ${input.id ?? ''}`,
  );
  if (duplicate) throw new AppError('conflict', 'A category with this name already exists');

  const id = input.id ?? crypto.randomUUID();
  try {
    if (existing) {
      await db.run(sql`UPDATE categories SET name = ${name} WHERE id = ${id}`);
    } else {
      await db.run(
        sql`INSERT INTO categories (id, closet_id, name, sort_order)
            SELECT ${id}, ${input.closetId}, ${name}, coalesce(max(sort_order), -1) + 1
            FROM categories WHERE closet_id = ${input.closetId}`,
      );
    }
  } catch (err) {
    // lost a race against a concurrent insert of the same name
    if (/unique|duplicate/i.test(err instanceof Error ? err.message : '')) {
      throw new AppError('conflict', 'A category with this name already exists');
    }
    throw err;
  }
  const row = await categoryRow(db, id);
  if (!row) throw new Error('category missing after save');
  return { id: row.id, name: row.name, sortOrder: Number(row.sort_order) };
}

export async function reorderCategories(
  oc: OpContext,
  input: { closetId: string; orderedIds: string[] },
): Promise<void> {
  const { db, actor } = oc;
  assert(await canEditCloset(db, actor.userId, input.closetId), 'edit closet');
  const rows = await db.all<{ id: string }>(sql`SELECT id FROM categories WHERE closet_id = ${input.closetId}`);
  if (rows.length > MAX_REORDER) throw new AppError('bad_request', `Cannot reorder more than ${MAX_REORDER} categories`);
  const known = new Set(rows.map((r) => r.id));
  const given = new Set(input.orderedIds);
  if (given.size !== input.orderedIds.length || given.size !== known.size || input.orderedIds.some((id) => !known.has(id))) {
    throw new AppError('bad_request', 'orderedIds must list every category of the closet exactly once');
  }
  await db.tx(
    input.orderedIds.map(
      (id, position) => sql`UPDATE categories SET sort_order = ${position} WHERE id = ${id} AND closet_id = ${input.closetId}`,
    ),
  );
}

export async function deleteCategory(oc: OpContext, input: { id: string }): Promise<void> {
  const { db, actor } = oc;
  const category = await categoryRow(db, input.id);
  assert(category !== null && (await canEditCloset(db, actor.userId, category.closet_id)), 'edit category');
  await db.tx([
    sql`UPDATE items SET category_id = NULL WHERE category_id = ${input.id}`,
    sql`DELETE FROM categories WHERE id = ${input.id}`,
  ]);
}

async function loadItem(oc: OpContext, id: string): Promise<ItemDto> {
  const row = await oc.db.one<ItemRow>(sql`SELECT ${ITEM_COLUMNS} FROM items WHERE id = ${id}`);
  if (!row) throw new Error('item missing after save');
  return (await toItemDtos(oc, [row]))[0]!;
}

export async function saveItem(oc: OpContext, raw: SaveItemInput): Promise<ItemDto> {
  const { db, actor, now } = oc;
  const parsed = saveItemSchema.safeParse(raw);
  if (!parsed.success) {
    throw new AppError(
      'bad_request',
      parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '),
    );
  }
  const input = parsed.data;
  assert(await canEditCloset(db, actor.userId, input.closetId), 'edit closet');
  const url = blankToNull(input.url);
  if (input.categoryId) {
    const category = await categoryRow(db, input.categoryId);
    if (!category || category.closet_id !== input.closetId) {
      throw new AppError('bad_request', 'category does not belong to this closet');
    }
  }
  if (input.id) {
    const existing = await db.one<{ closet_id: string }>(sql`SELECT closet_id FROM items WHERE id = ${input.id}`);
    assert(existing !== null && existing.closet_id === input.closetId, 'edit item');
  }

  const id = input.id ?? crypto.randomUUID();
  const name = input.name;
  const manufacturer = blankToNull(input.manufacturer);
  const product = blankToNull(input.product);
  const description = blankToNull(input.description);
  const categoryId = input.categoryId ?? null;
  const weightCg = toCentigrams(input.weight.value, input.weight.unit);
  const priceCent = input.price ? toCents(input.price.amount) : null;
  const priceCurrency = input.price ? input.price.currency : null;
  const timestamp = now();

  if (input.id) {
    await db.run(
      sql`UPDATE items SET category_id = ${categoryId}, name = ${name}, manufacturer = ${manufacturer},
            product = ${product}, weight_cg = ${weightCg}, price_cent = ${priceCent},
            price_currency = ${priceCurrency}, url = ${url}, description = ${description},
            updated_at = ${timestamp}
          WHERE id = ${id}`,
    );
  } else {
    await db.run(
      sql`INSERT INTO items (id, closet_id, category_id, name, manufacturer, product, weight_cg, price_cent,
            price_currency, url, description, archived, created_at, updated_at)
          VALUES (${id}, ${input.closetId}, ${categoryId}, ${name}, ${manufacturer}, ${product}, ${weightCg},
            ${priceCent}, ${priceCurrency}, ${url}, ${description}, ${bool(db, false)}, ${timestamp}, ${timestamp})`,
    );
  }
  return loadItem(oc, id);
}

async function itemCloset(db: Db, id: string): Promise<string | null> {
  return (await db.one<{ closet_id: string }>(sql`SELECT closet_id FROM items WHERE id = ${id}`))?.closet_id ?? null;
}

export async function setArchived(oc: OpContext, input: { id: string; archived: boolean }): Promise<void> {
  const { db, actor, now } = oc;
  const closetId = await itemCloset(db, input.id);
  assert(closetId !== null && (await canEditCloset(db, actor.userId, closetId)), 'edit item');
  await db.run(
    sql`UPDATE items SET archived = ${bool(db, input.archived)}, updated_at = ${now()} WHERE id = ${input.id}`,
  );
}

export async function deleteItem(oc: OpContext, input: { id: string }): Promise<void> {
  const { db, actor } = oc;
  const closetId = await itemCloset(db, input.id);
  assert(closetId !== null && (await isClosetOwner(db, actor.userId, closetId)), 'delete item');
  await db.tx([
    sql`DELETE FROM list_entries WHERE item_id = ${input.id}`,
    sql`DELETE FROM packed WHERE item_id = ${input.id}`,
    sql`DELETE FROM items WHERE id = ${input.id}`,
  ]);
}
