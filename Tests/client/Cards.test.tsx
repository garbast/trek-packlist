// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { normalizeContext } from '../../src/client/context';
import { ClosetView } from '../../src/client/views/ClosetView';
import { ListsView } from '../../src/client/views/ListsView';
import { RedeemView } from '../../src/client/views/RedeemView';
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
  it('My lists: own and shared lists each in a card', async () => {
    render(<ListsView onOpen={() => {}} />);
    await screen.findByText('Foreign', { exact: false });
    expect(within(card('My lists')).getByRole('heading', { level: 3 }).textContent).toBe('My lists');
    expect(within(card('Shared with me')).getByText('Foreign', { exact: false })).toBeTruthy();
  });

  it('Shared closets: the closets in a card', async () => {
    render(<ClosetView ctx={ctx} closetId="shared" onOpen={() => {}} />);
    await screen.findByText('Closet of Zed');
    expect(within(card('Shared closets')).getByText('Closet of Zed')).toBeTruthy();
  });

  it('Shares: creating a code, outgoing and incoming shares each in a card', async () => {
    render(<SharesView ctx={ctx} />);
    await screen.findByText('Shared by me');
    expect(within(card('Create code')).getByRole('button', { name: 'Create code' })).toBeTruthy();
    card('Shared by me');
    card('Shared with me');
  });

  it('Redeem code: the form in a card', () => {
    render(<RedeemView go={() => {}} />);
    expect(within(card('Redeem a share code')).getByRole('button', { name: /redeem/i })).toBeTruthy();
  });
});
