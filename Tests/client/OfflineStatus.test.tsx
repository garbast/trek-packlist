// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setLanguage } from '../../src/client/i18n';
import { offline } from '../../src/client/offline';
import { OfflineStatus, RejectedModal, useOnlineOnly } from '../../src/client/views/OfflineStatus';

let invoke: ReturnType<typeof vi.fn>;
const session = { get: vi.fn(async () => undefined), set: vi.fn(async () => undefined), remove: vi.fn(async () => undefined) };
const networkError = () => Promise.reject(Object.assign(new Error('Network Error'), { code: 'error' }));
const flushPromises = () => act(() => new Promise((resolve) => setTimeout(resolve, 0)));

beforeEach(() => {
  setLanguage('en');
  invoke = vi.fn(networkError);
  (globalThis as { trek?: unknown }).trek = { invoke, session };
});

afterEach(async () => {
  vi.useRealTimers();
  cleanup();
  invoke.mockImplementation(async () => ({ data: null }));
  offline.reset();
});

const edit = (key: string, label = key) => ({ key, op: 'setArchived', input: { id: key, archived: true }, label });

describe('OfflineStatus', () => {
  it('renders nothing while online with nothing waiting', () => {
    const { container } = render(<OfflineStatus />);
    expect(container.textContent).toBe('');
  });

  it('says offline', () => {
    render(<OfflineStatus />);
    act(() => offline.markOffline());
    expect(screen.getByRole('status').textContent).toBe('Offline');
  });

  it('counts the waiting changes', () => {
    render(<OfflineStatus />);
    act(() => {
      offline.markOffline();
      offline.enqueue(edit('a'));
      offline.enqueue(edit('b'));
      offline.enqueue(edit('c'));
    });
    expect(screen.getByRole('status').textContent).toBe('Offline – 3 changes waiting');
  });

  it('warns when the queue is not kept in the session', () => {
    render(<OfflineStatus />);
    act(() => {
      offline.markOffline();
      offline.enqueue(edit('a', 'x'.repeat(1100)));
    });
    expect(screen.getByRole('status').textContent).toContain('not kept if TREK is closed');
  });

  it('says saving while the queue is sent', async () => {
    let release: (v: unknown) => void = () => {};
    invoke.mockImplementation(() => new Promise((resolve) => (release = resolve)));
    render(<OfflineStatus />);
    act(() => {
      offline.markOffline();
      offline.enqueue(edit('a'));
      offline.markOnline();
    });
    await flushPromises();
    expect(screen.getByRole('status').textContent).toBe('Saving…');
    release({ data: null });
    await flushPromises();
    expect(screen.queryByRole('status')?.textContent ?? '').toBe('');
  });

  it('shows a hint for 3 s', async () => {
    vi.useFakeTimers();
    render(<OfflineStatus />);
    act(() => offline.showHint('Needs a connection'));
    expect(screen.getByRole('status').textContent).toBe('Needs a connection');
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3000);
    });
    expect(screen.queryByRole('status')?.textContent ?? '').toBe('');
  });
});

describe('RejectedModal', () => {
  it('lists all rejected changes in one dialog and clears them with one button', async () => {
    invoke.mockImplementation(() => Promise.reject(Object.assign(new Error('x'), { code: 404 })));
    render(<RejectedModal />);
    expect(screen.queryByRole('dialog')).toBeNull();
    act(() => {
      offline.enqueue(edit('a', 'Longsleeve – Hut tour'));
      offline.enqueue(edit('b', 'Buff'));
    });
    await flushPromises();
    const dialog = screen.getByRole('dialog', { name: 'Some changes could not be saved' });
    expect(dialog.textContent).toContain('Longsleeve – Hut tour');
    expect(dialog.textContent).toContain('Buff');
    act(() => offline.enqueue(edit('c', 'Poncho')));
    await flushPromises();
    expect(screen.getAllByRole('dialog')).toHaveLength(1);
    expect(screen.getByRole('dialog').textContent).toContain('Poncho');
    fireEvent.click(screen.getByRole('button', { name: 'OK' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(offline.state().rejected).toEqual([]);
  });
});

function Guarded({ action }: { action(): void }) {
  const onlineOnly = useOnlineOnly();
  return (
    <button type="button" {...onlineOnly(action)}>
      Add
    </button>
  );
}

describe('useOnlineOnly', () => {
  it('runs the action while online', () => {
    const action = vi.fn();
    render(<Guarded action={action} />);
    const button = screen.getByRole('button', { name: 'Add' });
    expect(button.getAttribute('aria-disabled')).toBeNull();
    fireEvent.click(button);
    expect(action).toHaveBeenCalled();
  });

  it('blocks the action offline and shows the hint', () => {
    const action = vi.fn();
    render(<Guarded action={action} />);
    act(() => offline.markOffline());
    const button = screen.getByRole('button', { name: 'Add' });
    expect(button.getAttribute('aria-disabled')).toBe('true');
    expect(button.getAttribute('title')).toBe('Needs a connection');
    expect(button.classList.contains('gc-offline-disabled')).toBe(true);
    fireEvent.click(button);
    expect(action).not.toHaveBeenCalled();
    expect(offline.state().hint).toBe('Needs a connection');
  });
});
