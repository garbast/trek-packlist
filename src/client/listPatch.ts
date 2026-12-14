import type { EntryView, ListView, Money, PriceTotals } from '../shared/types';

export type EntryPatch = { quantity?: number; wornQuantity?: number };

/** The queue key of one list entry's quantity and worn count. */
export const entryKey = (listId: string, itemId: string): string => `entry:${listId}:${itemId}`;

/**
 * Sums line prices like the server's RateTable.total: per original currency, plus a
 * converted sum that is null as soon as one priced line has no conversion.
 */
function priceTotals(entries: EntryView[], fallback: PriceTotals): PriceTotals {
  // Nothing priced: keep what the server said (it answers a zero sum in the viewer currency).
  if (!entries.some((e) => e.price)) return fallback;
  const sums = new Map<string, number>();
  let convertedCents = 0;
  let viewerCurrency: string | null = null;
  let convertible = true;
  for (const e of entries) {
    if (!e.price) continue;
    const { original, converted } = e.price;
    sums.set(original.currency, (sums.get(original.currency) ?? 0) + original.cents * e.quantity);
    if (!converted) convertible = false;
    else {
      convertedCents += converted.cents * e.quantity;
      viewerCurrency = converted.currency;
    }
  }
  const converted: Money | null =
    convertible && viewerCurrency !== null ? { cents: convertedCents, currency: viewerCurrency } : null;
  return {
    converted,
    perCurrency: [...sums]
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([currency, cents]) => ({ cents, currency })),
  };
}

/**
 * The list as it looks with queued quantity and worn edits (keyed by item id), weights and
 * prices recomputed. Prices may differ from the server's by rounding until it answers.
 */
export function applyEntryPatches(view: ListView, patches: ReadonlyMap<string, EntryPatch>): ListView {
  if (patches.size === 0) return view;
  const groups = view.groups.map((group) => {
    if (!group.entries.some((e) => patches.has(e.itemId))) return group;
    const entries = group.entries.map((e) => {
      const patch = patches.get(e.itemId);
      if (!patch) return e;
      const quantity = patch.quantity ?? e.quantity;
      const wornQuantity = Math.min(patch.wornQuantity ?? e.wornQuantity, quantity);
      return { ...e, quantity, wornQuantity, lineWeightCg: e.weightCg * quantity };
    });
    return {
      ...group,
      entries,
      weightCg: entries.reduce((sum, e) => sum + e.lineWeightCg, 0),
      price: priceTotals(entries, group.price),
    };
  });
  const all = groups.flatMap((g) => g.entries);
  const weightCg = all.reduce((sum, e) => sum + e.lineWeightCg, 0);
  const wornCg = all.reduce((sum, e) => sum + e.weightCg * e.wornQuantity, 0);
  return { ...view, groups, totals: { weightCg, wornCg, packCg: weightCg - wornCg, price: priceTotals(all, view.totals.price) } };
}
