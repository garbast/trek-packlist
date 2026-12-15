// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError, call, clearReadCache, isOffline, probeServer, sendEdit, setCurrency } from '../../src/client/api';
import { offline } from '../../src/client/offline';

function stub(invoke: (sub: string, opts: { method: string; body: unknown }) => Promise<unknown>) {
  (globalThis as { trek?: unknown }).trek = { invoke };
}

afterEach(() => {
  delete (globalThis as { trek?: unknown }).trek;
  setCurrency(undefined);
  clearReadCache();
  offline.reset();
});

const networkError = () => Promise.reject(Object.assign(new Error('Network Error'), { code: 'error' }));

describe('call', () => {
  it('posts currency and input and unwraps data', async () => {
    const invoke = vi.fn().mockResolvedValue({ data: { id: 'a' } });
    stub(invoke);
    setCurrency('CHF');
    await expect(call('closet.get', { x: 1 })).resolves.toEqual({ id: 'a' });
    expect(invoke).toHaveBeenCalledWith('/closet.get', { method: 'POST', body: { currency: 'CHF', input: { x: 1 } } });
  });

  it('omits a malformed currency', async () => {
    const invoke = vi.fn().mockResolvedValue({ data: null });
    stub(invoke);
    setCurrency('euro');
    await call('op', {});
    expect(invoke.mock.calls[0]![1].body).toEqual({ input: {} });
  });

  it('throws ApiError with the server code from an error body', async () => {
    stub(() => Promise.reject(Object.assign(new Error('x'), { code: 403, body: { error: 'forbidden', message: 'No access' } })));
    await expect(call('op', {})).rejects.toMatchObject({ name: 'ApiError', code: 'forbidden', message: 'No access' });
  });

  it('maps the host HTTP status when the body is not forwarded', async () => {
    stub(() => Promise.reject(Object.assign(new Error('Request failed'), { code: 404 })));
    const err: unknown = await call('op', {}).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect((err as ApiError).code).toBe('not_found');
  });

  it('maps unknown failures to internal', async () => {
    stub(() => Promise.reject(new Error('boom')));
    await expect(call('op', {})).rejects.toMatchObject({ code: 'internal' });
  });

  it('maps a network failure to offline and marks the queue offline', async () => {
    stub(networkError);
    const err: unknown = await call('op', {}).catch((e: unknown) => e);
    expect(isOffline(err)).toBe(true);
    expect(offline.state().connection).toBe('offline');
  });

  it('keeps an HTTP status a server rejection', async () => {
    stub(() => Promise.reject(Object.assign(new Error('x'), { code: 403 })));
    const err: unknown = await call('op', {}).catch((e: unknown) => e);
    expect(isOffline(err)).toBe(false);
    expect(offline.state().connection).toBe('online');
  });

  it('answers a cached read offline with the last success', async () => {
    const invoke = vi.fn().mockResolvedValueOnce({ data: { name: 'Hut tour' } }).mockImplementation(networkError);
    stub(invoke);
    await call('getListView', { listId: 'l1' });
    await expect(call('getListView', { listId: 'l1' })).resolves.toEqual({ name: 'Hut tour' });
  });

  it('throws offline for an uncached read', async () => {
    const invoke = vi.fn().mockResolvedValueOnce({ data: { name: 'Hut tour' } }).mockImplementation(networkError);
    stub(invoke);
    await call('getListView', { listId: 'l1' });
    const err: unknown = await call('getListView', { listId: 'l2' }).catch((e: unknown) => e);
    expect(isOffline(err)).toBe(true);
  });

  it('does not cache writes', async () => {
    const invoke = vi.fn().mockResolvedValueOnce({ data: { ok: true } }).mockImplementation(networkError);
    stub(invoke);
    await call('updateEntry', { listId: 'l1' });
    await expect(call('updateEntry', { listId: 'l1' })).rejects.toMatchObject({ code: 'offline' });
  });

  it('marks the queue online after a success while offline', async () => {
    stub(networkError);
    await call('op', {}).catch(() => {});
    stub(() => Promise.resolve({ data: null }));
    await call('op', {});
    expect(offline.state().connection).not.toBe('offline');
  });
});

describe('sendEdit', () => {
  const edit = { key: 'k', op: 'setArchived', input: { id: 'i1', archived: true }, label: 'Buff' };

  it('reports ok and offline, and throws the server refusal', async () => {
    stub(() => Promise.resolve({ data: null }));
    await expect(sendEdit(edit)).resolves.toBe('ok');
    stub(networkError);
    await expect(sendEdit(edit)).resolves.toBe('offline');
    stub(() => Promise.reject(Object.assign(new Error('x'), { code: 404 })));
    await expect(sendEdit(edit)).rejects.toMatchObject({ code: 'not_found' });
  });
});

describe('probeServer', () => {
  it('ignores the cache', async () => {
    const invoke = vi.fn().mockResolvedValueOnce({ data: [] }).mockImplementation(networkError);
    stub(invoke);
    await call('listClosets', {});
    await expect(probeServer()).resolves.toBe(false);
    stub(() => Promise.resolve({ data: [] }));
    await expect(probeServer()).resolves.toBe(true);
  });
});
