// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { normalizeContext } from '../../src/client/context';
import { setLanguage } from '../../src/client/i18n';
import { RedeemDialog } from '../../src/client/views/RedeemDialog';
import { SharesView } from '../../src/client/views/SharesView';
import type { Nav } from '../../src/client/app';

const ctx = normalizeContext({ userId: '1', user: { name: 'Me' }, locale: 'en-US' });
const EXPIRES = Date.UTC(2026, 11, 19, 12, 0, 0);

let invoke: ReturnType<typeof vi.fn>;
let confirm: ReturnType<typeof vi.fn>;
let notify: ReturnType<typeof vi.fn>;
let shares: unknown;
let go: ReturnType<typeof vi.fn<(next: Nav) => void>>;
let onClose: ReturnType<typeof vi.fn<() => void>>;

beforeEach(() => {
  shares = {
    outgoing: [
      { grantId: 'g1', resourceType: 'list', resourceId: 'l1', resourceName: 'Alps', granteeName: 'Anna' },
      { grantId: 'g2', resourceType: 'closet', resourceId: 'c1', resourceName: 'closet', granteeName: 'Ben' },
    ],
    incoming: [{ resourceType: 'closet', resourceId: 'c9', resourceName: 'closet', ownerName: 'Cleo' }],
  };
  invoke = vi.fn(async (sub: string) => {
    if (sub === '/myLists') {
      return {
        data: [
          { id: 'l1', name: 'Alps', ownerId: 1, ownerName: 'Me', isOwn: true, entryCount: 3 },
          { id: 'l2', name: 'Coast', ownerId: 1, ownerName: 'Me', isOwn: true, entryCount: 1 },
          { id: 'l3', name: 'Foreign', ownerId: 2, ownerName: 'Zed', isOwn: false, entryCount: 1 },
        ],
      };
    }
    if (sub === '/listClosets') {
      return {
        data: [
          { id: 'c1', ownerId: 1, ownerName: 'Me', isOwn: true, canEdit: true },
          {
            id: 'c9',
            ownerId: 3,
            ownerName: 'Cleo',
            isOwn: false,
            canEdit: true,
            totals: { itemCount: 12, weightCg: 450000, price: { converted: { cents: 89900, currency: 'EUR' }, perCurrency: [{ cents: 89900, currency: 'EUR' }] } },
          },
        ],
      };
    }
    if (sub === '/listShares') return { data: shares };
    if (sub === '/createShareCode') return { data: { code: 'ABCDE-FGHJK-MNPQR-STVWX', expiresAt: EXPIRES } };
    return { data: null };
  });
  confirm = vi.fn(async () => true);
  notify = vi.fn();
  go = vi.fn<(next: Nav) => void>();
  onClose = vi.fn<() => void>();
  (globalThis as { trek?: unknown }).trek = { invoke, confirm, notify };
});

afterEach(() => {
  cleanup();
  setLanguage('en');
  delete (globalThis as { trek?: unknown }).trek;
});

const input = (op: string) => {
  const c = invoke.mock.calls.find((x) => x[0] === `/${op}`);
  return (c?.[1] as { body: { input: unknown } } | undefined)?.body.input;
};

describe('SharesView', () => {
  it('shows the code grouped and the expiry date', async () => {
    render(<SharesView ctx={ctx} initialId="l1" go={go} />);
    await screen.findByText('to Anna');
    expect((screen.getByLabelText('Resource to share') as HTMLSelectElement).value).toBe('list:l1');
    fireEvent.click(screen.getByRole('button', { name: 'Create code' }));
    const code = (await screen.findByLabelText('Share code')) as HTMLInputElement;
    expect(code.value).toBe('ABCDE-FGHJK-MNPQR-STVWX');
    expect(input('createShareCode')).toEqual({ resourceType: 'list', resourceId: 'l1' });
    const expected = new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeStyle: 'short' }).format(EXPIRES);
    expect(screen.getByText((text) => text.includes(expected))).toBeTruthy();
  });

  it('offers the own closet and the own lists under group headings, the closet first', async () => {
    render(<SharesView ctx={ctx} go={go} />);
    await screen.findByText('to Anna');
    fireEvent.click(screen.getByRole('button', { name: '+ code' }));
    const select = screen.getByLabelText('Resource to share') as HTMLSelectElement;
    const options = Array.from(select.querySelectorAll('option')).map((o) => [o.value, o.textContent, o.disabled]);
    expect(options).toEqual([
      ['group:closet', 'Closet', true],
      ['closet:c1', 'My closet', false],
      ['group:lists', 'Lists', true],
      ['list:l1', 'Alps', false],
      ['list:l2', 'Coast', false],
    ]);
    expect(select.value).toBe('closet:c1');
  });

  it('keeps the closet selectable when no list exists', async () => {
    const base = invoke.getMockImplementation() as (sub: string) => Promise<unknown>;
    invoke.mockImplementation((sub: string) => (sub === '/myLists' ? Promise.resolve({ data: [] }) : base(sub)));
    render(<SharesView ctx={ctx} go={go} />);
    await screen.findByText('to Anna');
    fireEvent.click(screen.getByRole('button', { name: '+ code' }));
    const select = screen.getByLabelText('Resource to share') as HTMLSelectElement;
    expect(Array.from(select.querySelectorAll('option')).map((o) => o.value)).toEqual(['group:closet', 'closet:c1']);
    expect(select.value).toBe('closet:c1');
  });

  it('creates a code in a modal opened by the header action, and starts afresh when reopened', async () => {
    render(<SharesView ctx={ctx} go={go} />);
    await screen.findByText('to Anna');
    expect(screen.queryByLabelText('Resource to share')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '+ code' }));
    const dialog = screen.getByRole('dialog', { name: 'New share code' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Create code' }));
    // The code shows in the still open modal.
    expect(((await within(dialog).findByLabelText('Share code')) as HTMLInputElement).value).toBe('ABCDE-FGHJK-MNPQR-STVWX');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '+ code' }));
    expect(screen.queryByLabelText('Share code')).toBeNull();
  });

  it('lists the sections in the order closet by me, closets with me, lists by me, lists with me', async () => {
    render(<SharesView ctx={ctx} go={go} />);
    await screen.findByText('to Anna');
    expect(screen.getAllByRole('region').map((r) => r.getAttribute('aria-label'))).toEqual([
      'Closet shared by me',
      'Closets shared with me',
      'Lists shared by me',
      'Lists shared with me',
    ]);
    expect(within(screen.getByRole('region', { name: 'Closet shared by me' })).getByText('to Ben')).toBeTruthy();
    expect(within(screen.getByRole('region', { name: 'Closets shared with me' })).getByText('Closet of Cleo')).toBeTruthy();
    const listsByMe = within(screen.getByRole('region', { name: 'Lists shared by me' }));
    expect(listsByMe.getByText('Alps')).toBeTruthy();
    expect(listsByMe.getByText('to Anna')).toBeTruthy();
    expect(within(screen.getByRole('region', { name: 'Lists shared with me' })).getByText('Foreign')).toBeTruthy();
  });

  it('leaves out the cards with nothing to show', async () => {
    shares = { outgoing: [], incoming: [] };
    const base = invoke.getMockImplementation() as (sub: string) => Promise<unknown>;
    invoke.mockImplementation((sub: string) => {
      if (sub === '/myLists') return Promise.resolve({ data: [{ id: 'l1', name: 'Alps', ownerId: 1, ownerName: 'Me', isOwn: true, entryCount: 3 }] });
      if (sub === '/listClosets') return Promise.resolve({ data: [{ id: 'c1', ownerId: 1, ownerName: 'Me', isOwn: true, canEdit: true }] });
      return base(sub);
    });
    render(<SharesView ctx={ctx} go={go} />);
    // Once the resources are in the modal, everything has loaded.
    fireEvent.click(screen.getByRole('button', { name: '+ code' }));
    await screen.findByLabelText('Resource to share');
    expect(screen.queryAllByRole('region')).toHaveLength(0);
  });

  it('shows each share of a list as a card with Revoke as its only action', async () => {
    render(<SharesView ctx={ctx} go={go} />);
    const section = await screen.findByRole('region', { name: 'Lists shared by me' });
    expect(section.classList.contains('trek-glass')).toBe(false);
    const card = within(section).getByRole('article', { name: 'Alps' });
    expect(card.classList.contains('gc-list-card--own')).toBe(true);
    expect(within(card).getByText('to Anna')).toBeTruthy();
    // The title (named with the grantee) and Revoke; no Edit, Duplicate or Delete.
    expect(within(card).getAllByRole('button').map((b) => b.getAttribute('aria-label') ?? b.textContent)).toEqual(['Alps to Anna', 'Revoke: Anna']);
    fireEvent.click(within(card).getByRole('button', { name: /^Alps/ }));
    expect(go).toHaveBeenCalledWith({ view: 'list', id: 'l1' });
    fireEvent.click(within(card).getByRole('button', { name: 'Revoke: Anna' }));
    await waitFor(() => expect(confirm).toHaveBeenCalled());
    expect(go).toHaveBeenCalledTimes(1);
  });

  it('shows each share of the own closet as a card with Revoke in the head band', async () => {
    render(<SharesView ctx={ctx} go={go} />);
    const section = await screen.findByRole('region', { name: 'Closet shared by me' });
    const card = within(section).getByRole('article', { name: 'My closet' });
    expect(within(card).getByText('to Ben')).toBeTruthy();
    fireEvent.click(within(card).getByRole('button', { name: 'Revoke: Ben' }));
    await waitFor(() => expect(confirm).toHaveBeenCalled());
    expect(go).not.toHaveBeenCalled();
    fireEvent.click(within(card).getByRole('button', { name: /^My closet/ }));
    expect(go).toHaveBeenCalledWith({ view: 'closet' });
  });

  it('removes a closet shared with me after asking, and loads the closets again', async () => {
    render(<SharesView ctx={ctx} go={go} />);
    const section = await screen.findByRole('region', { name: 'Closets shared with me' });
    const card = within(section).getByRole('article', { name: 'Closet of Cleo' });
    fireEvent.click(within(card).getByRole('button', { name: 'Remove' }));
    await waitFor(() => expect(input('leaveShare')).toEqual({ resourceType: 'closet', resourceId: 'c9' }));
    expect(confirm).toHaveBeenCalledWith(expect.objectContaining({ message: expect.stringContaining('closet of Cleo'), danger: true }));
    await waitFor(() => expect(invoke.mock.calls.filter((c) => c[0] === '/listClosets')).toHaveLength(2));
    expect(go).not.toHaveBeenCalled();
  });

  it('removes a list shared with me, and keeps it when the question is declined', async () => {
    confirm.mockResolvedValueOnce(false);
    render(<SharesView ctx={ctx} go={go} />);
    const section = await screen.findByRole('region', { name: 'Lists shared with me' });
    const card = within(section).getByRole('article', { name: 'Foreign' });
    fireEvent.click(within(card).getByRole('button', { name: 'Remove' }));
    await waitFor(() => expect(confirm).toHaveBeenCalledTimes(1));
    expect(invoke.mock.calls.some((c) => c[0] === '/leaveShare')).toBe(false);
    fireEvent.click(within(card).getByRole('button', { name: 'Remove' }));
    await waitFor(() => expect(input('leaveShare')).toEqual({ resourceType: 'list', resourceId: 'l3' }));
    expect(confirm.mock.calls[1]![0].message).toContain('"Foreign" by Zed');
  });

  it('shows a closet shared with me as an indigo card that opens it', async () => {
    render(<SharesView ctx={ctx} go={go} />);
    const section = await screen.findByRole('region', { name: 'Closets shared with me' });
    const card = within(section).getByRole('article', { name: 'Closet of Cleo' });
    expect(card.classList.contains('gc-list-card--shared')).toBe(true);
    // Weight, item count and value; no access field (a closet share always lets the grantee edit).
    expect(input('listClosets')).toEqual({ totals: true });
    const field = (label: string) => within(card).getByText(label).nextElementSibling!.textContent;
    expect(field('Total')).toBe('4.50 kg');
    expect(field('Items')).toBe('12');
    expect(within(card).getByTitle('Value').textContent).toBe('€899.00');
    expect(within(card).queryByText(/access/i)).toBeNull();
    fireEvent.click(within(card).getByRole('button', { name: 'Edit' }));
    expect(go).toHaveBeenCalledWith({ view: 'closet', id: 'c9' });
  });

  it('opens and duplicates a list shared with me', async () => {
    render(<SharesView ctx={ctx} go={go} />);
    const section = await screen.findByRole('region', { name: 'Lists shared with me' });
    const card = within(section).getByRole('article', { name: 'Foreign' });
    expect(card.classList.contains('gc-list-card--shared')).toBe(true);
    expect(within(card).getByText('by Zed')).toBeTruthy();
    expect(within(card).queryByRole('button', { name: 'Delete' })).toBeNull();
    expect(input('myLists')).toEqual({ totals: true });
    fireEvent.click(within(card).getByRole('button', { name: 'Edit' }));
    expect(go).toHaveBeenCalledWith({ view: 'list', id: 'l3' });
    fireEvent.click(within(card).getByRole('button', { name: 'Duplicate' }));
    await waitFor(() => expect(input('duplicateList')).toEqual({ id: 'l3' }));
    await waitFor(() => expect(notify).toHaveBeenCalledWith('success', 'Copied to My lists.'));
    expect(invoke.mock.calls.filter((c) => c[0] === '/myLists')).toHaveLength(2);
  });

  it('copies the code by copying the selected field', async () => {
    const execCommand = vi.fn(() => true);
    Object.defineProperty(document, 'execCommand', { configurable: true, value: execCommand });
    render(<SharesView ctx={ctx} initialId="l1" go={go} />);
    await screen.findByText('to Anna');
    fireEvent.click(screen.getByRole('button', { name: 'Create code' }));
    const code = (await screen.findByLabelText('Share code')) as HTMLInputElement;
    fireEvent.click(screen.getByRole('button', { name: 'Copy' }));
    await screen.findByText('Copied.');
    expect(execCommand).toHaveBeenCalledWith('copy');
    expect(document.activeElement).toBe(code);
    delete (document as { execCommand?: unknown }).execCommand;
  });

  it('copies through the Clipboard API when copying the field fails', async () => {
    Object.defineProperty(document, 'execCommand', { configurable: true, value: vi.fn(() => false) });
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    render(<SharesView ctx={ctx} initialId="l1" go={go} />);
    await screen.findByText('to Anna');
    fireEvent.click(screen.getByRole('button', { name: 'Create code' }));
    await screen.findByLabelText('Share code');
    fireEvent.click(screen.getByRole('button', { name: 'Copy' }));
    await screen.findByText('Copied.');
    expect(writeText).toHaveBeenCalledWith('ABCDE-FGHJK-MNPQR-STVWX');
    delete (document as { execCommand?: unknown }).execCommand;
  });

  it('falls back to selecting the code when the clipboard is unavailable', async () => {
    Object.defineProperty(document, 'execCommand', { configurable: true, value: vi.fn(() => false) });
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: vi.fn().mockRejectedValue(new Error('blocked')) },
    });
    render(<SharesView ctx={ctx} initialId="l1" go={go} />);
    await screen.findByText('to Anna');
    fireEvent.click(screen.getByRole('button', { name: 'Create code' }));
    await screen.findByLabelText('Share code');
    fireEvent.click(screen.getByRole('button', { name: 'Copy' }));
    await screen.findByText(/Ctrl\+C/);
    delete (document as { execCommand?: unknown }).execCommand;
  });

  it('revoke asks for confirmation first', async () => {
    render(<SharesView ctx={ctx} go={go} />);
    await screen.findByText('to Anna');
    confirm.mockResolvedValueOnce(false);
    fireEvent.click(screen.getByRole('button', { name: /Revoke.*Anna/ }));
    await waitFor(() => expect(confirm).toHaveBeenCalledTimes(1));
    expect(input('revokeGrant')).toBeUndefined();

    fireEvent.click(screen.getByRole('button', { name: /Revoke.*Anna/ }));
    await waitFor(() => expect(input('revokeGrant')).toEqual({ grantId: 'g1' }));
    expect(confirm.mock.invocationCallOrder[1]).toBeLessThan(
      invoke.mock.invocationCallOrder[invoke.mock.calls.findIndex((c) => c[0] === '/revokeGrant')]!,
    );
    await waitFor(() => expect(invoke.mock.calls.filter((c) => c[0] === '/listShares').length).toBe(2));
  });

  it('does not show a late code for a different selection', async () => {
    let resolve!: (v: unknown) => void;
    const base = invoke.getMockImplementation() as (sub: string) => Promise<unknown>;
    invoke.mockImplementation((sub: string) =>
      sub === '/createShareCode' ? new Promise((r) => (resolve = r)) : base(sub),
    );
    render(<SharesView ctx={ctx} initialId="l1" go={go} />);
    await screen.findByText('to Anna');
    fireEvent.click(screen.getByRole('button', { name: 'Create code' }));
    await waitFor(() => expect(invoke.mock.calls.some((c) => c[0] === '/createShareCode')).toBe(true));
    expect((screen.getByLabelText('Resource to share') as HTMLSelectElement).disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('Resource to share'), { target: { value: 'list:l2' } });
    resolve({ data: { code: 'ABCDE-FGHJK-MNPQR-STVWX', expiresAt: EXPIRES } });
    await waitFor(() => expect((screen.getByRole('button', { name: 'Create code' }) as HTMLButtonElement).disabled).toBe(false));
    expect(screen.queryByLabelText('Share code')).toBeNull();
  });

  it('a double click on create sends one request', async () => {
    render(<SharesView ctx={ctx} initialId="l1" go={go} />);
    await screen.findByText('to Anna');
    const button = screen.getByRole('button', { name: 'Create code' });
    fireEvent.click(button);
    fireEvent.click(button);
    await screen.findByLabelText('Share code');
    expect(invoke.mock.calls.filter((c) => c[0] === '/createShareCode')).toHaveLength(1);
  });

  it('a double click on revoke asks once and revokes once', async () => {
    render(<SharesView ctx={ctx} go={go} />);
    await screen.findByText('to Anna');
    const button = screen.getByRole('button', { name: /Revoke.*Anna/ });
    fireEvent.click(button);
    fireEvent.click(button);
    await waitFor(() => expect(invoke.mock.calls.filter((c) => c[0] === '/listShares').length).toBe(2));
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(invoke.mock.calls.filter((c) => c[0] === '/revokeGrant')).toHaveLength(1);
  });
});

describe('RedeemDialog', () => {
  it('opens from the header of the Shares page instead of a card', async () => {
    render(<SharesView ctx={ctx} go={go} />);
    await screen.findByText('to Anna');
    expect(screen.queryByRole('region', { name: 'Redeem code' })).toBeNull();
    const button = screen.getByRole('button', { name: 'Redeem code' });
    expect(button.closest('.gc-view-head')).toBeTruthy();
    fireEvent.click(button);
    const dialog = screen.getByRole('dialog', { name: 'Redeem code' });
    expect(within(dialog).getByLabelText('Code to redeem')).toBeTruthy();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('redeem shows the translated invalid message', async () => {
    invoke.mockImplementation(async (sub: string) => {
      if (sub === '/redeemCode') throw { code: 400 };
      return { data: null };
    });
    render(<RedeemDialog go={go} onClose={onClose} />);
    fireEvent.input(screen.getByLabelText('Code to redeem'), { target: { value: 'abc' } });
    fireEvent.click(screen.getByRole('button', { name: 'Redeem' }));
    await screen.findByText('This code is invalid or has expired.');
    expect(go).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('closes and navigates to the shared resource on success', async () => {
    invoke.mockImplementation(async (sub: string) =>
      sub === '/redeemCode' ? { data: { resourceType: 'closet', resourceId: 'c9', name: 'closet' } } : { data: null },
    );
    render(<RedeemDialog go={go} onClose={onClose} />);
    fireEvent.input(screen.getByLabelText('Code to redeem'), { target: { value: ' abcde fghjk ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Redeem' }));
    await waitFor(() => expect(go).toHaveBeenCalledWith({ view: 'closet', id: 'c9' }));
    expect(onClose).toHaveBeenCalled();
    expect(input('redeemCode')).toEqual({ code: 'abcde fghjk' });
    expect(notify).toHaveBeenCalledWith('success', expect.any(String));
  });

  it('a double click on redeem sends one request', async () => {
    invoke.mockImplementation(async (sub: string) =>
      sub === '/redeemCode' ? { data: { resourceType: 'list', resourceId: 'l1', name: 'Alps' } } : { data: null },
    );
    render(<RedeemDialog go={go} onClose={onClose} />);
    fireEvent.input(screen.getByLabelText('Code to redeem'), { target: { value: 'abcde' } });
    const button = screen.getByRole('button', { name: 'Redeem' });
    fireEvent.click(button);
    fireEvent.click(button);
    await waitFor(() => expect(go).toHaveBeenCalledWith({ view: 'list', id: 'l1' }));
    expect(invoke.mock.calls.filter((c) => c[0] === '/redeemCode')).toHaveLength(1);
  });
});
