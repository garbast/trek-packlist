// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { normalizeContext } from '../../src/client/context';
import { clearReadCache } from '../../src/client/api';
import { setLanguage } from '../../src/client/i18n';
import { offline } from '../../src/client/offline';
import { applyArchived, ClosetView, filterLoaded } from '../../src/client/views/ClosetView';

/** A real change event: Testing Library turns fireEvent.change into input once preact/compat is loaded. */
const nativeChange = (field: HTMLElement, value: string) => {
  (field as HTMLInputElement).value = value;
  field.dispatchEvent(new Event('change', { bubbles: true }));
};

const item = (id: string, name: string, inLists: Array<{ id: string; name: string; quantity: number }> = []) => ({
  id,
  closetId: 'c1',
  categoryId: null,
  name,
  manufacturer: null,
  product: null,
  weightCg: 1000,
  price: { cents: 13190, currency: 'CHF' },
  url: null,
  description: `desc ${name}`,
  archived: false,
  inLists,
});

/** Types into a field the way a browser does: input events while typing, change on commit. */
const typeInto = (field: HTMLElement, value: string) => {
  fireEvent.input(field, { target: { value } });
  nativeChange(field, value);
};

/** A getCloset answer whose items are all uncategorized. */
const loose = (items: unknown[], over: Record<string, unknown> = {}) => ({
  categories: [],
  groups: [{ categoryId: null, total: items.length, offset: 0, items, ...over }],
});

const ctx = normalizeContext({ userId: '1', user: { name: 'Me' }, locale: 'en-US', formats: { currency: 'EUR' } });
let invoke: ReturnType<typeof vi.fn>;
let openExternal: ReturnType<typeof vi.fn>;

beforeEach(() => {
  invoke = vi.fn(async (sub: string) => {
    const data: Record<string, unknown> = {
      '/listClosets': [{ id: 'c1', ownerId: 1, ownerName: 'Me', isOwn: true, canEdit: true }],
      '/myLists': [{ id: 'l1', name: 'Trip', ownerId: 1, ownerName: 'Me', isOwn: true, entryCount: 1 }],
      '/getCloset': loose([item('a', 'Alpha', [{ id: 'l1', name: 'Trip', quantity: 2 }]), item('b', 'Beta')]),
    };
    return { data: data[sub] ?? null };
  });
  openExternal = vi.fn();
  (globalThis as { trek?: unknown }).trek = { invoke, openExternal };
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
const goOffline = () => {
  invoke.mockImplementation(networkError);
  offline.markOffline();
};

describe('ClosetView', () => {
  it('shows original-currency prices', async () => {
    render(<ClosetView ctx={ctx} />);
    expect(await screen.findAllByText(/CHF/)).toHaveLength(2);
  });

  it('ticks and unticks items against the target list', async () => {
    render(<ClosetView ctx={ctx} />);
    await screen.findByText('Alpha');
    fireEvent.change(screen.getByLabelText('Target list'), { target: { value: 'l1' } });
    const alpha = screen.getByLabelText('In target list: Alpha') as HTMLInputElement;
    const beta = screen.getByLabelText('In target list: Beta') as HTMLInputElement;
    expect(alpha.checked).toBe(true);
    expect(beta.checked).toBe(false);

    fireEvent.click(beta);
    await waitFor(() =>
      expect(invoke).toHaveBeenCalledWith('/addEntry', { method: 'POST', body: { input: { listId: 'l1', itemId: 'b' } } }),
    );
    fireEvent.click(alpha);
    await waitFor(() =>
      expect(invoke).toHaveBeenCalledWith('/removeEntry', { method: 'POST', body: { input: { listId: 'l1', itemId: 'a' } } }),
    );
  });

  it('shows a quantity field next to the tick only while a target list is chosen', async () => {
    render(<ClosetView ctx={ctx} />);
    await screen.findByText('Alpha');
    expect(screen.queryByLabelText('Quantity: Alpha')).toBeNull();
    fireEvent.change(screen.getByLabelText('Target list'), { target: { value: 'l1' } });
    expect((screen.getByLabelText('Quantity: Alpha') as HTMLInputElement).value).toBe('2');
    expect((screen.getByLabelText('Quantity: Beta') as HTMLInputElement).value).toBe('');
  });

  it('changes the quantity of a ticked item in the target list', async () => {
    render(<ClosetView ctx={ctx} />);
    await screen.findByText('Alpha');
    fireEvent.change(screen.getByLabelText('Target list'), { target: { value: 'l1' } });
    const qty = screen.getByLabelText('Quantity: Alpha') as HTMLInputElement;
    typeInto(qty, '4');
    await waitFor(() =>
      expect(invoke).toHaveBeenCalledWith('/updateEntry', {
        method: 'POST',
        body: { input: { listId: 'l1', itemId: 'a', quantity: 4 } },
      }),
    );
    await waitFor(() => expect(qty.value).toBe('4'));
  });

  it('adds an unticked item with the typed quantity', async () => {
    render(<ClosetView ctx={ctx} />);
    await screen.findByText('Alpha');
    fireEvent.change(screen.getByLabelText('Target list'), { target: { value: 'l1' } });
    typeInto(screen.getByLabelText('Quantity: Beta'), '3');
    await waitFor(() =>
      expect(invoke).toHaveBeenCalledWith('/addEntry', {
        method: 'POST',
        body: { input: { listId: 'l1', itemId: 'b', quantity: 3 } },
      }),
    );
    await waitFor(() => expect((screen.getByLabelText('In target list: Beta') as HTMLInputElement).checked).toBe(true));
    expect((screen.getByLabelText('Quantity: Beta') as HTMLInputElement).value).toBe('3');
  });

  it('resets an invalid quantity without calling the server', async () => {
    render(<ClosetView ctx={ctx} />);
    await screen.findByText('Alpha');
    fireEvent.change(screen.getByLabelText('Target list'), { target: { value: 'l1' } });
    const qty = screen.getByLabelText('Quantity: Alpha') as HTMLInputElement;
    typeInto(qty, '0');
    expect(qty.value).toBe('2');
    typeInto(qty, '1000');
    expect(qty.value).toBe('2');
    expect(invoke.mock.calls.some(([sub]) => sub === '/updateEntry')).toBe(false);
  });

  it('takes a three-digit quantity', async () => {
    render(<ClosetView ctx={ctx} />);
    await screen.findByText('Alpha');
    fireEvent.change(screen.getByLabelText('Target list'), { target: { value: 'l1' } });
    const qty = screen.getByLabelText('Quantity: Alpha') as HTMLInputElement;
    expect(qty.max).toBe('999');
    typeInto(qty, '120');
    await waitFor(() => expect(invoke.mock.calls.some(([sub]) => sub === '/updateEntry')).toBe(true));
  });

  it('shows quantity 1 after ticking an item', async () => {
    render(<ClosetView ctx={ctx} />);
    await screen.findByText('Alpha');
    fireEvent.change(screen.getByLabelText('Target list'), { target: { value: 'l1' } });
    fireEvent.click(screen.getByLabelText('In target list: Beta'));
    await waitFor(() => expect((screen.getByLabelText('Quantity: Beta') as HTMLInputElement).value).toBe('1'));
  });

  it('updates a ticked row locally without reloading the closet', async () => {
    render(<ClosetView ctx={ctx} />);
    await screen.findByText('Alpha');
    fireEvent.change(screen.getByLabelText('Target list'), { target: { value: 'l1' } });
    const loadsBefore = invoke.mock.calls.filter(([sub]) => sub === '/getCloset').length;
    fireEvent.click(screen.getByLabelText('In target list: Beta'));
    await waitFor(() => expect((screen.getByLabelText('In target list: Beta') as HTMLInputElement).checked).toBe(true));
    fireEvent.click(screen.getByLabelText('In target list: Alpha'));
    await waitFor(() => expect((screen.getByLabelText('In target list: Alpha') as HTMLInputElement).checked).toBe(false));
    expect(invoke.mock.calls.filter(([sub]) => sub === '/getCloset').length).toBe(loadsBefore);
  });

  it('ignores a stale getCloset response when reloads overlap', async () => {
    render(<ClosetView ctx={ctx} />);
    await screen.findByText('Alpha');

    // Two searches trigger two overlapping reloads; the first is slow and must lose.
    let releaseSlow!: () => void;
    const slow = new Promise<void>((r) => { releaseSlow = r; });
    let getClosetCalls = 0;
    invoke.mockImplementation(async (sub: string) => {
      if (sub === '/getCloset') {
        getClosetCalls++;
        if (getClosetCalls === 1) { await slow; return { data: loose([item('s', 'Stale')]) }; }
        return { data: loose([item('f', 'Fresh')]) };
      }
      return { data: null };
    });

    const search = screen.getByLabelText('Search items');
    fireEvent.input(search, { target: { value: 'st' } });
    await waitFor(() => expect(getClosetCalls).toBe(1), { timeout: 2000 });
    fireEvent.input(search, { target: { value: 'fr' } });
    await waitFor(() => expect(getClosetCalls).toBe(2), { timeout: 2000 });
    await screen.findByText('Fresh');
    releaseSlow();
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.queryByText('Stale')).toBeNull();
    expect(screen.getByText('Fresh')).toBeTruthy();
  });

  it('remounts the form when switching to another item', async () => {
    render(<ClosetView ctx={ctx} />);
    await screen.findByText('Alpha');
    const edits = screen.getAllByRole('button', { name: 'Edit' });
    fireEvent.click(edits[0]!);
    expect((screen.getByLabelText('Name') as HTMLInputElement).value).toBe('Alpha');
    fireEvent.click(edits[1]!);
    expect((screen.getByLabelText('Name') as HTMLInputElement).value).toBe('Beta');
    expect((screen.getByLabelText('Description') as HTMLTextAreaElement).value).toBe('desc Beta');
  });

  it('opens the item form in a modal dialog and closes it with Escape', async () => {
    render(<ClosetView ctx={ctx} />);
    await screen.findByText('Alpha');
    expect(screen.queryByRole('dialog')).toBeNull();
    fireEvent.click(screen.getAllByRole('button', { name: 'Edit' })[0]!);
    const dialog = screen.getByRole('dialog', { name: 'Edit item' });
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    expect((within(dialog).getByLabelText('Name') as HTMLInputElement).value).toBe('Alpha');
    expect(document.activeElement).toBe(within(dialog).getByLabelText('Name'));
    fireEvent.keyDown(dialog, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('opens a new item in the modal too and closes it on the backdrop', async () => {
    render(<ClosetView ctx={ctx} />);
    await screen.findByText('Alpha');
    fireEvent.click(screen.getByRole('button', { name: '+ item' }));
    expect(screen.getByRole('dialog', { name: 'New item' })).toBeTruthy();
    fireEvent.mouseDown(document.querySelector('.gc-modal-backdrop')!);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it("lets a list grantee tick items from the list owner's closet into that list", async () => {
    invoke.mockImplementation(async (sub: string) => {
      const data: Record<string, unknown> = {
        '/getClosetSummary': { id: 'c2', ownerId: 2, ownerName: 'Ann', isOwn: false, canEdit: false },
        '/myLists': [{ id: 'l2', name: 'Alps', ownerId: 2, ownerName: 'Ann', isOwn: false, entryCount: 0 }],
        '/getCloset': loose([item('a', 'Alpha')]),
      };
      return { data: data[sub] ?? null };
    });
    render(<ClosetView ctx={ctx} closetId="c2" targetListId="l2" />);
    await screen.findByText('Closet of Ann');
    expect(invoke).toHaveBeenCalledWith('/getClosetSummary', { method: 'POST', body: { input: { closetId: 'c2' } } });
    expect(invoke).not.toHaveBeenCalledWith('/listClosets', expect.anything());
    const alpha = (await screen.findByLabelText('In target list: Alpha')) as HTMLInputElement;
    await waitFor(() => expect(alpha.disabled).toBe(false));
    expect(screen.queryByRole('button', { name: 'Edit' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Archive' })).toBeNull();
    fireEvent.click(alpha);
    await waitFor(() =>
      expect(invoke).toHaveBeenCalledWith('/addEntry', { method: 'POST', body: { input: { listId: 'l2', itemId: 'a' } } }),
    );
  });

  it('does not offer ticking into a list the viewer cannot add these items to', async () => {
    invoke.mockImplementation(async (sub: string) => {
      const data: Record<string, unknown> = {
        '/getClosetSummary': { id: 'c2', ownerId: 2, ownerName: 'Ann', isOwn: false, canEdit: false },
        '/myLists': [{ id: 'l1', name: 'Mine', ownerId: 1, ownerName: 'Me', isOwn: true, entryCount: 0 }],
        '/getCloset': loose([item('a', 'Alpha')]),
      };
      return { data: data[sub] ?? null };
    });
    render(<ClosetView ctx={ctx} closetId="c2" targetListId="l1" />);
    const alpha = (await screen.findByLabelText('In target list: Alpha')) as HTMLInputElement;
    await new Promise((r) => setTimeout(r, 10));
    expect(alpha.disabled).toBe(true);
  });

  it('shows a not-available state for a forbidden or unknown closet', async () => {
    invoke.mockImplementation(async (sub: string) => {
      if (sub === '/getClosetSummary') throw { code: 403 };
      return { data: sub === '/myLists' ? [] : null };
    });
    render(<ClosetView ctx={ctx} closetId="gone" />);
    expect(await screen.findByText('This closet is not available.')).toBeTruthy();
    expect(screen.queryByText('Loading…')).toBeNull();
    expect(invoke).not.toHaveBeenCalledWith('/getCloset', expect.anything());
  });

  it('opens item links through the host instead of a blocked popup', async () => {
    invoke.mockImplementation(async (sub: string) => {
      const data: Record<string, unknown> = {
        '/listClosets': [{ id: 'c1', ownerId: 1, ownerName: 'Me', isOwn: true, canEdit: true }],
        '/myLists': [],
        '/getCloset': loose([{ ...item('a', 'Alpha'), url: 'https://example.com/tent' }]),
      };
      return { data: data[sub] ?? null };
    });
    render(<ClosetView ctx={ctx} />);
    const link = await screen.findByRole('link', { name: 'Alpha' });
    expect(link.getAttribute('target')).toBeNull();
    const event = new MouseEvent('click', { bubbles: true, cancelable: true });
    link.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
    expect(openExternal).toHaveBeenCalledWith('https://example.com/tent');
  });

  it('loads the next page of one card only', async () => {
    const clothing = { id: 'k1', name: 'Clothing', sortOrder: 0 };
    const page1 = Array.from({ length: 20 }, (_, i) => ({ ...item(`a${i}`, `Shirt ${i}`), categoryId: 'k1' }));
    invoke.mockImplementation(async (sub: string, init: { body: { input: { categoryId?: string | null; offset?: number } } }) => {
      const input = init.body.input;
      const data: Record<string, unknown> = {
        '/listClosets': [{ id: 'c1', ownerId: 1, ownerName: 'Me', isOwn: true, canEdit: true }],
        '/myLists': [],
        '/getCloset':
          input.categoryId === 'k1'
            ? { categories: [clothing], groups: [{ categoryId: 'k1', total: 21, offset: input.offset, items: [{ ...item('z', 'Zip shirt'), categoryId: 'k1' }] }] }
            : { categories: [clothing], groups: [{ categoryId: 'k1', total: 21, offset: 0, items: page1 }, { categoryId: null, total: 1, offset: 0, items: [item('b', 'Loose hat')] }] },
      };
      return { data: data[sub] ?? null };
    });
    render(<ClosetView ctx={ctx} />);
    await screen.findByText('Shirt 0');
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    await screen.findByText('Zip shirt');
    expect(invoke).toHaveBeenCalledWith('/getCloset', {
      method: 'POST',
      body: { input: expect.objectContaining({ closetId: 'c1', categoryId: 'k1', offset: 20, limit: 20 }) },
    });
    expect(screen.queryByText('Shirt 0')).toBeNull();
    expect(screen.getByText('Loose hat')).toBeTruthy();
  });

  it('docks the search and the target list in a bar of their own', async () => {
    render(<ClosetView ctx={ctx} />);
    await screen.findByText('Alpha');
    const bar = screen.getByRole('searchbox', { name: 'Search items' }).parentElement!;
    expect(bar.classList.contains('gc-progress')).toBe(true);
    expect(within(bar).getByRole('combobox', { name: 'Target list' })).toBeTruthy();
    // Sticky only holds within its parent, so the bar is a direct child of the view.
    expect(bar.parentElement!.querySelector(':scope > .gc-view-head')).toBeTruthy();
  });

  it('remembers collapsed categories per closet', async () => {
    const set = vi.fn(async () => undefined);
    (globalThis as { trek?: { session?: unknown } }).trek!.session = { get: async () => ['' ], set };
    render(<ClosetView ctx={ctx} />);
    await screen.findByText('Alpha');
    const toggle = screen.getByRole('button', { name: 'Uncategorized' });
    await waitFor(() => expect(toggle.getAttribute('aria-expanded')).toBe('false'));
    fireEvent.click(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(set).toHaveBeenLastCalledWith('collapsed:closet:c1', []);
  });

  it('renders rows in the compact layout', async () => {
    const { container } = render(<ClosetView ctx={{ ...ctx, compact: true }} />);
    await screen.findByText('Alpha');
    expect(container.querySelector('table')).toBeNull();
    expect(screen.getByText('Alpha').closest('li')).toBeTruthy();
  });
});

describe('applyArchived', () => {
  const data = () => ({ categories: [], groups: [{ categoryId: null, total: 3, offset: 0, items: [item('a', 'Alpha'), item('b', 'Beta')] }] });

  it('drops an archived item from the default view and lowers the count', () => {
    const original = data();
    const copy = structuredClone(original);
    const next = applyArchived(original, new Map([['a', true]]), false);
    expect(next.groups[0]!.items.map((i) => i.name)).toEqual(['Beta']);
    expect(next.groups[0]!.total).toBe(2);
    expect(original).toEqual(copy);
  });

  it('marks it archived while archived items are shown', () => {
    const next = applyArchived(data(), new Map([['a', true]]), true);
    expect(next.groups[0]!.items.map((i) => [i.name, i.archived])).toEqual([
      ['Alpha', true],
      ['Beta', false],
    ]);
  });

  it('unarchives', () => {
    const original = data();
    original.groups[0]!.items[0]!.archived = true;
    const next = applyArchived(original, new Map([['a', false]]), true);
    expect(next.groups[0]!.items[0]!.archived).toBe(false);
  });
});

describe('filterLoaded', () => {
  it('keeps the loaded items matching name or product and drops empty groups', () => {
    const beta = { ...item('b', 'Beta'), product: 'Down Jacket' };
    const data = {
      categories: [],
      groups: [
        { categoryId: null, total: 9, offset: 0, items: [item('a', 'Alpha'), beta] },
        { categoryId: 'k', total: 1, offset: 0, items: [item('c', 'Gamma')] },
      ],
    };
    const next = filterLoaded(data, 'down');
    expect(next.groups).toHaveLength(1);
    expect(next.groups[0]!.items.map((i) => i.name)).toEqual(['Beta']);
    expect(next.groups[0]!.total).toBe(1);
    expect(filterLoaded(data, 'ALP').groups[0]!.items.map((i) => i.name)).toEqual(['Alpha']);
  });

  it('keeps Import and the archived toggle in the header menu', async () => {
    render(<ClosetView ctx={ctx} />);
    await screen.findByText('Alpha');
    expect(screen.queryByLabelText('Show archived')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'More actions' }));
    const toggle = screen.getByRole('menuitemcheckbox', { name: 'Show archived' });
    expect(toggle.getAttribute('aria-checked')).toBe('false');
    expect(screen.getByRole('menuitem', { name: 'Import' })).toBeTruthy();
    fireEvent.click(toggle);
    expect(screen.queryByRole('menu')).toBeNull();
    await waitFor(() =>
      expect(invoke.mock.calls.some(([sub, init]) => sub === '/getCloset' && (init as { body: { input: { includeArchived?: boolean } } }).body.input.includeArchived)).toBe(true),
    );
    fireEvent.click(screen.getByRole('button', { name: 'More actions' }));
    expect(screen.getByRole('menuitemcheckbox', { name: 'Show archived' }).getAttribute('aria-checked')).toBe('true');
  });
});

describe('ClosetView offline', () => {
  it('archives offline from the desktop actions and sends it once back online', async () => {
    render(<ClosetView ctx={ctx} />);
    await screen.findByText('Alpha');
    goOffline();
    fireEvent.click(screen.getAllByRole('button', { name: 'Archive' })[0]!);
    await waitFor(() => expect(screen.queryByText('Alpha')).toBeNull());
    const bar = document.querySelector('.gc-closet-bar') as HTMLElement;
    expect(within(bar).getByRole('status').textContent).toBe('Offline – 1 changes waiting');
    expect(offline.pending('setArchived')[0]!.input).toEqual({ id: 'a', archived: true });
    expect(offline.pending('setArchived')[0]!.label).toBe('Alpha: archived');
    invoke.mockReset();
    invoke.mockImplementation(async (sub: string) => ({ data: sub === '/getCloset' ? loose([item('b', 'Beta')]) : null }));
    offline.markOnline();
    await waitFor(() => expect(invoke.mock.calls.filter((c) => c[0] === '/getCloset').length).toBeGreaterThan(0));
    expect(invoke.mock.calls.filter((c) => c[0] === '/setArchived')).toHaveLength(1);
  });

  it('archives offline from the compact menu', async () => {
    render(<ClosetView ctx={{ ...ctx, compact: true }} />);
    await screen.findByText('Alpha');
    goOffline();
    fireEvent.click(screen.getByRole('button', { name: 'Actions for Alpha' }));
    fireEvent.click(within(screen.getByRole('menu')).getByRole('menuitem', { name: 'Archive' }));
    await waitFor(() => expect(screen.queryByText('Alpha')).toBeNull());
    expect(offline.pending('setArchived')).toHaveLength(1);
  });

  it('searches the loaded items offline without asking the server', async () => {
    render(<ClosetView ctx={ctx} />);
    await screen.findByText('Alpha');
    goOffline();
    invoke.mockClear();
    fireEvent.input(screen.getByLabelText('Search items'), { target: { value: 'bet' } });
    await waitFor(() => expect(screen.queryByText('Alpha')).toBeNull());
    expect(screen.getByText('Beta')).toBeTruthy();
    expect(screen.getByText('Offline: searching loaded items only')).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('blocks the controls that need a connection but keeps the target list', async () => {
    render(<ClosetView ctx={ctx} />);
    await screen.findByText('Alpha');
    fireEvent.change(screen.getByLabelText('Target list'), { target: { value: 'l1' } });
    goOffline();
    await waitFor(() => expect(screen.getByRole('button', { name: '+ item' }).getAttribute('aria-disabled')).toBe('true'));
    const beta = screen.getByLabelText('In target list: Beta') as HTMLInputElement;
    expect(beta.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(beta);
    expect(beta.checked).toBe(false);
    expect(invoke.mock.calls.filter((c) => c[0] === '/addEntry')).toHaveLength(0);
    expect((screen.getByLabelText('Quantity: Alpha') as HTMLInputElement).disabled).toBe(true);
    expect(screen.getAllByRole('button', { name: 'Edit' })[0]!.getAttribute('aria-disabled')).toBe('true');
    expect(screen.getAllByRole('button', { name: 'Delete item' })[0]!.getAttribute('aria-disabled')).toBe('true');
    // Import and the archived toggle wait in the header's menu, blocked there too.
    fireEvent.click(screen.getByRole('button', { name: 'More actions' }));
    expect(screen.getByRole('menuitem', { name: 'Import' }).getAttribute('aria-disabled')).toBe('true');
    expect(screen.getByRole('menuitemcheckbox', { name: 'Show archived' }).getAttribute('aria-disabled')).toBe('true');
    expect((screen.getByLabelText('Target list') as HTMLSelectElement).disabled).toBe(false);
  });

  it('says a page that was never loaded is not available offline', async () => {
    const page1 = Array.from({ length: 20 }, (_, i) => item(`a${i}`, `Shirt ${i}`));
    invoke.mockImplementation(async (sub: string) => {
      const data: Record<string, unknown> = {
        '/listClosets': [{ id: 'c1', ownerId: 1, ownerName: 'Me', isOwn: true, canEdit: true }],
        '/myLists': [],
        '/getCloset': loose(page1, { total: 21 }),
      };
      return { data: data[sub] ?? null };
    });
    render(<ClosetView ctx={ctx} />);
    await screen.findByText('Shirt 0');
    goOffline();
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    const bar = document.querySelector('.gc-closet-bar') as HTMLElement;
    await waitFor(() => expect(within(bar).getByRole('status').textContent).toBe('Not available offline'));
    expect(screen.getByText('Shirt 0')).toBeTruthy();
  });

  it("keeps archiving another person's closet online-only", async () => {
    invoke.mockImplementation(async (sub: string) => {
      const data: Record<string, unknown> = {
        '/getClosetSummary': { id: 'c2', ownerId: 2, ownerName: 'Ann', isOwn: false, canEdit: true },
        '/myLists': [],
        '/getCloset': loose([item('a', 'Alpha')]),
      };
      return { data: data[sub] ?? null };
    });
    render(<ClosetView ctx={ctx} closetId="c2" />);
    await screen.findByText('Alpha');
    goOffline();
    const archive = screen.getByRole('button', { name: 'Archive' });
    await waitFor(() => expect(archive.getAttribute('aria-disabled')).toBe('true'));
    fireEvent.click(archive);
    expect(offline.pending('setArchived')).toHaveLength(0);
  });
});
