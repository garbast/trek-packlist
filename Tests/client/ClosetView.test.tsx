// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { normalizeContext } from '../../src/client/context';
import { setLanguage } from '../../src/client/i18n';
import { ClosetView } from '../../src/client/views/ClosetView';

const item = (id: string, name: string, inLists: Array<{ id: string; name: string }> = []) => ({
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

const ctx = normalizeContext({ userId: '1', user: { name: 'Me' }, locale: 'en-US', formats: { currency: 'EUR' } });
let invoke: ReturnType<typeof vi.fn>;

beforeEach(() => {
  invoke = vi.fn(async (sub: string) => {
    const data: Record<string, unknown> = {
      '/listClosets': [{ id: 'c1', ownerId: 1, ownerName: 'Me', isOwn: true, canEdit: true }],
      '/myLists': [{ id: 'l1', name: 'Trip', ownerId: 1, ownerName: 'Me', isOwn: true, entryCount: 1 }],
      '/getCloset': {
        categories: [],
        items: [item('a', 'Alpha', [{ id: 'l1', name: 'Trip' }]), item('b', 'Beta')],
        total: 2,
      },
    };
    return { data: data[sub] ?? null };
  });
  (globalThis as { trek?: unknown }).trek = { invoke };
});

afterEach(() => {
  cleanup();
  setLanguage('en');
  delete (globalThis as { trek?: unknown }).trek;
});

describe('ClosetView', () => {
  it('shows original-currency prices', async () => {
    render(<ClosetView ctx={ctx} onOpen={() => {}} />);
    expect(await screen.findAllByText(/CHF/)).toHaveLength(2);
  });

  it('ticks and unticks items against the target list', async () => {
    render(<ClosetView ctx={ctx} onOpen={() => {}} />);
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

  it('remounts the form when switching to another item', async () => {
    render(<ClosetView ctx={ctx} onOpen={() => {}} />);
    await screen.findByText('Alpha');
    const edits = screen.getAllByRole('button', { name: 'Edit' });
    fireEvent.click(edits[0]!);
    expect((screen.getByLabelText('Name') as HTMLInputElement).value).toBe('Alpha');
    fireEvent.click(edits[1]!);
    expect((screen.getByLabelText('Name') as HTMLInputElement).value).toBe('Beta');
    expect((screen.getByLabelText('Description') as HTMLTextAreaElement).value).toBe('desc Beta');
  });
});
