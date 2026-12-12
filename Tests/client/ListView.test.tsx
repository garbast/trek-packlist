// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { normalizeContext } from '../../src/client/context';
import { setLanguage } from '../../src/client/i18n';
import { ListView } from '../../src/client/views/ListView';
import type { EntryView, ListView as ListViewModel } from '../../src/shared/types';

const entry = (over: Partial<EntryView> = {}): EntryView => ({
  itemId: 'i1',
  name: 'Tent',
  manufacturer: '',
  product: '',
  quantity: 1,
  wornQuantity: 0,
  weightCg: 100000,
  lineWeightCg: 100000,
  price: { original: { cents: 10000, currency: 'CHF' }, converted: null },
  owner: null,
  itemEditable: true,
  archived: false,
  ...over,
});

const mixed = { converted: null, perCurrency: [{ cents: 10000, currency: 'CHF' }, { cents: 5000, currency: 'USD' }] };

const view = (over: Partial<ListViewModel> = {}): ListViewModel => ({
  id: 'l1',
  name: 'Alps',
  description: '',
  ownerId: 1,
  ownerName: 'Me',
  isOwner: true,
  canEdit: true,
  groups: [{ name: 'Shelter', entries: [entry()], weightCg: 100000, price: mixed }],
  totals: { weightCg: 100000, wornCg: 0, packCg: 100000, price: mixed },
  ...over,
});

const ctx = normalizeContext({ userId: '1', user: { name: 'Me' }, locale: 'en-US', formats: { currency: 'EUR' } });
let invoke: ReturnType<typeof vi.fn>;
let confirm: ReturnType<typeof vi.fn>;
let current: ListViewModel;
let usage: unknown;

beforeEach(() => {
  current = view();
  usage = { visibleTrips: [], otherTripCount: 0 };
  invoke = vi.fn(async (sub: string) => {
    if (sub === '/getListView') return { data: current };
    if (sub === '/listUsage') return { data: usage };
    return { data: null };
  });
  confirm = vi.fn(async () => true);
  (globalThis as { trek?: unknown }).trek = { invoke, confirm };
});

afterEach(() => {
  cleanup();
  setLanguage('en');
  delete (globalThis as { trek?: unknown }).trek;
});

const body = (op: string) => {
  const call = invoke.mock.calls.find((c) => c[0] === `/${op}`);
  return (call?.[1] as { body: { input: unknown } } | undefined)?.body.input;
};

describe('ListView', () => {
  it('renders per-currency totals when converted is null', async () => {
    render(<ListView ctx={ctx} listId="l1" go={() => {}} />);
    await screen.findByText('Tent');
    const footer = screen.getByTestId('list-totals');
    expect(footer.textContent).toMatch(/CHF/);
    expect(footer.textContent).toMatch(/\$50/);
  });

  it('renders the converted total when present', async () => {
    const converted = { converted: { cents: 15000, currency: 'EUR' }, perCurrency: [] };
    current = view({ totals: { ...view().totals, price: converted } });
    render(<ListView ctx={ctx} listId="l1" go={() => {}} />);
    await screen.findByText('Tent');
    expect(screen.getByTestId('list-totals').textContent).toMatch(/€150/);
    expect(screen.getByTestId('list-totals').textContent).not.toMatch(/CHF/);
  });

  it('worn click toggles between 0 and 1', async () => {
    render(<ListView ctx={ctx} listId="l1" go={() => {}} />);
    await screen.findByText('Tent');
    fireEvent.click(screen.getByRole('button', { name: /^Worn: 0/ }));
    await waitFor(() => expect(body('updateEntry')).toEqual({ listId: 'l1', itemId: 'i1', wornQuantity: 1 }));

    invoke.mockClear();
    current = view({ groups: [{ ...view().groups[0]!, entries: [entry({ wornQuantity: 1 })] }] });
    cleanup();
    render(<ListView ctx={ctx} listId="l1" go={() => {}} />);
    await screen.findByText('Tent');
    fireEvent.click(screen.getByRole('button', { name: /^Worn: 1/ }));
    await waitFor(() => expect(body('updateEntry')).toEqual({ listId: 'l1', itemId: 'i1', wornQuantity: 0 }));
  });

  it('commits quantity changes', async () => {
    render(<ListView ctx={ctx} listId="l1" go={() => {}} />);
    await screen.findByText('Tent');
    fireEvent.change(screen.getByLabelText('Quantity: Tent'), { target: { value: '3' } });
    await waitFor(() => expect(body('updateEntry')).toEqual({ listId: 'l1', itemId: 'i1', quantity: 3 }));
  });

  it('delete confirmation names visible trips and counts others', async () => {
    usage = { visibleTrips: [{ tripId: 5, title: 'Alps 2027', members: ['Ann', 'Bob'] }], otherTripCount: 2 };
    const go = vi.fn();
    render(<ListView ctx={ctx} listId="l1" go={go} />);
    await screen.findByText('Tent');
    fireEvent.click(screen.getByRole('button', { name: 'Delete list' }));
    await waitFor(() => expect(confirm).toHaveBeenCalled());
    const message = (confirm.mock.calls[0]![0] as { message: string }).message;
    expect(message).toContain('Alps 2027');
    expect(message).toContain('Ann, Bob');
    expect(message).toContain('2 trips of other people');
    await waitFor(() => expect(body('deleteList')).toEqual({ listId: 'l1' }));
    await waitFor(() => expect(go).toHaveBeenCalledWith({ view: 'lists' }));
  });

  it('navigates to the closet with this list as target and to shares', async () => {
    const go = vi.fn();
    render(<ListView ctx={ctx} listId="l1" go={go} />);
    await screen.findByText('Tent');
    fireEvent.click(screen.getByRole('button', { name: '+ from closet' }));
    expect(go).toHaveBeenCalledWith({ view: 'closet', target: 'l1' });
    fireEvent.click(screen.getByRole('button', { name: 'Share' }));
    expect(go).toHaveBeenCalledWith({ view: 'shares', id: 'l1' });
  });

  it('flags foreign and archived entries', async () => {
    current = view({
      groups: [{ ...view().groups[0]!, entries: [entry({ owner: { userId: 2, name: 'Ann' }, archived: true, itemEditable: false })] }],
    });
    render(<ListView ctx={ctx} listId="l1" go={() => {}} />);
    await screen.findByText('Tent');
    expect(screen.getByText('Ann')).toBeTruthy();
    expect(screen.getByText('archived')).toBeTruthy();
  });
});
