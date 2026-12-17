// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { normalizeContext } from '../../src/client/context';
import { ListsView } from '../../src/client/views/ListsView';
import { RedeemCard } from '../../src/client/views/RedeemCard';
import { SharesView } from '../../src/client/views/SharesView';

const ctx = normalizeContext({ userId: '1', user: { name: 'Me' }, locale: 'en-US', formats: { currency: 'EUR' } });

beforeEach(() => {
  const data: Record<string, unknown> = {
    '/myLists': [
      { id: 'l1', name: 'Alps', ownerId: 1, ownerName: 'Me', isOwn: true, entryCount: 3 },
      { id: 'l3', name: 'Foreign', ownerId: 2, ownerName: 'Zed', isOwn: false, entryCount: 1 },
    ],
    '/listClosets': [
      { id: 'c1', ownerId: 1, ownerName: 'Me', isOwn: true, canEdit: true },
      { id: 'c2', ownerId: 2, ownerName: 'Zed', isOwn: false, canEdit: false },
    ],
    '/listShares': { outgoing: [], incoming: [] },
  };
  (globalThis as { trek?: unknown }).trek = { invoke: vi.fn(async (sub: string) => ({ data: data[sub] ?? null })) };
});

afterEach(() => {
  cleanup();
  delete (globalThis as { trek?: unknown }).trek;
});

/** A card is a glass section; when named, its h3 carries the name. */
const card = (name: string) => {
  const region = screen.getByRole('region', { name });
  expect(region.classList.contains('trek-glass')).toBe(true);
  return region;
};

describe('cards', () => {
  it('My lists: only the own lists, in a card with a table', async () => {
    render(<ListsView onOpen={() => {}} />);
    await screen.findByText('Alps');
    const mine = card('My lists');
    expect(within(mine).getByRole('heading', { level: 3 }).textContent).toBe('My lists');
    expect(within(mine).getAllByRole('columnheader').map((h) => h.textContent)).toEqual(['Name', 'Entries', 'Actions']);
    expect(screen.queryByText('Foreign', { exact: false })).toBeNull();
    expect(screen.getAllByRole('region')).toHaveLength(1);
  });

  it('My lists: opens with the pencil and duplicates with the copy icon', async () => {
    const onOpen = vi.fn();
    render(<ListsView onOpen={onOpen} />);
    await screen.findByText('Alps');
    const row = screen.getByText('Alps').closest('tr')!;
    fireEvent.click(within(row).getByRole('button', { name: 'Open' }));
    expect(onOpen).toHaveBeenCalledWith('l1');
    fireEvent.click(within(row).getByRole('button', { name: 'Duplicate' }));
    const invoke = (globalThis as unknown as { trek: { invoke: ReturnType<typeof vi.fn> } }).trek.invoke;
    await waitFor(() => expect(invoke).toHaveBeenCalledWith('/duplicateList', { method: 'POST', body: { input: { id: 'l1' } } }));
    expect(row.querySelectorAll('svg')).toHaveLength(2);
  });

  it('Shares: redeeming and the closets shared with me each in a card, creating a code in the header', async () => {
    render(<SharesView ctx={ctx} go={() => {}} />);
    await screen.findByText('Closet of Zed');
    expect(screen.getByRole('button', { name: '+ code' }).closest('.gc-view-head')).toBeTruthy();
    expect(within(card('Redeem code')).getByRole('heading', { level: 3 }).textContent).toBe('Redeem code');
    expect(within(card('Closets shared with me')).getByText('Closet of Zed')).toBeTruthy();
    expect(within(card('Lists shared with me')).getByText('Foreign')).toBeTruthy();
  });

  it('Redeem code: the form in a card', () => {
    render(<RedeemCard go={() => {}} />);
    expect(within(card('Redeem code')).getByRole('button', { name: /redeem/i })).toBeTruthy();
  });
});
