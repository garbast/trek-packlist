// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearReadCache } from '../../src/client/api';
import { setLanguage } from '../../src/client/i18n';
import { ListsView } from '../../src/client/views/ListsView';
import { Shell } from '../../src/client/views/Navigation';

let invoke: ReturnType<typeof vi.fn>;

beforeEach(() => {
  invoke = vi.fn(async (sub: string) => {
    if (sub === '/myLists') return { data: [{ id: 'l1', name: 'Alps', ownerId: 1, ownerName: 'Me', isOwn: true, entryCount: 3 }] };
    if (sub === '/createList') return { data: { id: 'l9' } };
    return { data: null };
  });
  (globalThis as { trek?: unknown }).trek = { invoke };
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

describe('ListsView', () => {
  it('has no inline form; the header action opens a modal that creates and opens the list', async () => {
    const onOpen = vi.fn();
    render(<ListsView onOpen={onOpen} />);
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
    render(<ListsView onOpen={onOpen} />);
    fireEvent.click(screen.getByRole('button', { name: '+ list' }));
    const dialog = screen.getByRole('dialog', { name: 'New list' });
    fireEvent.input(within(dialog).getByLabelText('New list name'), { target: { value: 'Coast' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Create list' }));
    expect(await within(dialog).findByRole('alert')).toBeTruthy();
    expect(onOpen).not.toHaveBeenCalled();
  });

  it('puts the title and a round "+" into the phone header slot', async () => {
    const slot = document.createElement('div');
    document.body.append(slot);
    const { container } = render(
      <Shell.Provider value={{ compact: true, slot }}>
        <ListsView onOpen={() => {}} />
      </Shell.Provider>,
    );
    await screen.findByText('Alps');
    expect(within(slot).getByRole('heading', { level: 1 }).textContent).toBe('My lists');
    expect(container.querySelector('.gc-view-head')).toBeNull();
    fireEvent.click(within(slot).getByRole('button', { name: '+ list' }));
    expect(screen.getByRole('dialog', { name: 'New list' })).toBeTruthy();
    slot.remove();
  });
});
