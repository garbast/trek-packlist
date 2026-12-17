// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/preact';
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
  it('My lists: only the own lists, each a card of its own and no section card around them', async () => {
    render(<ListsView ctx={ctx} onOpen={() => {}} />);
    await screen.findByText('Alps');
    expect(screen.getByRole('article', { name: 'Alps' })).toBeTruthy();
    expect(screen.queryByText('Foreign', { exact: false })).toBeNull();
    expect(screen.queryAllByRole('region')).toHaveLength(0);
  });

  it('Shares: redeeming and the closets shared with me each in a card, creating a code in the header', async () => {
    render(<SharesView ctx={ctx} go={() => {}} />);
    await screen.findByText('Closet of Zed');
    expect(screen.getByRole('button', { name: '+ code' }).closest('.gc-view-head')).toBeTruthy();
    expect(within(card('Redeem code')).getByRole('heading', { level: 3 }).textContent).toBe('Redeem code');
    const closets = screen.getByRole('region', { name: 'Closets shared with me' });
    expect(closets.classList.contains('trek-glass')).toBe(false);
    expect(within(closets).getByRole('article', { name: 'Closet of Zed' })).toBeTruthy();
    // The shared lists are cards themselves, under a heading instead of inside a card.
    const shared = screen.getByRole('region', { name: 'Lists shared with me' });
    expect(shared.classList.contains('trek-glass')).toBe(false);
    expect(within(shared).getByRole('article', { name: 'Foreign' })).toBeTruthy();
  });

  it('Redeem code: the form in a card', () => {
    render(<RedeemCard go={() => {}} />);
    expect(within(card('Redeem code')).getByRole('button', { name: /redeem/i })).toBeTruthy();
  });
});
