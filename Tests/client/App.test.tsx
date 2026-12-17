// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App, backOf, parseNav, sectionOf } from '../../src/client/app';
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
const label = (el: Element) => el.textContent;

describe('App layout', () => {
  it('shows the sections as a tab bar in a wide frame', async () => {
    frameOf(1200);
    const { container } = render(<App />);
    await waitFor(() => expect(invoke).toHaveBeenCalled());
    expect(container.querySelector('.gc-app--compact')).toBeNull();
    expect(navigation().classList.contains('gc-tabbar')).toBe(true);
    expect(Array.from(navigation().querySelectorAll('button')).map(label)).toEqual(['My lists', 'My closet', 'Shares']);
    expect(screen.getByRole('button', { name: 'My lists' }).getAttribute('aria-current')).toBe('page');
    expect(screen.queryByRole('button', { name: 'Back' })).toBeNull();
  });

  it('goes compact with back, title and the sections menu in a narrow frame and back when it widens', async () => {
    const frame = frameOf(800);
    const { container } = render(<App />);
    await waitFor(() => expect(invoke).toHaveBeenCalled());
    expect(container.querySelector('.gc-app--compact')).toBeTruthy();
    expect(screen.queryByRole('navigation', { name: 'Gear Closet' })).toBeNull();
    expect(container.querySelector('.gc-phone-title')?.textContent).toBe('My lists');
    expect(screen.getByRole('button', { name: 'Back' })).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
    const menu = screen.getByRole('menu', { name: 'Menu' });
    expect(Array.from(menu.querySelectorAll('[role="menuitem"]')).map(label)).toEqual(['My lists', 'My closet', 'Shares']);
    expect(menu.querySelector('[aria-current="page"]')?.textContent).toBe('My lists');

    frame.resize(1200);
    expect(container.querySelector('.gc-app--compact')).toBeNull();
    expect(navigation().classList.contains('gc-tabbar')).toBe(true);
  });

  it('goes compact when the host reports a phone, whatever the width', async () => {
    frameOf(1200);
    hostContext.viewport = { formFactor: 'phone' };
    const { container } = render(<App />);
    await waitFor(() => expect(invoke).toHaveBeenCalled());
    expect(container.querySelector('.gc-app--compact')).toBeTruthy();
  });

  it('navigates from the sections menu and closes it', async () => {
    frameOf(600);
    const { container } = render(<App />);
    await waitFor(() => expect(invoke).toHaveBeenCalled());
    fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Shares' }));
    expect(screen.queryByRole('menu')).toBeNull();
    expect(container.querySelector('.gc-phone-title')?.textContent).toBe('Shares');
  });

  it('puts the view\'s actions above the sections in the phone menu', async () => {
    frameOf(600);
    render(<App />);
    await waitFor(() => expect(invoke).toHaveBeenCalled());
    fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Shares' }));
    await waitFor(() => expect(document.querySelector('.gc-phone-slot .gc-phone-title')?.textContent).toBe('Shares'));
    fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
    const items = Array.from(screen.getByRole('menu').querySelectorAll('[role="menuitem"]')).map((b) => b.textContent);
    expect(items).toEqual(['Redeem code', 'My lists', 'My closet', 'Shares']);
    // The header row keeps one round action: the "+".
    expect(document.querySelectorAll('.gc-phone-slot button')).toHaveLength(1);
  });

  it('navigates from a tab', async () => {
    frameOf(1200);
    render(<App />);
    await waitFor(() => expect(invoke).toHaveBeenCalled());
    fireEvent.click(screen.getByRole('button', { name: 'Shares' }));
    expect(screen.getByRole('button', { name: 'Shares' }).getAttribute('aria-current')).toBe('page');
  });

  it('leaves for the TREK dashboard from a top-level view', async () => {
    frameOf(600);
    const navigate = vi.fn();
    (globalThis as { trek: { navigate?: unknown } }).trek.navigate = navigate;
    render(<App />);
    await waitFor(() => expect(invoke).toHaveBeenCalled());
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(navigate).toHaveBeenCalledWith('/dashboard');
  });
});

describe('parseNav', () => {
  it('sends a stored nav to Redeem code or Shared closets to Shares', () => {
    expect(parseNav({ view: 'redeem' })).toEqual({ view: 'shares' });
    expect(parseNav({ view: 'closet', id: 'shared' })).toEqual({ view: 'shares' });
    expect(parseNav({ view: 'closet', id: 'c1' })).toEqual({ view: 'closet', id: 'c1' });
  });

  it('keeps where a view was opened from', () => {
    expect(parseNav({ view: 'list', id: 'l1', from: 'shares' })).toEqual({ view: 'list', id: 'l1', from: 'shares' });
    expect(parseNav({ view: 'list', id: 'l1', from: 'elsewhere' })).toEqual({ view: 'list', id: 'l1' });
  });
});

describe('sectionOf', () => {
  it('marks the section a view belongs to', () => {
    expect(sectionOf({ view: 'lists' })).toBe('lists');
    expect(sectionOf({ view: 'list', id: 'l1' })).toBe('lists');
    expect(sectionOf({ view: 'closet' })).toBe('closet');
    expect(sectionOf({ view: 'closet', target: 'l1' })).toBe('closet');
    expect(sectionOf({ view: 'closet', id: 'c1' })).toBe('shares');
    expect(sectionOf({ view: 'list', id: 'l1', from: 'shares' })).toBe('shares');
    expect(sectionOf({ view: 'closet', id: 'c1', target: 'l1', from: 'shares' })).toBe('shares');
  });
});

describe('backOf', () => {
  it('leads one level up, and out of the page from the top', () => {
    expect(backOf({ view: 'lists' })).toBeNull();
    expect(backOf({ view: 'closet' })).toBeNull();
    expect(backOf({ view: 'shares' })).toBeNull();
    expect(backOf({ view: 'list', id: 'l1' })).toEqual({ view: 'lists' });
    expect(backOf({ view: 'list', id: 'l1', from: 'shares' })).toEqual({ view: 'shares' });
    expect(backOf({ view: 'closet', id: 'c1' })).toEqual({ view: 'shares' });
    expect(backOf({ view: 'closet', target: 'l1' })).toEqual({ view: 'list', id: 'l1' });
    expect(backOf({ view: 'closet', id: 'c1', target: 'l1', from: 'shares' })).toEqual({ view: 'list', id: 'l1', from: 'shares' });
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
