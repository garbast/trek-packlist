// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { normalizeContext } from '../../src/client/context';
import { clearReadCache } from '../../src/client/api';
import { setLanguage } from '../../src/client/i18n';
import { offline } from '../../src/client/offline';
import { ListView } from '../../src/client/views/ListView';
import { Shell } from '../../src/client/views/Navigation';
import type { EntryView, ListView as ListViewModel } from '../../src/shared/types';

/** A real change event: Testing Library turns fireEvent.change into input once preact/compat is loaded. */
const nativeChange = (field: HTMLElement, value: string) => {
  (field as HTMLInputElement).value = value;
  field.dispatchEvent(new Event('change', { bubbles: true }));
};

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
  ownerClosetId: 'c-owner',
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

afterEach(async () => {
  cleanup();
  setLanguage('en');
  invoke.mockImplementation(async () => ({ data: null }));
  offline.reset();
  clearReadCache();
  delete (globalThis as { trek?: unknown }).trek;
});

const networkError = () => Promise.reject(Object.assign(new Error('Network Error'), { code: 'error' }));
/** Every call from now on fails like a request without a connection. */
const goOffline = () => {
  invoke.mockImplementation(networkError);
  offline.markOffline();
};

/** Types into a field the way a browser does: input events while typing, change on commit. */
const typeInto = (field: HTMLElement, value: string) => {
  fireEvent.input(field, { target: { value } });
  nativeChange(field, value);
};
const wornField = () => screen.getByLabelText('Worn: Tent') as HTMLInputElement;

const body = (op: string) => {
  const call = invoke.mock.calls.find((c) => c[0] === `/${op}`);
  return (call?.[1] as { body: { input: unknown } } | undefined)?.body.input;
};

describe('ListView', () => {
  it('renders each category group as a card headed by the category name', async () => {
    render(<ListView ctx={ctx} listId="l1" go={() => {}} />);
    const card = await screen.findByRole('region', { name: 'Shelter' });
    expect(card.classList.contains('trek-glass')).toBe(true);
    expect(card.querySelector('h3')?.textContent).toBe('Shelter');
  });

  it('gives every group table the same fixed column layout', async () => {
    current = view({
      groups: [
        { name: 'Shelter', entries: [entry()], weightCg: 100000, price: mixed },
        { name: 'Clothing', entries: [entry({ itemId: 'i2', name: 'Buff' })], weightCg: 100000, price: mixed },
      ],
    });
    const { container } = render(<ListView ctx={ctx} listId="l1" go={() => {}} />);
    await screen.findByText('Buff');
    const layouts = [...container.querySelectorAll('section table')].map((table) =>
      [...table.querySelectorAll('colgroup > col')].map((col) => col.className).join(' '),
    );
    expect(layouts).toHaveLength(2);
    for (const table of container.querySelectorAll('table')) {
      // group tables and the totals table alike
      expect(table.parentElement?.classList.contains('gc-table-wrap')).toBe(true);
      expect(table.classList.contains('gc-table--list')).toBe(true);
    }
    expect(layouts[0]).not.toBe('');
    expect(layouts[1]).toBe(layouts[0]);
  });

  it('renders per-currency totals when converted is null', async () => {
    render(<ListView ctx={ctx} listId="l1" go={() => {}} />);
    await screen.findByText('Tent');
    const footer = screen.getByTestId('list-totals');
    expect(footer.textContent).toMatch(/CHF/);
    expect(footer.textContent).toMatch(/\$50/);
  });

  it('lays the totals out in the group table columns, so weight and price line up', async () => {
    const { container } = render(<ListView ctx={ctx} listId="l1" go={() => {}} />);
    await screen.findByText('Tent');
    const footer = screen.getByTestId('list-totals');
    const layout = (table: Element | null) => [...(table?.querySelectorAll('colgroup > col') ?? [])].map((c) => c.className);
    expect(layout(footer.querySelector('table'))).toEqual(layout(container.querySelector('section table')));
    const row = (label: string) => {
      const tr = [...footer.querySelectorAll('tr')].find((r) => r.cells[0]?.textContent === label)!;
      expect(tr.cells[0]!.colSpan).toBe(4);
      return { weight: tr.cells[1]!.textContent, price: tr.cells[2]!.textContent };
    };
    expect(row('Total weight')).toEqual({ weight: '1.00 kg', price: '' });
    expect(row('Worn weight')).toEqual({ weight: '0 g', price: '' });
    expect(row('Pack weight')).toEqual({ weight: '1.00 kg', price: '' });
    expect(row('Total price').weight).toBe('');
    expect(row('Total price').price).toMatch(/CHF/);
  });

  it('removes an entry with a trash icon centered in the actions column', async () => {
    render(<ListView ctx={ctx} listId="l1" go={() => {}} />);
    await screen.findByText('Tent');
    const button = screen.getByRole('button', { name: 'Remove from list: Tent' });
    // trash can: lid line plus body, not the two strokes of an x
    expect(button.querySelector('path[d="M3 6h18"]')).toBeTruthy();
    expect(button.closest('td')!.classList.contains('center')).toBe(true);
    expect(screen.getByRole('columnheader', { name: 'Actions' }).classList.contains('center')).toBe(true);
  });

  it('renders the converted total when present', async () => {
    const converted = { converted: { cents: 15000, currency: 'EUR' }, perCurrency: [] };
    current = view({ totals: { ...view().totals, price: converted } });
    render(<ListView ctx={ctx} listId="l1" go={() => {}} />);
    await screen.findByText('Tent');
    expect(screen.getByTestId('list-totals').textContent).toMatch(/€150/);
    expect(screen.getByTestId('list-totals').textContent).not.toMatch(/CHF/);
  });

  it('sets the worn count in a number field', async () => {
    current = view({ groups: [{ ...view().groups[0]!, entries: [entry({ quantity: 3 })] }] });
    render(<ListView ctx={ctx} listId="l1" go={() => {}} />);
    await screen.findByText('Tent');
    expect(wornField().value).toBe('0');
    expect(screen.queryByRole('button', { name: /^Worn/ })).toBeNull();
    typeInto(wornField(), '2');
    await waitFor(() => expect(body('updateEntry')).toEqual({ listId: 'l1', itemId: 'i1', quantity: 3, wornQuantity: 2 }));
  });

  it('resets a worn count above the quantity without a request', async () => {
    current = view({ groups: [{ ...view().groups[0]!, entries: [entry({ quantity: 2, wornQuantity: 1 })] }] });
    render(<ListView ctx={ctx} listId="l1" go={() => {}} />);
    await screen.findByText('Tent');
    typeInto(wornField(), '3');
    expect(wornField().value).toBe('1');
    typeInto(wornField(), '-1');
    expect(wornField().value).toBe('1');
    expect(body('updateEntry')).toBeUndefined();
  });

  it('shows manufacturer and product in their own column', async () => {
    current = view({ groups: [{ ...view().groups[0]!, entries: [entry({ manufacturer: 'MSR', product: 'Hubba' })] }] });
    const { container } = render(<ListView ctx={ctx} listId="l1" go={() => {}} />);
    await screen.findByText('Tent');
    expect(screen.getByRole('columnheader', { name: 'Manufacturer / product' })).toBeTruthy();
    expect(screen.getByRole('cell', { name: 'MSR / Hubba' })).toBeTruthy();
    const cols = [...container.querySelectorAll('section colgroup > col')].map((c) => c.className);
    expect(cols).toEqual(['col-name', 'col-product', 'col-qty', 'col-qty', 'col-weight', 'col-price', 'col-actions']);
  });

  it('commits quantity changes', async () => {
    render(<ListView ctx={ctx} listId="l1" go={() => {}} />);
    await screen.findByText('Tent');
    nativeChange(screen.getByLabelText('Quantity: Tent'), '3');
    await waitFor(() => expect(body('updateEntry')).toEqual({ listId: 'l1', itemId: 'i1', quantity: 3, wornQuantity: 0 }));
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

  it("opens the list owner's closet for a list grantee", async () => {
    current = view({ isOwner: false, ownerId: 2, ownerName: 'Ann' });
    const go = vi.fn();
    render(<ListView ctx={ctx} listId="l1" go={go} />);
    await screen.findByText('Tent');
    fireEvent.click(screen.getByRole('button', { name: '+ from closet' }));
    expect(go).toHaveBeenCalledWith({ view: 'closet', id: 'c-owner', target: 'l1' });
  });

  it('falls back to the own closet for a grantee when the owner has no closet yet', async () => {
    current = view({ isOwner: false, ownerId: 2, ownerName: 'Ann', ownerClosetId: null });
    const go = vi.fn();
    render(<ListView ctx={ctx} listId="l1" go={go} />);
    await screen.findByText('Tent');
    fireEvent.click(screen.getByRole('button', { name: '+ from closet' }));
    expect(go).toHaveBeenCalledWith({ view: 'closet', target: 'l1' });
  });

  it('shows the line price (quantity x unit price) with the unit price in the tooltip', async () => {
    const plain = entry({ itemId: 'i1', name: 'Tent', quantity: 3 });
    const converted = entry({
      itemId: 'i2',
      name: 'Stove',
      quantity: 2,
      price: { original: { cents: 10000, currency: 'CHF' }, converted: { cents: 10500, currency: 'EUR' } },
    });
    current = view({ groups: [{ ...view().groups[0]!, entries: [plain, converted] }] });
    render(<ListView ctx={ctx} listId="l1" go={() => {}} />);
    await screen.findByText('Tent');
    // Intl separates the currency code with a no-break space.
    const title = (el: HTMLElement) => el.getAttribute('title')?.replace(/\u00a0/g, ' ');
    expect(title(screen.getByText('CHF 300.00'))).toBe('Unit price: CHF 100.00');
    expect(title(screen.getByText('€210.00'))).toBe('Unit price: €105.00 (CHF 100.00)');
  });

  it('leaves the original price out of the tooltip when it is in the same currency', async () => {
    const same = entry({
      quantity: 2,
      price: { original: { cents: 4500, currency: 'EUR' }, converted: { cents: 4500, currency: 'EUR' } },
    });
    current = view({ groups: [{ ...view().groups[0]!, entries: [same] }] });
    render(<ListView ctx={ctx} listId="l1" go={() => {}} />);
    await screen.findByText('Tent');
    expect(screen.getByText('€90.00').getAttribute('title')).toBe('Unit price: €45.00');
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

  it('ignores a stale getListView response that resolves after a newer one', async () => {
    const worn = (n: number) => view({ groups: [{ ...view().groups[0]!, entries: [entry({ wornQuantity: n })] }] });
    render(<ListView ctx={ctx} listId="l1" go={() => {}} />);
    await screen.findByText('Tent');

    let releaseStale!: () => void;
    let loads = 0;
    invoke.mockImplementation(async (sub: string) => {
      if (sub === '/getListView') {
        loads += 1;
        if (loads === 1) {
          await new Promise<void>((resolve) => (releaseStale = resolve));
          return { data: worn(0) };
        }
        return { data: worn(1) };
      }
      if (sub === '/importIntoList') return { data: { created: 1, matched: 0, duplicate: false } };
      return { data: null };
    });

    typeInto(wornField(), '1');
    await waitFor(() => expect(loads).toBe(1));
    // While the first reload is pending, an import finishes and reloads with newer data.
    fireEvent.click(screen.getByRole('button', { name: 'Import' }));
    const csv = 'Item Name,Category,desc,qty,weight,unit,url,price,worn,consumable\nA,,,1,1,g,,,,';
    fireEvent.change(screen.getByLabelText('CSV file'), { target: { files: [new File([csv], 'a.csv')] } });
    await screen.findByText(/rows? ready/);
    fireEvent.click(screen.getAllByRole('button', { name: 'Import' }).at(-1)!);
    await waitFor(() => expect(loads).toBe(2));
    await waitFor(() => expect(wornField().value).toBe('1'));
    releaseStale();
    await new Promise((r) => setTimeout(r, 20));
    expect(wornField().value).toBe('1');
  });

  it('keeps entry controls usable while an update is on its way', async () => {
    let release!: () => void;
    invoke.mockImplementation(async (sub: string) => {
      if (sub === '/updateEntry') await new Promise<void>((resolve) => (release = resolve));
      return { data: sub === '/getListView' ? current : null };
    });
    current = view({ groups: [{ ...view().groups[0]!, entries: [entry({ quantity: 3 })] }] });
    render(<ListView ctx={ctx} listId="l1" go={() => {}} />);
    await screen.findByText('Tent');
    typeInto(wornField(), '1');
    await waitFor(() => expect(body('updateEntry')).toBeTruthy());
    expect(wornField().disabled).toBe(false);
    expect(wornField().value).toBe('1');
    release();
  });

  it('keeps a rename draft when an entry is toggled', async () => {
    render(<ListView ctx={ctx} listId="l1" go={() => {}} />);
    await screen.findByText('Tent');
    const input = screen.getByLabelText('Rename list') as HTMLInputElement;
    fireEvent.input(input, { target: { value: 'New name' } });
    typeInto(wornField(), '1');
    await waitFor(() => expect(body('updateEntry')).toBeTruthy());
    await waitFor(() => expect(wornField().disabled).toBe(false));
    expect((screen.getByLabelText('Rename list') as HTMLInputElement).value).toBe('New name');
  });

  it('lets a list grantee rename the list and edit its description', async () => {
    current = view({ isOwner: false, ownerId: 2, ownerName: 'Ann', description: 'Old' });
    render(<ListView ctx={ctx} listId="l1" go={() => {}} />);
    await screen.findByText('Tent');
    fireEvent.input(screen.getByLabelText('Rename list'), { target: { value: 'Dolomites' } });
    fireEvent.click(screen.getByRole('button', { name: 'Rename list' }));
    await waitFor(() => expect(body('updateList')).toEqual({ id: 'l1', name: 'Dolomites' }));

    await waitFor(() => expect((screen.getByRole('button', { name: 'Save description' }) as HTMLButtonElement).disabled).toBe(false));
    invoke.mockClear();
    const description = screen.getByLabelText('List description') as HTMLTextAreaElement;
    expect(description.value).toBe('Old');
    fireEvent.input(description, { target: { value: 'Three days, two huts' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save description' }));
    await waitFor(() => expect(body('updateList')).toEqual({ id: 'l1', description: 'Three days, two huts' }));
  });

  it('hides rename and description editing without edit access', async () => {
    current = view({ isOwner: false, canEdit: false, ownerId: 2, ownerName: 'Ann' });
    render(<ListView ctx={ctx} listId="l1" go={() => {}} />);
    await screen.findByText('Tent');
    expect(screen.queryByLabelText('Rename list')).toBeNull();
    expect(screen.queryByLabelText('List description')).toBeNull();
  });

  it('resets the quantity input after a failed update', async () => {
    invoke.mockImplementation(async (sub: string) => {
      if (sub === '/updateEntry') throw { code: 400 };
      return { data: sub === '/getListView' ? current : null };
    });
    render(<ListView ctx={ctx} listId="l1" go={() => {}} />);
    await screen.findByText('Tent');
    const input = screen.getByLabelText('Quantity: Tent') as HTMLInputElement;
    nativeChange(input, '7');
    await waitFor(() => expect((screen.getByLabelText('Quantity: Tent') as HTMLInputElement).value).toBe('1'));
  });

  it('says why a quantity change made online was refused, next to the list', async () => {
    invoke.mockImplementation(async (sub: string) => {
      if (sub === '/updateEntry') throw { code: 409 };
      return { data: sub === '/getListView' ? current : null };
    });
    render(<ListView ctx={ctx} listId="l1" go={() => {}} />);
    await screen.findByText('Tent');
    nativeChange(screen.getByLabelText('Quantity: Tent'), '7');
    expect((await screen.findByRole('alert')).textContent).toBe('This conflicts with the current state. Reload and try again.');
    expect(offline.state().rejected).toEqual([]);
  });

  it('collapses a category in both layouts, shows its weight in the header and remembers it per list', async () => {
    const stored = new Map<string, unknown>();
    const session = {
      get: vi.fn(async (key: string) => stored.get(key)),
      set: vi.fn(async (key: string, value: unknown) => void stored.set(key, value)),
    };
    (globalThis as { trek?: { session?: unknown } }).trek!.session = session;
    for (const layout of [ctx, { ...ctx, compact: true }]) {
      stored.clear();
      render(<ListView ctx={layout} listId="l1" go={() => {}} />);
      await screen.findByText('Tent');
      const card = screen.getByRole('region', { name: 'Shelter' });
      expect(card.querySelector('.gc-group-aside')!.textContent).toBe('1.00 kg');
      fireEvent.click(screen.getByRole('button', { name: 'Shelter' }));
      expect(screen.getByRole('button', { name: 'Shelter' }).getAttribute('aria-expanded')).toBe('false');
      expect(screen.queryByRole('spinbutton', { name: 'Quantity: Tent' })).toBeNull();
      expect(session.set).toHaveBeenLastCalledWith('collapsed:list:l1', ['Shelter']);
      cleanup();

      render(<ListView ctx={layout} listId="l1" go={() => {}} />);
      await screen.findByText('Tent');
      await waitFor(() =>
        expect(screen.getByRole('button', { name: 'Shelter' }).getAttribute('aria-expanded')).toBe('false'),
      );
      cleanup();
    }
  });

  // On a phone or in a narrow frame seven columns do not fit: entries become rows with their fields below.
  describe('in the compact layout', () => {
    const compact = { ...ctx, compact: true };
    const renderCompact = () => render(<ListView ctx={compact} listId="l1" go={() => {}} />);

    it('renders rows instead of tables with the fields below each entry', async () => {
      current = view({
        groups: [
          {
            ...view().groups[0]!,
            entries: [
              entry({
                manufacturer: 'MSR',
                product: 'Hubba',
                quantity: 2,
                lineWeightCg: 200000,
                price: { original: { cents: 10000, currency: 'CHF' }, converted: { cents: 10500, currency: 'EUR' } },
              }),
            ],
          },
        ],
      });
      const { container } = renderCompact();
      await screen.findByText('Tent');
      expect(container.querySelector('table')).toBeNull();
      const row = screen.getByText('Tent').closest('li')!;
      expect(row.textContent).toContain('2.00 kg');
      // No hover on a phone: the unit price (and the original before conversion) is spelled out;
      // the quantity itself is in the field below. Intl separates the currency code with a no-break space.
      expect(row.textContent!.replace(/\u00a0/g, ' ')).toContain('MSR / Hubba · Unit price: €105.00 (CHF 100.00)');
      expect(row.textContent).not.toContain('2 ×');
      expect(screen.getByLabelText('Quantity: Tent')).toBeTruthy();
      expect(screen.getByLabelText('Worn: Tent')).toBeTruthy();
      expect(screen.getByRole('button', { name: 'Remove from list: Tent' })).toBeTruthy();
    });

    it('updates and removes entries from the row', async () => {
      renderCompact();
      await screen.findByText('Tent');
      typeInto(screen.getByLabelText('Quantity: Tent'), '3');
      await waitFor(() => expect(body('updateEntry')).toEqual({ listId: 'l1', itemId: 'i1', quantity: 3, wornQuantity: 0 }));
      await waitFor(() => expect((screen.getByLabelText('Quantity: Tent') as HTMLInputElement).disabled).toBe(false));
      fireEvent.click(screen.getByRole('button', { name: 'Remove from list: Tent' }));
      await waitFor(() => expect(body('removeEntry')).toEqual({ listId: 'l1', itemId: 'i1' }));
    });

    it('docks the list name with the pack weight in the header card', async () => {
      render(<ListView ctx={ctx} listId="l1" go={() => {}} />);
      await screen.findByText('Tent');
      const bar = screen.getByRole('heading', { level: 1, name: 'Alps' }).closest('.gc-view-head--sticky')!;
      expect(bar.textContent).toContain('Pack weight');
      expect(bar.textContent).toContain('1.00 kg');
      // Sticky only holds within its parent, so the bar sits right in the view, not in the header.
      expect(bar.closest('header')).toBeNull();
    });

    it('puts the list name and "+" into the phone header and docks the pack weight below', async () => {
      const slot = document.createElement('div');
      document.body.append(slot);
      const go = vi.fn();
      const { container } = render(
        <Shell.Provider value={{ compact: true, slot }}>
          <ListView ctx={compact} listId="l1" go={go} />
        </Shell.Provider>,
      );
      await screen.findByText('Tent');
      expect(within(slot).getByRole('heading', { level: 1 }).textContent).toBe('Alps');
      fireEvent.click(within(slot).getByRole('button', { name: '+ from closet' }));
      expect(go).toHaveBeenCalledWith({ view: 'closet', target: 'l1' });
      expect(container.querySelector('.gc-progress')!.textContent).toContain('1.00 kg');
      expect(container.querySelector('.gc-view-head')).toBeNull();
      slot.remove();
    });

    it('keeps the list editing behind "Edit list"', async () => {
      const go = vi.fn();
      render(<ListView ctx={compact} listId="l1" go={go} />);
      await screen.findByText('Tent');
      expect(screen.queryByLabelText('Rename list')).toBeNull();
      expect(screen.queryByRole('button', { name: 'Share' })).toBeNull();
      fireEvent.click(screen.getByRole('button', { name: '+ from closet' }));
      expect(go).toHaveBeenCalledWith({ view: 'closet', target: 'l1' });

      const edit = screen.getByRole('button', { name: 'Edit list' });
      expect(edit.getAttribute('aria-expanded')).toBe('false');
      fireEvent.click(edit);
      expect(edit.getAttribute('aria-expanded')).toBe('true');
      expect(screen.getByLabelText('Rename list')).toBeTruthy();
      expect(screen.getByLabelText('List description')).toBeTruthy();
      expect(screen.getByRole('button', { name: 'Share' })).toBeTruthy();
      expect(screen.getByRole('button', { name: 'Import' })).toBeTruthy();
      expect(screen.getByRole('button', { name: 'Delete list' })).toBeTruthy();
      // "+ from closet" stays outside the panel, once.
      expect(screen.getAllByRole('button', { name: '+ from closet' })).toHaveLength(1);
    });

    it('shows a read-only list without fields or editing', async () => {
      current = view({
        isOwner: false,
        canEdit: false,
        ownerId: 2,
        ownerName: 'Ann',
        groups: [{ ...view().groups[0]!, entries: [entry({ quantity: 3, wornQuantity: 1 })] }],
      });
      renderCompact();
      await screen.findByText('Tent');
      expect(screen.queryByLabelText('Quantity: Tent')).toBeNull();
      expect(screen.queryByRole('button', { name: 'Edit list' })).toBeNull();
      expect(screen.getByText('Tent').closest('li')!.textContent).toContain('3 × CHF');
      expect(screen.getByText('Tent').closest('li')!.textContent).toContain('1 worn');
    });

    it('sums each group by weight and lists the totals', async () => {
      renderCompact();
      await screen.findByText('Tent');
      expect(screen.getByRole('region', { name: 'Shelter' }).querySelector('.gc-row-sum')!.textContent).toBe('Total weight1.00 kg');
      const totals = screen.getByTestId('list-totals');
      const value = (label: string) => within(totals).getByText(label).nextElementSibling!.textContent;
      expect(value('Pack weight')).toBe('1.00 kg');
      expect(value('Total price')).toContain('CHF');
    });
  });
});

describe('ListView offline', () => {
  const twoTents = () => view({ groups: [{ ...view().groups[0]!, entries: [entry({ quantity: 2, lineWeightCg: 200000 })], weightCg: 200000 }], totals: { ...view().totals, weightCg: 200000, packCg: 200000 } });
  const packWeight = (container: Element) => container.querySelector('.gc-pack-weight')!.textContent;

  it('applies a worn change at once and says it waits', async () => {
    current = twoTents();
    const { container } = render(<ListView ctx={ctx} listId="l1" go={() => {}} />);
    await screen.findByText('Tent');
    expect(packWeight(container)).toContain('2.00 kg');
    goOffline();
    typeInto(wornField(), '1');
    await waitFor(() => expect(packWeight(container)).toContain('1.00 kg'));
    expect(wornField().value).toBe('1');
    const bar = container.querySelector('.gc-view-head')!;
    expect(within(bar as HTMLElement).getByRole('status').textContent).toBe('Offline – 1 changes waiting');
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('cached reload keeps queued worn', async () => {
    current = twoTents();
    const { container, rerender } = render(<ListView ctx={ctx} listId="l1" go={() => {}} />);
    await screen.findByText('Tent');
    goOffline();
    typeInto(wornField(), '1');
    await waitFor(() => expect(packWeight(container)).toContain('1.00 kg'));
    rerender(<ListView ctx={ctx} listId="l1" go={() => {}} />);
    await new Promise((r) => setTimeout(r, 0));
    expect(wornField().value).toBe('1');
  });

  it('lowering qty below worn lowers worn in the same patch', async () => {
    current = view({ groups: [{ ...view().groups[0]!, entries: [entry({ quantity: 2, wornQuantity: 2 })] }] });
    render(<ListView ctx={ctx} listId="l1" go={() => {}} />);
    await screen.findByText('Tent');
    goOffline();
    typeInto(screen.getByLabelText('Quantity: Tent'), '1');
    await waitFor(() => expect(offline.pending('updateEntry')).toHaveLength(1));
    expect(offline.pending('updateEntry')[0]!.input).toEqual({ listId: 'l1', itemId: 'i1', quantity: 1, wornQuantity: 1 });
    expect(offline.pending('updateEntry')[0]!.label).toBe('Tent – Alps: Qty 1, Worn 1');
  });

  it('sends the merged edit once when back online and reloads', async () => {
    current = twoTents();
    render(<ListView ctx={ctx} listId="l1" go={() => {}} />);
    await screen.findByText('Tent');
    goOffline();
    typeInto(screen.getByLabelText('Quantity: Tent'), '3');
    typeInto(wornField(), '1');
    await waitFor(() => expect(offline.pending('updateEntry')).toHaveLength(1));
    invoke.mockReset();
    invoke.mockImplementation(async (sub: string) => ({ data: sub === '/getListView' ? current : null }));
    offline.markOnline();
    await waitFor(() => expect(invoke.mock.calls.filter((c) => c[0] === '/getListView')).toHaveLength(1));
    const updates = invoke.mock.calls.filter((c) => c[0] === '/updateEntry');
    expect(updates).toHaveLength(1);
    expect(body('updateEntry')).toEqual({ listId: 'l1', itemId: 'i1', quantity: 3, wornQuantity: 1 });
  });

  it('blocks the actions that need a connection on the desktop', async () => {
    const go = vi.fn();
    render(<ListView ctx={ctx} listId="l1" go={go} />);
    await screen.findByText('Tent');
    goOffline();
    const fromCloset = await screen.findByRole('button', { name: '+ from closet' });
    await waitFor(() => expect(fromCloset.getAttribute('aria-disabled')).toBe('true'));
    fireEvent.click(fromCloset);
    expect(go).not.toHaveBeenCalled();
    expect(offline.state().hint).toBe('Needs a connection');
    expect(screen.getByRole('button', { name: 'Remove from list: Tent' }).getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(screen.getByRole('button', { name: 'Remove from list: Tent' }));
    expect(body('removeEntry')).toBeUndefined();
    expect(screen.getByRole('button', { name: 'Share' }).getAttribute('aria-disabled')).toBe('true');
    expect((screen.getByLabelText('Rename list') as HTMLInputElement).readOnly).toBe(true);
    expect((screen.getByLabelText('List description') as HTMLTextAreaElement).readOnly).toBe(true);
    expect(screen.getByRole('button', { name: 'Rename list' }).getAttribute('aria-disabled')).toBe('true');
  });

  it('blocks "Edit list" in the compact layout', async () => {
    render(<ListView ctx={{ ...ctx, compact: true }} listId="l1" go={() => {}} />);
    await screen.findByText('Tent');
    goOffline();
    const edit = await screen.findByRole('button', { name: 'Edit list' });
    await waitFor(() => expect(edit.getAttribute('aria-disabled')).toBe('true'));
    fireEvent.click(edit);
    expect(edit.getAttribute('aria-expanded')).toBe('false');
  });

  it('keeps a saved value shown until the reload lands', async () => {
    current = view({ groups: [{ ...view().groups[0]!, entries: [entry({ quantity: 3 })] }] });
    let releaseReload: () => void = () => {};
    render(<ListView ctx={ctx} listId="l1" go={() => {}} />);
    await screen.findByText('Tent');
    invoke.mockImplementation(async (sub: string) => {
      if (sub === '/getListView') {
        await new Promise<void>((resolve) => (releaseReload = resolve));
        return { data: current };
      }
      return { data: null };
    });
    typeInto(wornField(), '2');
    await waitFor(() => expect(body('updateEntry')).toBeTruthy());
    await new Promise((r) => setTimeout(r, 0));
    expect(offline.pending()).toEqual([]);
    expect(wornField().value).toBe('2');
    current = view({ groups: [{ ...view().groups[0]!, entries: [entry({ quantity: 3, wornQuantity: 2 })] }] });
    releaseReload();
    await waitFor(() => expect(offline.overlay()).toEqual([]));
    expect(wornField().value).toBe('2');
  });

    it('keeps a worn count lowered offline when the field is left right away', async () => {
    current = view({ groups: [{ ...view().groups[0]!, entries: [entry({ quantity: 1, wornQuantity: 1 })] }] });
    render(<ListView ctx={ctx} listId="l1" go={() => {}} />);
    await screen.findByText('Tent');
    goOffline();
    const field = wornField();
    fireEvent.input(field, { target: { value: '0' } });
    nativeChange(field, '0');
    fireEvent.blur(field);
    await new Promise((r) => setTimeout(r, 20));
    expect(offline.pending('updateEntry').map((e) => e.input)).toEqual([{ listId: 'l1', itemId: 'i1', quantity: 1, wornQuantity: 0 }]);
    expect(wornField().value).toBe('0');
  });

    it('says a list never loaded is not available offline', async () => {
    goOffline();
    render(<ListView ctx={ctx} listId="l9" go={() => {}} />);
    expect((await screen.findByRole('alert')).textContent).toBe('Not available offline');
  });
});
