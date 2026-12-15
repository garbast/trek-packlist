// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App, parseNav } from '../../src/client/app';
import { setLanguage } from '../../src/client/i18n';

let hostContext: Record<string, unknown>;
let invoke: ReturnType<typeof vi.fn>;

beforeEach(() => {
  hostContext = { userId: '1', user: { name: 'Me' }, locale: 'en-US' };
  invoke = vi.fn(async (sub: string) => (sub === '/myLists' ? { data: [] } : { data: null }));
  (globalThis as { trek?: unknown }).trek = {
    invoke,
    session: { get: async () => undefined, set: async () => undefined },
    onContext: (cb: (ctx: unknown) => void) => {
      cb(hostContext);
      return () => {};
    },
  };
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  setLanguage('en');
  delete (globalThis as { trek?: unknown }).trek;
});

/** Plays a frame of the given width: getBoundingClientRect plus a ResizeObserver that can be fired. */
function frameOf(width: number) {
  let frameWidth = width;
  const observers: Array<() => void> = [];
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(private readonly cb: () => void) {
        observers.push(() => this.cb());
      }
      observe() {}
      disconnect() {}
    },
  );
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(() => ({ width: frameWidth }) as DOMRect);
  return {
    resize(next: number) {
      frameWidth = next;
      act(() => observers.forEach((fire) => fire()));
    },
  };
}

const navigation = () => screen.getByRole('navigation', { name: 'Gear Closet' });

describe('App layout', () => {
  it('shows the side menu with My lists, My closet and Shares in a wide frame', async () => {
    frameOf(1200);
    const { container } = render(<App />);
    await waitFor(() => expect(invoke).toHaveBeenCalled());
    expect(container.querySelector('.gc-shell--compact')).toBeNull();
    expect(navigation().classList.contains('gc-nav-chips')).toBe(false);
    expect(Array.from(navigation().children).map((c) => c.textContent)).toEqual(['My lists', 'My closet', 'Shares']);
  });

  it('goes compact with a row of chips in a narrow frame and back when it widens', async () => {
    const frame = frameOf(800);
    const { container } = render(<App />);
    await waitFor(() => expect(invoke).toHaveBeenCalled());
    expect(container.querySelector('.gc-shell--compact')).toBeTruthy();
    expect(navigation().classList.contains('gc-nav-chips')).toBe(true);
    expect(Array.from(navigation().children).map((c) => c.textContent)).toEqual(['My lists', 'My closet', 'Shares']);
    expect(screen.getByRole('button', { name: 'My lists' }).getAttribute('aria-current')).toBe('page');

    frame.resize(1200);
    expect(container.querySelector('.gc-shell--compact')).toBeNull();
    expect(navigation().classList.contains('gc-nav-chips')).toBe(false);
  });

  it('goes compact when the host reports a phone, whatever the width', async () => {
    frameOf(1200);
    hostContext.viewport = { formFactor: 'phone' };
    const { container } = render(<App />);
    await waitFor(() => expect(invoke).toHaveBeenCalled());
    expect(container.querySelector('.gc-shell--compact')).toBeTruthy();
  });

  it('navigates from a chip', async () => {
    frameOf(600);
    render(<App />);
    await waitFor(() => expect(invoke).toHaveBeenCalled());
    fireEvent.click(screen.getByRole('button', { name: 'Shares' }));
    expect(screen.getByRole('button', { name: 'Shares' }).getAttribute('aria-current')).toBe('page');
  });
});

describe('parseNav', () => {
  it('sends a stored nav to Redeem code or Shared closets to Shares', () => {
    expect(parseNav({ view: 'redeem' })).toEqual({ view: 'shares' });
    expect(parseNav({ view: 'closet', id: 'shared' })).toEqual({ view: 'shares' });
    expect(parseNav({ view: 'closet', id: 'c1' })).toEqual({ view: 'closet', id: 'c1' });
  });
});

describe('App offline queue', () => {
  it('restores the queued edits from the session on mount', async () => {
    frameOf(1200);
    const get = vi.fn(async () => undefined);
    (globalThis as { trek: { session: { get: unknown } } }).trek.session.get = get;
    render(<App />);
    await waitFor(() => expect(get).toHaveBeenCalledWith('pending'));
  });
});
