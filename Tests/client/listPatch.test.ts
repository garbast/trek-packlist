import { describe, expect, it } from 'vitest';
import { applyEntryPatches, entryKey } from '../../src/client/listPatch';
import type { EntryView, ListView } from '../../src/shared/types';

function entry(itemId: string, over: Partial<EntryView> = {}): EntryView {
  const quantity = over.quantity ?? 1;
  const weightCg = over.weightCg ?? 10000;
  return {
    itemId,
    name: itemId,
    manufacturer: '',
    product: '',
    quantity,
    wornQuantity: 0,
    weightCg,
    lineWeightCg: weightCg * quantity,
    price: null,
    owner: null,
    itemEditable: true,
    archived: false,
    ...over,
  };
}

const eur = (cents: number) => ({ cents, currency: 'EUR' });
const chf = (cents: number) => ({ cents, currency: 'CHF' });

function view(entries: EntryView[]): ListView {
  const weightCg = entries.reduce((s, e) => s + e.lineWeightCg, 0);
  return {
    id: 'l1',
    name: 'Hut tour',
    description: '',
    ownerId: 1,
    ownerName: 'Me',
    isOwner: true,
    canEdit: true,
    ownerClosetId: 'c1',
    groups: [{ name: 'Clothing', entries, weightCg, price: { converted: null, perCurrency: [] } }],
    totals: { weightCg, wornCg: 0, packCg: weightCg, price: { converted: null, perCurrency: [] } },
  };
}

describe('entryKey', () => {
  it('names list and item', () => {
    expect(entryKey('l1', 'i1')).toBe('entry:l1:i1');
  });
});

describe('applyEntryPatches', () => {
  it('moves the weight of a worn piece from pack to worn', () => {
    const next = applyEntryPatches(view([entry('shirt', { weightCg: 20000 }), entry('buff')]), new Map([['shirt', { wornQuantity: 1 }]]));
    expect(next.groups[0]!.entries[0]!.wornQuantity).toBe(1);
    expect(next.totals).toMatchObject({ weightCg: 30000, wornCg: 20000, packCg: 10000 });
  });

  it('updates line, group and total weight and both price sums for a new quantity', () => {
    const socks = entry('socks', { weightCg: 5000, price: { original: eur(1000), converted: eur(1000) } });
    const next = applyEntryPatches(view([socks]), new Map([['socks', { quantity: 3 }]]));
    const line = next.groups[0]!.entries[0]!;
    expect(line.quantity).toBe(3);
    expect(line.lineWeightCg).toBe(15000);
    expect(next.groups[0]!.weightCg).toBe(15000);
    expect(next.groups[0]!.price).toEqual({ converted: eur(3000), perCurrency: [eur(3000)] });
    expect(next.totals.weightCg).toBe(15000);
    expect(next.totals.price).toEqual({ converted: eur(3000), perCurrency: [eur(3000)] });
  });

  it('keeps the per-currency sums sorted by currency', () => {
    const a = entry('a', { price: { original: eur(1000), converted: eur(1000) } });
    const b = entry('b', { price: { original: chf(2000), converted: eur(2100) } });
    const next = applyEntryPatches(view([a, b]), new Map([['a', { quantity: 2 }]]));
    expect(next.totals.price).toEqual({ converted: eur(4100), perCurrency: [chf(2000), eur(2000)] });
  });

  it('gives no converted sum when a price could not be converted', () => {
    const a = entry('a', { price: { original: eur(1000), converted: eur(1000) } });
    const b = entry('b', { price: { original: chf(2000), converted: null } });
    const next = applyEntryPatches(view([a, b]), new Map([['a', { quantity: 2 }]]));
    expect(next.totals.price.converted).toBeNull();
    expect(next.totals.price.perCurrency).toEqual([chf(2000), eur(2000)]);
  });

  it('ignores unknown items and leaves the input alone', () => {
    const original = view([entry('a')]);
    const copy = structuredClone(original);
    const next = applyEntryPatches(original, new Map([['zz', { quantity: 5 }], ['a', { quantity: 2 }]]));
    expect(original).toEqual(copy);
    expect(next.groups[0]!.entries[0]!.quantity).toBe(2);
  });

  it('keeps the server price sums where no priced line changed', () => {
    const original = view([entry('a'), entry('b')]);
    const zero = { converted: eur(0), perCurrency: [] };
    original.groups[0]!.price = zero;
    original.totals.price = zero;
    const next = applyEntryPatches(original, new Map([['a', { wornQuantity: 1 }]]));
    expect(next.groups[0]!.price).toEqual(zero);
    expect(next.totals.price).toEqual(zero);
  });

  it('leaves groups without a patched entry as they are', () => {
    const original = view([entry('a')]);
    original.groups.push({ name: 'Other', entries: [entry('b')], weightCg: 10000, price: { converted: eur(0), perCurrency: [] } });
    const next = applyEntryPatches(original, new Map([['a', { quantity: 2 }]]));
    expect(next.groups[1]).toBe(original.groups[1]);
  });

  it('returns the view unchanged without patches', () => {
    const original = view([entry('a')]);
    expect(applyEntryPatches(original, new Map())).toBe(original);
  });
});
