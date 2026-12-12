import type { CategoryGroup, EntryView, ListView, Money } from '../../shared/types';
import { displayNames } from '../actor';
import { assert, canEditCloset, canEditList } from '../access';
import { sql } from '../db/sql';
import type { OpContext } from '../http/ops';
import { RateTable } from '../money/rates';

interface EntryRow {
  item_id: string;
  quantity: number | string;
  worn_quantity: number | string;
  name: string;
  manufacturer: string | null;
  product: string | null;
  weight_cg: number | string;
  price_cent: number | string | null;
  price_currency: string | null;
  archived: boolean | number;
  closet_id: string;
  closet_owner: number | string;
  category_name: string | null;
}

const compare = (a: string, b: string): number => a.localeCompare(b);

export async function getListView(oc: OpContext, input: { listId: string }): Promise<ListView> {
  assert(await canEditList(oc.db, oc.actor.userId, input.listId), 'view list');
  const rates = await RateTable.load(oc.ctx, oc.actor.currency);
  return buildListView(oc, input.listId, { userId: oc.actor.userId, currency: oc.actor.currency }, rates);
}

/** Builds the view without an access check; the caller decides who may see the list. */
export async function buildListView(
  oc: OpContext,
  listId: string,
  viewer: { userId: number; currency: string },
  rates: RateTable,
): Promise<ListView> {
  const { db } = oc;
  const list = await db.one<{ id: string; name: string; description: string | null; owner_id: number | string }>(
    sql`SELECT id, name, description, owner_id FROM lists WHERE id = ${listId}`,
  );
  assert(list !== null, 'view list');
  const ownerId = Number(list.owner_id);

  const rows = await db.all<EntryRow>(
    sql`SELECT e.item_id AS item_id, e.quantity AS quantity, e.worn_quantity AS worn_quantity,
               i.name AS name, i.manufacturer AS manufacturer, i.product AS product,
               i.weight_cg AS weight_cg, i.price_cent AS price_cent, i.price_currency AS price_currency,
               i.archived AS archived, i.closet_id AS closet_id, c.owner_id AS closet_owner,
               cat.name AS category_name
        FROM list_entries e
        JOIN items i ON i.id = e.item_id
        JOIN closets c ON c.id = i.closet_id
        LEFT JOIN categories cat ON cat.id = i.category_id
        WHERE e.list_id = ${listId}`,
  );
  const ownerCategories = await db.all<{ name: string }>(
    sql`SELECT cat.name AS name
        FROM categories cat JOIN closets c ON c.id = cat.closet_id
        WHERE c.owner_id = ${ownerId}
        ORDER BY cat.sort_order, cat.name`,
  );

  const ownerCloset = await db.one<{ id: string }>(sql`SELECT id FROM closets WHERE owner_id = ${ownerId}`);

  const editableByCloset = new Map<string, boolean>();
  for (const closetId of new Set(rows.map((r) => r.closet_id))) {
    editableByCloset.set(closetId, await canEditCloset(db, viewer.userId, closetId));
  }
  const foreignIds = rows.map((r) => Number(r.closet_owner)).filter((id) => id !== ownerId);
  const names = await displayNames(db, [ownerId, ...foreignIds]);

  const lines = rows.map((r) => {
    const quantity = Number(r.quantity);
    const weightCg = Number(r.weight_cg);
    const unit: Money | null =
      r.price_cent === null || r.price_currency === null
        ? null
        : { cents: Number(r.price_cent), currency: r.price_currency };
    const closetOwner = Number(r.closet_owner);
    const entry: EntryView = {
      itemId: r.item_id,
      name: r.name,
      manufacturer: r.manufacturer ?? '',
      product: r.product ?? '',
      quantity,
      wornQuantity: Number(r.worn_quantity),
      weightCg,
      lineWeightCg: weightCg * quantity,
      price: unit ? { original: unit, converted: rates.convert(unit) } : null,
      owner: closetOwner === ownerId ? null : { userId: closetOwner, name: names.get(closetOwner) ?? '' },
      itemEditable: editableByCloset.get(r.closet_id) ?? false,
      archived: Boolean(r.archived),
    };
    return {
      entry,
      category: r.category_name,
      line: unit ? { cents: unit.cents * quantity, currency: unit.currency } : null,
      wornCg: weightCg * entry.wornQuantity,
    };
  });
  type Line = (typeof lines)[number];

  const rank = new Map<string, number>();
  ownerCategories.forEach((c, index) => {
    if (!rank.has(c.name)) rank.set(c.name, index);
  });
  const order = (name: string | null): [number, number, string] =>
    name === null ? [2, 0, ''] : rank.has(name) ? [0, rank.get(name)!, name] : [1, 0, name];

  const byCategory = new Map<string | null, Line[]>();
  for (const line of lines) {
    const bucket = byCategory.get(line.category) ?? [];
    bucket.push(line);
    byCategory.set(line.category, bucket);
  }
  const money = (ls: Line[]): Money[] => ls.flatMap((l) => (l.line ? [l.line] : []));
  const groups: CategoryGroup[] = [...byCategory]
    .sort(([a], [b]) => {
      const [ga, ra, na] = order(a);
      const [gb, rb, nb] = order(b);
      return ga - gb || ra - rb || compare(na, nb);
    })
    .map(([name, members]) => {
      const sorted = [...members].sort(
        (a, b) => compare(a.entry.name, b.entry.name) || compare(a.entry.itemId, b.entry.itemId),
      );
      return {
        name,
        entries: sorted.map((l) => l.entry),
        weightCg: sorted.reduce((sum, l) => sum + l.entry.lineWeightCg, 0),
        price: rates.total(money(sorted)),
      };
    });

  const weightCg = lines.reduce((sum, l) => sum + l.entry.lineWeightCg, 0);
  const wornCg = lines.reduce((sum, l) => sum + l.wornCg, 0);
  return {
    id: list.id,
    name: list.name,
    description: list.description ?? '',
    ownerId,
    ownerName: names.get(ownerId) ?? '',
    isOwner: ownerId === viewer.userId,
    canEdit: await canEditList(db, viewer.userId, listId),
    ownerClosetId: ownerCloset?.id ?? null,
    groups,
    totals: { weightCg, wornCg, packCg: weightCg - wornCg, price: rates.total(money(lines)) },
  };
}
