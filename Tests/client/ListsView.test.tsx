// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearReadCache } from '../../src/client/api';
import { normalizeContext } from '../../src/client/context';
import { setLanguage } from '../../src/client/i18n';
import { ListsView } from '../../src/client/views/ListsView';
import { Shell } from '../../src/client/views/Navigation';

const ctx = normalizeContext({ userId: '1', user: { name: 'Me' }, locale: 'en-US', formats: { currency: 'EUR' } });
const eur = (cents: number) => ({ cents, currency: 'EUR' });

const alps = {
  id: 'l1',
  name: 'Alps',
  ownerId: 1,
  ownerName: 'Me',
  isOwn: true,
  entryCount: 3,
  totals: { weightCg: 620000, packCg: 485000, itemCount: 42, price: { converted: eur(123400), perCurrency: [eur(123400)] } },
};
const coast = {
  ...alps,
  id: 'l2',
  name: 'Coast',
  totals: { weightCg: 0, packCg: 0, itemCount: 0, price: { converted: eur(0), perCurrency: [] } },
};

let invoke: ReturnType<typeof vi.fn>;
let confirm: ReturnType<typeof vi.fn>;
let lists: unknown[];

beforeEach(() => {
  lists = [alps, coast];
  invoke = vi.fn(async (sub: string) => {
    if (sub === '/myLists') return { data: lists };
    if (sub === '/createList') return { data: { id: 'l9' } };
    if (sub === '/listUsage') return { data: { visibleTrips: [], otherTripCount: 0 } };
    return { data: null };
  });
  confirm = vi.fn(async () => true);
  (globalThis as { trek?: unknown }).trek = { invoke, confirm };
});

afterEach(() => {
  cleanup();
  clearReadCache();
  setLanguage('en');
  delete (globalThis as { trek?: unknown }).trek;
});

const body = (op: string) => {
  const c = invoke.mock.calls.find((x) => x[0] === `/${op}`);
  return (c?.[1] as { body: { input: unknown } } | undefined)?.body.input;
};
const calls = (op: string) => invoke.mock.calls.filter((x) => x[0] === `/${op}`).length;

describe('ListsView', () => {
  it('asks for the totals and shows them on each card', async () => {
    render(<ListsView ctx={ctx} onOpen={() => {}} />);
    const card = await screen.findByRole('article', { name: 'Alps' });
    expect(body('myLists')).toEqual({ totals: true });
    expect(card.classList.contains('gc-list-card--own')).toBe(true);
    const field = (label: string) => within(card).getByText(label).nextElementSibling!.textContent;
    expect(field('Total')).toBe('6.20 kg');
    expect(field('Pack')).toBe('4.85 kg');
    expect(field('Items')).toBe('42');
    expect(within(card).getByTitle('Value').textContent).toBe('€1,234.00');
  });

  it('leaves out the value badge of a list without prices', async () => {
    render(<ListsView ctx={ctx} onOpen={() => {}} />);
    const card = await screen.findByRole('article', { name: 'Coast' });
    expect(within(card).queryByTitle('Value')).toBeNull();
  });

  it('opens a list from the card, its title and Edit', async () => {
    const onOpen = vi.fn();
    render(<ListsView ctx={ctx} onOpen={onOpen} />);
    const card = await screen.findByRole('article', { name: 'Alps' });
    fireEvent.click(within(card).getByText('Total'));
    fireEvent.click(within(card).getByRole('button', { name: 'Alps' }));
    fireEvent.click(within(card).getByRole('button', { name: 'Edit' }));
    expect(onOpen.mock.calls).toEqual([['l1'], ['l1'], ['l1']]);
  });

  it('duplicates and deletes from the card without opening it', async () => {
    const onOpen = vi.fn();
    render(<ListsView ctx={ctx} onOpen={onOpen} />);
    const card = await screen.findByRole('article', { name: 'Alps' });
    fireEvent.click(within(card).getByRole('button', { name: 'Duplicate' }));
    await waitFor(() => expect(body('duplicateList')).toEqual({ id: 'l1' }));
    fireEvent.click(within(card).getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(body('deleteList')).toEqual({ listId: 'l1' }));
    expect(confirm).toHaveBeenCalledWith(expect.objectContaining({ message: 'Delete list "Alps" permanently?', danger: true }));
    expect(onOpen).not.toHaveBeenCalled();
    // Each action reloads the lists.
    await waitFor(() => expect(calls('myLists')).toBe(3));
  });

  it('keeps the list when the delete is not confirmed', async () => {
    confirm.mockResolvedValue(false);
    render(<ListsView ctx={ctx} onOpen={() => {}} />);
    const card = await screen.findByRole('article', { name: 'Alps' });
    fireEvent.click(within(card).getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(confirm).toHaveBeenCalled());
    expect(calls('deleteList')).toBe(0);
  });

  it('has no inline form; the header action opens a modal that creates and opens the list', async () => {
    const onOpen = vi.fn();
    render(<ListsView ctx={ctx} onOpen={onOpen} />);
    await screen.findByText('Alps');
    expect(screen.queryByLabelText('New list name')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '+ list' }));
    const dialog = screen.getByRole('dialog', { name: 'New list' });
    const create = within(dialog).getByRole('button', { name: 'Create list' }) as HTMLButtonElement;
    expect(create.disabled).toBe(true);
    fireEvent.input(within(dialog).getByLabelText('New list name'), { target: { value: '  Coast ' } });
    fireEvent.click(create);
    await waitFor(() => expect(onOpen).toHaveBeenCalledWith('l9'));
    expect(body('createList')).toEqual({ name: 'Coast' });
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('keeps the modal open with the error when creating fails', async () => {
    invoke.mockImplementation(async (sub: string) => {
      if (sub === '/createList') throw { status: 403, code: 'forbidden' };
      return { data: [] };
    });
    const onOpen = vi.fn();
    render(<ListsView ctx={ctx} onOpen={onOpen} />);
    fireEvent.click(screen.getByRole('button', { name: '+ list' }));
    const dialog = screen.getByRole('dialog', { name: 'New list' });
    fireEvent.input(within(dialog).getByLabelText('New list name'), { target: { value: 'Coast' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Create list' }));
    expect(await within(dialog).findByRole('alert')).toBeTruthy();
    expect(onOpen).not.toHaveBeenCalled();
  });

  describe('on a phone', () => {
    const renderPhone = (onOpen = vi.fn()) => {
      const slot = document.createElement('div');
      document.body.append(slot);
      const view = render(
        <Shell.Provider value={{ compact: true, slot, extras: { current: [] } }}>
          <ListsView ctx={{ ...ctx, compact: true }} onOpen={onOpen} />
        </Shell.Provider>,
      );
      return { ...view, slot, onOpen };
    };

    it('puts the title and a round "+" into the header slot', async () => {
      const { container, slot } = renderPhone();
      await screen.findByText('Alps');
      expect(within(slot).getByRole('heading', { level: 1 }).textContent).toBe('My lists');
      expect(container.querySelector('.gc-view-head')).toBeNull();
      fireEvent.click(within(slot).getByRole('button', { name: '+ list' }));
      expect(screen.getByRole('dialog', { name: 'New list' })).toBeTruthy();
      slot.remove();
    });

    it('keeps the card actions behind "⋯" in a sheet named after the list', async () => {
      const { slot, onOpen } = renderPhone();
      const card = await screen.findByRole('article', { name: 'Alps' });
      expect(within(card).queryByRole('button', { name: 'Delete' })).toBeNull();
      fireEvent.click(within(card).getByRole('button', { name: 'Actions for Alps' }));
      expect(onOpen).not.toHaveBeenCalled();
      const sheet = screen.getByRole('dialog', { name: 'Alps' });
      expect(within(sheet).getAllByRole('menuitem').map((b) => b.textContent)).toEqual(['Duplicate', 'Edit', 'Delete']);
      expect(within(sheet).getByRole('menuitem', { name: 'Delete' }).classList.contains('gc-sheet-item--danger')).toBe(true);
      fireEvent.click(within(sheet).getByRole('menuitem', { name: 'Edit' }));
      expect(onOpen).toHaveBeenCalledWith('l1');
      expect(screen.queryByRole('dialog')).toBeNull();
      slot.remove();
    });
  });
});
