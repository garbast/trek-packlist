// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { normalizeContext } from '../../src/client/context';
import { setLanguage } from '../../src/client/i18n';
import { RedeemView } from '../../src/client/views/RedeemView';
import { SharesView } from '../../src/client/views/SharesView';

const ctx = normalizeContext({ userId: '1', user: { name: 'Me' }, locale: 'en-US' });
const EXPIRES = Date.UTC(2026, 11, 19, 12, 0, 0);

let invoke: ReturnType<typeof vi.fn>;
let confirm: ReturnType<typeof vi.fn>;
let notify: ReturnType<typeof vi.fn>;
let shares: unknown;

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
    if (sub === '/listClosets') return { data: [{ id: 'c1', ownerId: 1, ownerName: 'Me', isOwn: true, canEdit: true }] };
    if (sub === '/listShares') return { data: shares };
    if (sub === '/createShareCode') return { data: { code: 'ABCDE-FGHJK-MNPQR-STVWX', expiresAt: EXPIRES } };
    return { data: null };
  });
  confirm = vi.fn(async () => true);
  notify = vi.fn();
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
    render(<SharesView ctx={ctx} initialId="l1" />);
    await screen.findByText('Anna');
    expect((screen.getByLabelText('Resource to share') as HTMLSelectElement).value).toBe('list:l1');
    fireEvent.click(screen.getByRole('button', { name: 'Create code' }));
    const code = (await screen.findByLabelText('Share code')) as HTMLInputElement;
    expect(code.value).toBe('ABCDE-FGHJK-MNPQR-STVWX');
    expect(input('createShareCode')).toEqual({ resourceType: 'list', resourceId: 'l1' });
    const expected = new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeStyle: 'short' }).format(EXPIRES);
    expect(screen.getByText((text) => text.includes(expected))).toBeTruthy();
  });

  it('offers only own lists and the own closet, and labels closets from the type', async () => {
    render(<SharesView ctx={ctx} />);
    await screen.findByText('Anna');
    const options = Array.from(screen.getByLabelText('Resource to share').querySelectorAll('option')).map((o) => o.value);
    expect(options).toEqual(['list:l1', 'list:l2', 'closet:c1']);
    expect(screen.getByText('Ben').closest('li')?.textContent).toContain('My closet');
    expect(screen.getByText('Closet of Cleo')).toBeTruthy();
    expect(screen.queryByText('closet')).toBeNull();
  });

  it('falls back to selecting the code when the clipboard is unavailable', async () => {
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: vi.fn().mockRejectedValue(new Error('blocked')) },
    });
    render(<SharesView ctx={ctx} initialId="l1" />);
    await screen.findByText('Anna');
    fireEvent.click(screen.getByRole('button', { name: 'Create code' }));
    await screen.findByLabelText('Share code');
    fireEvent.click(screen.getByRole('button', { name: 'Copy' }));
    await screen.findByText(/Ctrl\+C/);
  });

  it('revoke asks for confirmation first', async () => {
    render(<SharesView ctx={ctx} />);
    await screen.findByText('Anna');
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
    render(<SharesView ctx={ctx} initialId="l1" />);
    await screen.findByText('Anna');
    fireEvent.click(screen.getByRole('button', { name: 'Create code' }));
    await waitFor(() => expect(invoke.mock.calls.some((c) => c[0] === '/createShareCode')).toBe(true));
    expect((screen.getByLabelText('Resource to share') as HTMLSelectElement).disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('Resource to share'), { target: { value: 'list:l2' } });
    resolve({ data: { code: 'ABCDE-FGHJK-MNPQR-STVWX', expiresAt: EXPIRES } });
    await waitFor(() => expect((screen.getByRole('button', { name: 'Create code' }) as HTMLButtonElement).disabled).toBe(false));
    expect(screen.queryByLabelText('Share code')).toBeNull();
  });

  it('a double click on create sends one request', async () => {
    render(<SharesView ctx={ctx} initialId="l1" />);
    await screen.findByText('Anna');
    const button = screen.getByRole('button', { name: 'Create code' });
    fireEvent.click(button);
    fireEvent.click(button);
    await screen.findByLabelText('Share code');
    expect(invoke.mock.calls.filter((c) => c[0] === '/createShareCode')).toHaveLength(1);
  });

  it('a double click on revoke asks once and revokes once', async () => {
    render(<SharesView ctx={ctx} />);
    await screen.findByText('Anna');
    const button = screen.getByRole('button', { name: /Revoke.*Anna/ });
    fireEvent.click(button);
    fireEvent.click(button);
    await waitFor(() => expect(invoke.mock.calls.filter((c) => c[0] === '/listShares').length).toBe(2));
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(invoke.mock.calls.filter((c) => c[0] === '/revokeGrant')).toHaveLength(1);
  });
});

describe('RedeemView', () => {
  it('redeem shows the translated invalid message', async () => {
    invoke.mockImplementation(async (sub: string) => {
      if (sub === '/redeemCode') throw { code: 400 };
      return { data: null };
    });
    const go = vi.fn();
    render(<RedeemView go={go} />);
    fireEvent.input(screen.getByLabelText('Share code'), { target: { value: 'abc' } });
    fireEvent.click(screen.getByRole('button', { name: 'Redeem' }));
    await screen.findByText('This code is invalid or has expired.');
    expect(go).not.toHaveBeenCalled();
  });

  it('navigates to the shared resource on success', async () => {
    invoke.mockImplementation(async (sub: string) =>
      sub === '/redeemCode' ? { data: { resourceType: 'closet', resourceId: 'c9', name: 'closet' } } : { data: null },
    );
    const go = vi.fn();
    render(<RedeemView go={go} />);
    fireEvent.input(screen.getByLabelText('Share code'), { target: { value: ' abcde fghjk ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Redeem' }));
    await waitFor(() => expect(go).toHaveBeenCalledWith({ view: 'closet', id: 'c9' }));
    expect(input('redeemCode')).toEqual({ code: 'abcde fghjk' });
    expect(notify).toHaveBeenCalledWith('success', expect.any(String));
  });

  it('a double click on redeem sends one request', async () => {
    invoke.mockImplementation(async (sub: string) =>
      sub === '/redeemCode' ? { data: { resourceType: 'list', resourceId: 'l1', name: 'Alps' } } : { data: null },
    );
    const go = vi.fn();
    render(<RedeemView go={go} />);
    fireEvent.input(screen.getByLabelText('Share code'), { target: { value: 'abcde' } });
    const button = screen.getByRole('button', { name: 'Redeem' });
    fireEvent.click(button);
    fireEvent.click(button);
    await waitFor(() => expect(go).toHaveBeenCalledWith({ view: 'list', id: 'l1' }));
    expect(invoke.mock.calls.filter((c) => c[0] === '/redeemCode')).toHaveLength(1);
  });
});
